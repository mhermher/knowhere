"""Wikidata (QLever + WDQS fallback) fetchers and parsers."""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

COORD_RE = re.compile(r"Point\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*\)", re.IGNORECASE)
QID_RE = re.compile(r"(Q\d+)$")


def extract_qid(uri_or_str: str) -> str | None:
    if not uri_or_str:
        return None
    s = uri_or_str.strip().strip("<>")
    m = QID_RE.search(s)
    return m.group(1) if m else None


def parse_wkt_point(wkt: str) -> tuple[float, float] | None:
    """Parse WKT 'POINT(lon lat)' -> (lat, lon)."""
    if not wkt:
        return None
    m = COORD_RE.search(wkt)
    if not m:
        return None
    lon, lat = float(m.group(1)), float(m.group(2))
    if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None
    return (lat, lon)


def clean_tsv_literal(val: str) -> str:
    """Strip TSV RDF quoting such as '"Paris"@en', '"123"^^<...>', or '<uri>'."""
    if not val:
        return ""
    s = val.strip()
    if s.startswith("<") and s.endswith(">"):
        return s[1:-1]
    if s.startswith('"'):
        i = 1
        out = []
        while i < len(s):
            ch = s[i]
            if ch == "\\" and i + 1 < len(s):
                nxt = s[i + 1]
                out.append("\t" if nxt == "t" else ("\n" if nxt == "n" else nxt))
                i += 2
            elif ch == '"':
                break
            else:
                out.append(ch)
                i += 1
        return "".join(out)
    return s


def _wd_values(items: list[dict[str, str]]) -> str:
    return " ".join(f"wd:{entry['qid']}" for entry in items)


def run_qlever_tsv(query: str, dest: Path, config: dict[str, Any], force: bool = False) -> Path:
    if dest.exists() and dest.stat().st_size > 100 and not force:
        print(f"[cache] Using {dest.name} ({dest.stat().st_size / 1e6:.2f} MB)")
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    ep = config["endpoints"]
    data = urllib.parse.urlencode({"query": query}).encode("utf-8")

    for attempt in range(1, 5):
        req = urllib.request.Request(
            ep["qlever"],
            data=data,
            headers={
                "User-Agent": ep["user_agent"],
                "api-user-agent": ep["user_agent"],
                "Accept": "text/tab-separated-values",
            },
        )
        try:
            t0 = time.time()
            print(f"[qlever] Querying -> {dest.name} (attempt {attempt})...", flush=True)
            with urllib.request.urlopen(req, timeout=180) as resp:
                raw = resp.read()
            dest.write_bytes(raw)
            line_count = raw.count(b"\n")
            print(f"[qlever] Saved {dest.name}: {line_count:,} lines in {time.time() - t0:.1f}s")
            time.sleep(2.5)
            return dest
        except urllib.error.HTTPError as e:
            if e.code in (429, 502, 503, 504) and attempt < 4:
                ra = e.headers.get("Retry-After") if e.headers else None
                try:
                    wait = max(5, int(float(ra)) + 2) if ra else 10 * attempt
                except ValueError:
                    wait = 10 * attempt
                if wait > 60:
                    raise RuntimeError(f"QLever HTTP {e.code} requires long wait ({wait}s)") from e
                print(f"[qlever] HTTP {e.code}, retrying in {wait}s...", flush=True)
                time.sleep(wait)
            else:
                body = e.read().decode("utf-8", errors="replace")[:300]
                raise RuntimeError(f"QLever HTTP {e.code}: {body}") from e
    raise RuntimeError(f"Failed QLever query for {dest.name}")


def _build_flags_union_body(ont: dict[str, Any]) -> str:
    return f"""
  {{
    VALUES ?cls {{ {_wd_values(ont["subcity_classes"])} }}
    ?item wdt:P31 ?cls . BIND("subcity" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["metro_area_classes"])} }}
    ?item wdt:P31 ?cls . BIND("metro_area" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["region_or_county_classes"])} }}
    ?item wdt:P31 ?cls . BIND("region_or_county" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["historical_classes"])} }}
    ?item wdt:P31 ?cls . BIND("historical" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["fictional_classes"])} }}
    ?item wdt:P31 ?cls . BIND("fictional" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["non_settlement_classes"])} }}
    ?item wdt:P31 ?cls . BIND("non_settlement" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["sovereign_country_flags"])} }}
    ?item wdt:P31 ?cls . BIND("country" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["city_state_classes"])} }}
    ?item wdt:P31 ?cls . BIND("city_state" AS ?flag)
  }} UNION {{
    VALUES ?cls {{ {_wd_values(ont["modern_city_classes"])} }}
    ?item wdt:P31 ?cls . BIND("modern_city" AS ?flag)
  }}
"""


