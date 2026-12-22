"""Fast batched MediaWiki prop=info (article byte depth) fetcher across L1 languages."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any


def _fetch_lang_lengths(
    lang: str,
    qid_to_title: dict[str, str],
    api_template: str,
    user_agent: str,
) -> dict[str, int]:
    """
    Fetch article byte lengths via MediaWiki `action=query&prop=info&redirects=1`.
    Unlike `prop=pageviews`, `prop=info` returns all 50 titles in a single HTTP request
    with zero pagination overhead.
    """
    if not qid_to_title:
        return {}

    title_to_qids: dict[str, list[str]] = defaultdict(list)
    for qid, title in qid_to_title.items():
        title_to_qids[title].append(qid)

    titles = list(title_to_qids.keys())
    out: dict[str, int] = {}
    url = api_template.format(lang=lang)
    batch_size = 50

    for i in range(0, len(titles), batch_size):
        batch = titles[i : i + batch_size]
        body = urllib.parse.urlencode(
            {
                "action": "query",
                "prop": "info",
                "redirects": "1",
                "titles": "|".join(batch),
                "format": "json",
                "formatversion": "2",
            }
        ).encode("utf-8")

        data = None
        for attempt in range(1, 6):
            req = urllib.request.Request(url, data=body, headers={"User-Agent": user_agent})
            try:
                with urllib.request.urlopen(req, timeout=45) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                break
            except urllib.error.HTTPError as e:
                if e.code == 429 and attempt < 5:
                    ra = e.headers.get("Retry-After") if e.headers else None
                    wait = max(3, int(float(ra)) + 1) if ra else 4 * attempt
                    time.sleep(min(30, wait))
                elif attempt < 5:
                    time.sleep(2 * attempt)
                else:
                    break
            except (urllib.error.URLError, TimeoutError):
                if attempt == 5:
                    break
                time.sleep(2 * attempt)

        if not data:
            continue

        qobj = data.get("query", {})
        norm_map = {n["to"]: n["from"] for n in qobj.get("normalized", [])}
        redir_map: dict[str, list[str]] = defaultdict(list)
        for r in qobj.get("redirects", []):
            orig = norm_map.get(r["from"], r["from"])
            redir_map[r["to"]].append(orig)

        for page in qobj.get("pages", []):
            if page.get("missing"):
                continue
            t = page["title"]
            length = int(page.get("length", 0) or 0)
            if length <= 0:
                continue

            matched = set()
            if t in title_to_qids:
                matched.add(t)
            if t in norm_map and norm_map[t] in title_to_qids:
                matched.add(norm_map[t])
            for orig in redir_map.get(t, []):
                if orig in title_to_qids:
                    matched.add(orig)

            for orig in matched:
                for qid in title_to_qids[orig]:
                    out[qid] = length

        time.sleep(0.08)

    return out


def fetch_article_depths(
    sitelinks: dict[str, dict[str, str]],
    raw_dir: Path,
    config: dict[str, Any],
    force: bool = False,
) -> dict[str, dict[str, int]]:
    """
    Returns {lang: {qid: article_length_bytes}} for all configured L1 languages.
    Incrementally caches per language in `data/raw/wiki_depth/{lang}.json` and fetches
    only missing QIDs (so re-runs or pool expansions stay fast).
    """
    depth_dir = raw_dir / "wiki_depth"
    depth_dir.mkdir(parents=True, exist_ok=True)
    legacy_dir = raw_dir / "l1_lang_cache"

    ep = config["endpoints"]
    api_template = ep["wikipedia_api_template"]
    user_agent = ep["user_agent"]
    langs = [entry["code"] for entry in config["l1_languages"]]
    lang_names = {entry["code"]: entry["name"] for entry in config["l1_languages"]}

    # Build target title map per language
    by_lang_titles: dict[str, dict[str, str]] = {l: {} for l in langs}
    for qid, sl_map in sitelinks.items():
        for l, title in sl_map.items():
            if l in by_lang_titles:
                by_lang_titles[l][qid] = title

    depths: dict[str, dict[str, int]] = {}
    missing_by_lang: dict[str, dict[str, str]] = {}

    for l in langs:
        cache_file = depth_dir / f"{l}.json"
        cached: dict[str, int] = {}
        if not force:
            if cache_file.exists():
                cached = json.loads(cache_file.read_text(encoding="utf-8"))
            elif (legacy_dir / f"{l}.json").exists():
                # Seed lengths cleanly from prior trial cache if present
                legacy = json.loads((legacy_dir / f"{l}.json").read_text(encoding="utf-8"))
                cached = {qid: int(pair[1]) for qid, pair in legacy.items() if pair and len(pair) >= 2 and pair[1] > 0}
        depths[l] = cached
        missing = {qid: title for qid, title in by_lang_titles[l].items() if qid not in cached}
        if missing:
            missing_by_lang[l] = missing

    if not missing_by_lang:
        print(f"[cache] Article depths ready for all {len(langs)} L1 languages")
        return depths

    t0 = time.time()
    total_missing = sum(len(m) for m in missing_by_lang.values())
    print(
        f"[wikipedia] Fetching article byte depths ({total_missing:,} articles across "
        f"{len(missing_by_lang)} languages, prop=info 50/batch)...",
        flush=True,
    )

    with ThreadPoolExecutor(max_workers=3) as ex:
        fut_to_lang = {
            ex.submit(_fetch_lang_lengths, l, titles, api_template, user_agent): l
            for l, titles in missing_by_lang.items()
        }
        for fut in as_completed(fut_to_lang):
            l = fut_to_lang[fut]
            fetched = fut.result()
            depths[l].update(fetched)
            (depth_dir / f"{l}.json").write_text(json.dumps(depths[l]), encoding="utf-8")
            print(
                f"  ... {l:<4s} ({lang_names[l]:<26s}): +{len(fetched):>4,d} fetched "
                f"(total {len(depths[l]):>4,d}/{len(by_lang_titles[l]):>4,d})",
                flush=True,
            )

    print(f"[wikipedia] Article depths ready for all {len(langs)} languages in {time.time() - t0:.1f}s")
    return depths