def fetch_flags_via_wdqs(
    settlements_path: Path,
    dest: Path,
    config: dict[str, Any],
    batch_size: int = 2000,
) -> Path:
    """Fallback: fetch P31 classification flags in fast batches from WDQS."""
    qids: list[str] = []
    with open(settlements_path, "r", encoding="utf-8", errors="replace") as f:
        next(f, None)
        for line in f:
            qid = extract_qid(line.split("\t", 1)[0])
            if qid:
                qids.append(qid)
    qids = sorted(set(qids))
    ep = config["endpoints"]
    union_body = _build_flags_union_body(config["wikidata_ontology"])

    print(f"[wdqs] Fetching P31 flags for {len(qids):,} QIDs in batches of {batch_size}...", flush=True)
    out_lines = ["?item\t?flag\n"]
    t0 = time.time()
    for start in range(0, len(qids), batch_size):
        chunk = qids[start : start + batch_size]
        vals = " ".join(f"wd:{q}" for q in chunk)
        q = f"SELECT DISTINCT ?item ?flag WHERE {{\n  VALUES ?item {{ {vals} }}\n{union_body}\n}}"
        body = urllib.parse.urlencode({"query": q}).encode("utf-8")
        for attempt in range(1, 5):
            req = urllib.request.Request(
                ep["wdqs"],
                data=body,
                headers={"User-Agent": ep["user_agent"], "Accept": "text/tab-separated-values"},
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    text = resp.read().decode("utf-8", errors="replace")
                out_lines.extend(text.splitlines(keepends=True)[1:])
                break
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(5 * attempt)
        if (start // batch_size + 1) % 5 == 0 or start + batch_size >= len(qids):
            print(f"  ... flags {min(start + batch_size, len(qids)):,}/{len(qids):,}", flush=True)
        time.sleep(0.2)

    dest.write_text("".join(out_lines), encoding="utf-8")
    print(f"[wdqs] Saved {dest.name}: {len(out_lines):,} lines in {time.time() - t0:.1f}s")
    return dest


def fetch_settlements_via_wdqs(
    dest: Path,
    config: dict[str, Any],
    seed_path: Path | None = None,
) -> Path:
    """
    Fallback when QLever is rate-limited: fetch settlements from WDQS per ontology root
    and sitelinks bucket so no query hits the 60s WDQS timeout. If `seed_path` exists
    (e.g. an earlier Q486972 fetch), its rows are merged and deduplicated by QID.
    """
    ont = config["wikidata_ontology"]
    ep = config["endpoints"]
    min_sl = int(config["thresholds"]["min_sitelinks_fetch"])
    hist_country_qid = ont["historical_country"]["qid"]
    country_vals = _wd_values(ont["country_classes"])

    header = "?item\t?enLabel\t?sl\t?wkt\t?maxPop\t?countryUri\t?countryLabel\t?enwiki\t?dissolvedCount\n"
    rows_by_qid: dict[str, str] = {}

    if seed_path and seed_path.exists():
        with open(seed_path, "r", encoding="utf-8", errors="replace") as f:
            next(f, None)
            for line in f:
                qid = extract_qid(line.split("\t", 1)[0])
                if qid:
                    rows_by_qid[qid] = line
        print(f"[wdqs] Seeded {len(rows_by_qid):,} existing settlement rows from {seed_path.name}")

    # Buckets keep each WDQS query well under 60s
    buckets = [(100, 9999), (60, 99), (40, 59), (30, 39), (25, 29), (min_sl, 24)]
    roots_to_query = ont["settlement_roots"]
    if seed_path and seed_path.exists():
        # Seed already covers Q486972; fetch the newly added roots (Q15284 municipality, Q515 city)
        roots_to_query = [r for r in roots_to_query if r["qid"] != "Q486972"]

    t0 = time.time()
    for root in roots_to_query:
        rqid = root["qid"]
        for lo, hi in buckets:
            if hi < min_sl:
                continue
            q = f"""
SELECT
  ?item
  (SAMPLE(?label) AS ?enLabel)
  ?sl
  (SAMPLE(?coord) AS ?wkt)
  (MAX(?pop) AS ?maxPop)
  (SAMPLE(?country) AS ?countryUri)
  (SAMPLE(?cLabel) AS ?countryLabel)
  (SAMPLE(?article) AS ?enwiki)
  (COUNT(DISTINCT ?dissolved) AS ?dissolvedCount)
WHERE {{
  ?item wdt:P31/wdt:P279* wd:{rqid} ;
        wdt:P625 ?coord ;
        wikibase:sitelinks ?sl .
  FILTER(?sl >= {lo} && ?sl <= {hi})
  OPTIONAL {{ ?item rdfs:label ?label . FILTER(LANG(?label) = "en") }}
  OPTIONAL {{ ?item wdt:P1082 ?pop . }}
  OPTIONAL {{
    ?item wdt:P17 ?country .
    VALUES ?countryType {{ {country_vals} }}
    ?country wdt:P31 ?countryType .
    FILTER NOT EXISTS {{ ?country wdt:P31 wd:{hist_country_qid} }}
    OPTIONAL {{ ?country rdfs:label ?cLabel . FILTER(LANG(?cLabel) = "en") }}
  }}
  OPTIONAL {{
    ?article schema:about ?item ;
             schema:isPartOf <https://en.wikipedia.org/> .
  }}
  OPTIONAL {{ ?item wdt:P576 ?dissolved . }}
}}
GROUP BY ?item ?sl
"""
            body = urllib.parse.urlencode({"query": q}).encode("utf-8")
            for attempt in range(1, 5):
                req = urllib.request.Request(
                    ep["wdqs"],
                    data=body,
                    headers={"User-Agent": ep["user_agent"], "Accept": "text/tab-separated-values"},
                )
                try:
                    with urllib.request.urlopen(req, timeout=90) as resp:
                        text = resp.read().decode("utf-8", errors="replace")
                    added = 0
                    for line in text.splitlines(keepends=True)[1:]:
                        qid = extract_qid(line.split("\t", 1)[0])
                        if qid and qid not in rows_by_qid:
                            rows_by_qid[qid] = line
                            added += 1
                    print(f"  [wdqs] {rqid} sl=[{lo},{hi}]: +{added:,} new (total {len(rows_by_qid):,})", flush=True)
                    break
                except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError) as e:
                    if attempt == 4:
                        print(f"  [wdqs] warn: bucket {rqid} [{lo},{hi}] failed ({e}), skipping", flush=True)
                        break
                    time.sleep(5 * attempt)
            time.sleep(0.5)

    with open(dest, "w", encoding="utf-8", newline="") as f:
        f.write(header)
        for line in rows_by_qid.values():
            f.write(line if line.endswith("\n") else line + "\n")
    print(f"[wdqs] Saved {dest.name}: {len(rows_by_qid):,} unique settlements in {time.time() - t0:.1f}s")
    return dest


def fetch_p131_via_wdqs(
    settlements_path: Path,
    dest: Path,
    config: dict[str, Any],
    batch_size: int = 2000,
) -> Path:
    """Fallback: fetch settlement-to-settlement P131 containment edges via batched WDQS."""
    qids: list[str] = []
    with open(settlements_path, "r", encoding="utf-8", errors="replace") as f:
        next(f, None)
        for line in f:
            qid = extract_qid(line.split("\t", 1)[0])
            if qid:
                qids.append(qid)
    qid_set = set(qids)
    qids_sorted = sorted(qid_set)
    ep = config["endpoints"]

    print(f"[wdqs] Fetching P131 containment for {len(qids_sorted):,} QIDs...", flush=True)
    out_lines = ["?child\t?parent\n"]
    t0 = time.time()
    for start in range(0, len(qids_sorted), batch_size):
        chunk = qids_sorted[start : start + batch_size]
        vals = " ".join(f"wd:{q}" for q in chunk)
        q = f"SELECT DISTINCT ?child ?parent WHERE {{ VALUES ?child {{ {vals} }} ?child wdt:P131 ?parent . }}"
        body = urllib.parse.urlencode({"query": q}).encode("utf-8")
        for attempt in range(1, 5):
            req = urllib.request.Request(
                ep["wdqs"],
                data=body,
                headers={"User-Agent": ep["user_agent"], "Accept": "text/tab-separated-values"},
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    text = resp.read().decode("utf-8", errors="replace")
                for line in text.splitlines(keepends=True)[1:]:
                    parts = line.rstrip("\r\n").split("\t")
                    if len(parts) >= 2:
                        c_q, p_q = extract_qid(parts[0]), extract_qid(parts[1])
                        if c_q in qid_set and p_q in qid_set and c_q != p_q:
                            out_lines.append(line if line.endswith("\n") else line + "\n")
                break
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(5 * attempt)
        time.sleep(0.2)

    dest.write_text("".join(out_lines), encoding="utf-8")
    print(f"[wdqs] Saved {dest.name}: {len(out_lines):,} lines in {time.time() - t0:.1f}s")
    return dest


def fetch_core_tables(raw_dir: Path, config: dict[str, Any], force: bool = False) -> tuple[Path, Path, Path]:
    """Fetch settlements, P31 classification flags, and P131 administrative containment."""
    ont = config["wikidata_ontology"]
    min_sl = int(config["thresholds"]["min_sitelinks_fetch"])
    root_vals = _wd_values(ont["settlement_roots"])
    hist_country_qid = ont["historical_country"]["qid"]
    country_vals = _wd_values(ont["country_classes"])

    q_settlements = f"""
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>

SELECT
  ?item
  (SAMPLE(?label) AS ?enLabel)
  ?sl
  (SAMPLE(?coord) AS ?wkt)
  (MAX(?pop) AS ?maxPop)
  (SAMPLE(?country) AS ?countryUri)
  (SAMPLE(?cLabel) AS ?countryLabel)
  (SAMPLE(?article) AS ?enwiki)
  (COUNT(DISTINCT ?dissolved) AS ?dissolvedCount)
WHERE {{
  VALUES ?root {{ {root_vals} }}
  ?item wdt:P31/wdt:P279* ?root ;
        wdt:P625 ?coord ;
        wikibase:sitelinks ?sl .
  FILTER(?sl >= {min_sl})
  OPTIONAL {{ ?item rdfs:label ?label . FILTER(LANG(?label) = "en") }}
  OPTIONAL {{ ?item wdt:P1082 ?pop . }}
  OPTIONAL {{
    ?item wdt:P17 ?country .
    VALUES ?countryType {{ {country_vals} }}
    ?country wdt:P31 ?countryType .
    FILTER NOT EXISTS {{ ?country wdt:P31 wd:{hist_country_qid} }}
    OPTIONAL {{ ?country rdfs:label ?cLabel . FILTER(LANG(?cLabel) = "en") }}
  }}
  OPTIONAL {{
    ?article schema:about ?item ;
             schema:isPartOf <https://en.wikipedia.org/> .
  }}
  OPTIONAL {{ ?item wdt:P576 ?dissolved . }}
}}
GROUP BY ?item ?sl
"""

    q_flags = f"""
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>

SELECT DISTINCT ?item ?flag WHERE {{
  VALUES ?root {{ {root_vals} }}
  ?item wdt:P31/wdt:P279* ?root ;
        wdt:P625 ?coord ;
        wikibase:sitelinks ?sl .
  FILTER(?sl >= {min_sl})
  {_build_flags_union_body(ont)}
}}
"""

    q_p131 = f"""
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>

SELECT DISTINCT ?child ?parent WHERE {{
  VALUES ?root1 {{ {root_vals} }}
  ?child wdt:P31/wdt:P279* ?root1 ;
         wdt:P625 ?c1 ;
         wikibase:sitelinks ?sl1 .
  FILTER(?sl1 >= {min_sl})
  ?child wdt:P131 ?parent .
  VALUES ?root2 {{ {root_vals} }}
  ?parent wdt:P31/wdt:P279* ?root2 ;
          wdt:P625 ?c2 ;
          wikibase:sitelinks ?sl2 .
  FILTER(?sl2 >= {min_sl})
  FILTER(?child != ?parent)
}}
"""

    settlements_dest = raw_dir / f"qlever_settlements_v2_sl{min_sl}.tsv"
    try:
        p_settlements = run_qlever_tsv(q_settlements, settlements_dest, config, force=force)
    except RuntimeError as e:
        print(f"[warn] QLever settlements unavailable ({e}); using bucketed WDQS fallback...", flush=True)
        legacy_seed = raw_dir / f"qlever_settlements_sl{min_sl}.tsv"
        p_settlements = fetch_settlements_via_wdqs(
            settlements_dest, config, seed_path=None if force else legacy_seed
        )

    flags_dest = raw_dir / f"qlever_flags_v2_sl{min_sl}.tsv"
    try:
        p_flags = run_qlever_tsv(q_flags, flags_dest, config, force=force)
    except RuntimeError as e:
        print(f"[warn] QLever flags unavailable ({e}); using batched WDQS fallback...", flush=True)
        p_flags = fetch_flags_via_wdqs(p_settlements, flags_dest, config)

    p131_dest = raw_dir / f"qlever_p131_v2_sl{min_sl}.tsv"
    try:
        p_p131 = run_qlever_tsv(q_p131, p131_dest, config, force=force)
    except RuntimeError as e:
        print(f"[warn] QLever P131 unavailable ({e}); using batched WDQS fallback...", flush=True)
        p_p131 = fetch_p131_via_wdqs(p_settlements, p131_dest, config)
    return p_settlements, p_flags, p_p131


def load_settlements(
    settlements_path: Path, flags_path: Path, p131_path: Path
) -> dict[str, dict[str, Any]]:
    """Load settlements, P31 flags, and P131 parent links into a unified dict by QID."""
    items: dict[str, dict[str, Any]] = {}
    with open(settlements_path, "r", encoding="utf-8", errors="replace") as f:
        header = f.readline().rstrip("\r\n").split("\t")
        col = {name.lstrip("?"): i for i, name in enumerate(header)}
        for line in f:
            parts = line.rstrip("\r\n").split("\t")
            if len(parts) < len(header):
                continue
            qid = extract_qid(parts[col["item"]])
            if not qid:
                continue
            coord = parse_wkt_point(clean_tsv_literal(parts[col["wkt"]]))
            if not coord:
                continue
            label = clean_tsv_literal(parts[col["enLabel"]])
            if not label:
                continue
            try:
                sl = int(float(clean_tsv_literal(parts[col["sl"]])))
            except ValueError:
                continue
            pop_str = clean_tsv_literal(parts[col["maxPop"]])
            try:
                pop = int(float(pop_str)) if pop_str else 0
            except ValueError:
                pop = 0
            dissolved_str = clean_tsv_literal(parts[col["dissolvedCount"]])
            dissolved = int(float(dissolved_str)) if dissolved_str else 0

            if qid not in items or sl > items[qid]["sitelinks"]:
                items[qid] = {
                    "qid": qid,
                    "name": label,
                    "lat": round(coord[0], 4),
                    "lon": round(coord[1], 4),
                    "sitelinks": sl,
                    "population": pop,
                    "country_qid": extract_qid(parts[col["countryUri"]]) or "",
                    "country": clean_tsv_literal(parts[col["countryLabel"]]),
                    "enwiki": clean_tsv_literal(parts[col["enwiki"]]),
                    "dissolved_count": dissolved,
                    "flags": set(),
                    "p131_parents": set(),
                }

    with open(flags_path, "r", encoding="utf-8", errors="replace") as f:
        next(f, None)
        for line in f:
            parts = line.rstrip("\r\n").split("\t")
            if len(parts) >= 2:
                qid = extract_qid(parts[0])
                if qid in items:
                    items[qid]["flags"].add(clean_tsv_literal(parts[1]))

    with open(p131_path, "r", encoding="utf-8", errors="replace") as f:
        next(f, None)
        for line in f:
            parts = line.rstrip("\r\n").split("\t")
            if len(parts) >= 2:
                child, parent = extract_qid(parts[0]), extract_qid(parts[1])
                if child in items and parent in items and child != parent:
                    items[child]["p131_parents"].add(parent)

    return items


def fetch_localized_sitelinks(
    qids: list[str],
    langs: list[str],
    raw_dir: Path,
    config: dict[str, Any],
    force: bool = False,
) -> dict[str, dict[str, str]]:
    """
    Fetch localized Wikipedia article titles for `qids` across `langs` using batched
    WDQS SPARQL queries. Incrementally fills only missing QIDs if a cache exists.
    """
    cache_path = raw_dir / "localized_sitelinks.json"
    legacy_path = raw_dir / "trial_l1_sitelinks.json"

    cached: dict[str, dict[str, str]] = {}
    if not force:
        if cache_path.exists():
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
        elif legacy_path.exists():
            cached = json.loads(legacy_path.read_text(encoding="utf-8"))

    missing = [q for q in qids if q not in cached]
    if not missing:
        print(f"[cache] Localized sitelinks ready for all {len(qids):,} candidates")
        return {q: cached[q] for q in qids}

    ep = config["endpoints"]
    lang_set = set(langs)
    site_vals = " ".join(f"<https://{l}.wikipedia.org/>" for l in langs)
    batch_size = 500
    t0 = time.time()
    print(
        f"[wdqs] Fetching localized sitelinks for {len(missing):,} candidates "
        f"(cached: {len(qids) - len(missing):,}) across {len(langs)} languages...",
        flush=True,
    )

    for q in missing:
        cached[q] = {}

    for start in range(0, len(missing), batch_size):
        batch = missing[start : start + batch_size]
        vals = " ".join(f"wd:{q}" for q in batch)
        query = f"""
SELECT ?item ?site ?name WHERE {{
  VALUES ?item {{ {vals} }}
  VALUES ?site {{ {site_vals} }}
  ?article schema:about ?item ;
           schema:isPartOf ?site ;
           schema:name ?name .
}}
"""
        body = urllib.parse.urlencode({"query": query}).encode("utf-8")
        for attempt in range(1, 5):
            req = urllib.request.Request(
                ep["wdqs"],
                data=body,
                headers={"User-Agent": ep["user_agent"], "Accept": "application/sparql-results+json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                for b in data["results"]["bindings"]:
                    qid = b["item"]["value"].rsplit("/", 1)[-1]
                    lang = b["site"]["value"].split("://", 1)[1].split(".", 1)[0]
                    if lang in lang_set:
                        cached[qid][lang] = b["name"]["value"]
                break
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(5 * attempt)
        print(
            f"  ... sitelinks {min(start + batch_size, len(missing)):,}/{len(missing):,} ({time.time() - t0:.1f}s)",
            flush=True,
        )
        time.sleep(0.4)

    cache_path.write_text(json.dumps(cached, ensure_ascii=False), encoding="utf-8")
    print(f"[wdqs] Saved localized sitelinks cache ({len(cached):,} QIDs) in {time.time() - t0:.1f}s")
    return {q: cached[q] for q in qids}


def fetch_english_aliases(
    qids: list[str],
    raw_dir: Path,
    config: dict[str, Any],
    force: bool = False,
) -> dict[str, list[str]]:
    """
    Fetch English Wikidata `skos:altLabel` aliases (e.g. 'Port Blair' for 'Sri Vijaya Puram',
    'Bombay' for 'Mumbai', 'Saigon' for 'Ho Chi Minh City', 'Kiev' for 'Kyiv') in fast
    batched WDQS queries, cached in `data/raw/en_aliases.json`.
    """
    cache_path = raw_dir / "en_aliases.json"
    cached: dict[str, list[str]] = {}
    if not force and cache_path.exists():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))

    missing = [q for q in qids if q not in cached]
    if not missing:
        print(f"[cache] English aliases ready for all {len(qids):,} cities")
        return {q: cached[q] for q in qids}

    ep = config["endpoints"]
    batch_size = 500
    t0 = time.time()
    print(f"[wdqs] Fetching English altLabels for {len(missing):,} cities...", flush=True)

    for q in missing:
        cached[q] = []

    for start in range(0, len(missing), batch_size):
        batch = missing[start : start + batch_size]
        vals = " ".join(f"wd:{q}" for q in batch)
        query = f"""
SELECT ?item ?alt WHERE {{
  VALUES ?item {{ {vals} }}
  ?item skos:altLabel ?alt .
  FILTER(LANG(?alt) = "en")
}}
"""
        body = urllib.parse.urlencode({"query": query}).encode("utf-8")
        for attempt in range(1, 5):
            req = urllib.request.Request(
                ep["wdqs"],
                data=body,
                headers={"User-Agent": ep["user_agent"], "Accept": "application/sparql-results+json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                for b in data["results"]["bindings"]:
                    qid = b["item"]["value"].rsplit("/", 1)[-1]
                    alt = b["alt"]["value"].strip()
                    if alt and alt not in cached[qid]:
                        cached[qid].append(alt)
                break
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(5 * attempt)
        print(
            f"  ... aliases {min(start + batch_size, len(missing)):,}/{len(missing):,} ({time.time() - t0:.1f}s)",
            flush=True,
        )
        time.sleep(0.3)

    cache_path.write_text(json.dumps(cached, ensure_ascii=False), encoding="utf-8")
    print(f"[wdqs] Saved English aliases cache ({len(cached):,} QIDs) in {time.time() - t0:.1f}s")
    return {q: cached[q] for q in qids}


def fetch_missing_countries(
    qids: list[str],
    raw_dir: Path,
    config: dict[str, Any],
    force: bool = False,
) -> dict[str, str]:
    """
    Resolve country/territory labels for settlements whose initial P17 query was empty
    (e.g. Taiwan, Greenland, Faroe Islands, Cayman Islands, Bermuda, Falkland Islands,
    Jersey, Guernsey, Isle of Man, US Virgin Islands, Anguilla, Saint Helena).
    Excludes historical countries (e.g. Ancient Rome) so ancient-only ruins stay empty.
    Cached in `data/raw/missing_countries.json`.
    """
    cache_path = raw_dir / "missing_countries.json"
    cached: dict[str, str] = {}
    if not force and cache_path.exists():
        cached = json.loads(cache_path.read_text(encoding="utf-8"))

    missing = [q for q in qids if q not in cached]
    if not missing:
        if qids:
            print(f"[cache] Resolved country/territory labels ready for all {len(qids):,} items")
        return {q: cached.get(q, "") for q in qids}

    ep = config["endpoints"]
    hist_qid = config["wikidata_ontology"]["historical_country"]["qid"]
    batch_size = 250
    t0 = time.time()
    print(f"[wdqs] Resolving missing country/territory P17 for {len(missing):,} cities...", flush=True)

    for q in missing:
        cached[q] = ""

    # Prefer specific territory label when multiple non-historical P17s exist (e.g. Faroe Islands over Denmark)
    broad_sovereigns = {"Denmark", "United Kingdom", "United States", "France", "Netherlands", "Norway"}

    for start in range(0, len(missing), batch_size):
        batch = missing[start : start + batch_size]
        vals = " ".join(f"wd:{q}" for q in batch)
        query = f"""
SELECT DISTINCT ?item ?cLabel WHERE {{
  VALUES ?item {{ {vals} }}
  ?item wdt:P17 ?country .
  FILTER NOT EXISTS {{ ?country wdt:P31 wd:{hist_qid} }}
  ?country rdfs:label ?cLabel .
  FILTER(LANG(?cLabel) = "en")
}}
"""
        body = urllib.parse.urlencode({"query": query}).encode("utf-8")
        for attempt in range(1, 5):
            req = urllib.request.Request(
                ep["wdqs"],
                data=body,
                headers={"User-Agent": ep["user_agent"], "Accept": "application/sparql-results+json"},
            )
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                by_q: dict[str, list[str]] = {}
                for b in data["results"]["bindings"]:
                    qid = b["item"]["value"].rsplit("/", 1)[-1]
                    lbl = b["cLabel"]["value"].strip()
                    if lbl:
                        by_q.setdefault(qid, []).append(lbl)
                for qid, labels in by_q.items():
                    specific = [l for l in labels if l not in broad_sovereigns]
                    cached[qid] = specific[0] if specific else labels[0]
                break
            except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
                if attempt == 4:
                    raise
                time.sleep(5 * attempt)
        time.sleep(0.3)

    cache_path.write_text(json.dumps(cached, ensure_ascii=False), encoding="utf-8")
    resolved_ct = sum(1 for q in missing if cached.get(q))
    print(f"[wdqs] Resolved {resolved_ct:,}/{len(missing):,} missing country/territory labels in {time.time() - t0:.1f}s")
    return {q: cached.get(q, "") for q in qids}
