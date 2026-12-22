"""Config-driven semantic cleanup, spatial deduplication, and guess-pool curation."""

from __future__ import annotations

import math
import re
import unicodedata
import urllib.parse
from collections import Counter, defaultdict
from typing import Any


def _norm_basic(text: str) -> str:
    s = unicodedata.normalize("NFD", text)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return re.sub(r"\s+", " ", s.lower()).strip()


def _clean_title_variant(raw: str) -> str:
    """Strip Wikipedia parenthetical/comma disambiguators like 'Paris (Texas)' or 'Springfield, Illinois'."""
    s = raw.strip()
    # Strip trailing parenthetical disambiguator (Latin or CJK parens)
    s = re.sub(r"\s*[\(（][^\)）]+[\)）]\s*$", "", s).strip()
    if ", " in s:
        s = s.split(", ", 1)[0].strip()
    return s


def _extract_wiki_slug(name: str, enwiki_url: str) -> str:
    """Return URL-decoded wiki slug, or '' when it equals `name.replace(' ', '_')`."""
    if not enwiki_url:
        return ""
    slug = urllib.parse.unquote(enwiki_url.rsplit("/", 1)[-1]).strip()
    if slug == name.replace(" ", "_"):
        return ""
    return slug


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(a)))


def filter_semantic(
    items: dict[str, dict[str, Any]], config: dict[str, Any]
) -> tuple[list[dict[str, Any]], list[tuple[dict[str, Any], str]]]:
    """
    Stage 1 semantic cleanup: remove fictional places, neighborhoods/boroughs/districts,
    metro-only areas, regions/counties, non-city-state countries, historical/dissolved-only
    sites, and items lacking an English Wikipedia article.
    """
    min_living_pop = int(config["thresholds"]["living_ancient_city_min_population"])
    excl_patterns = [re.compile(p, re.IGNORECASE) for p in config.get("excluded_name_patterns", [])]
    kept: list[dict[str, Any]] = []
    rejected: list[tuple[dict[str, Any], str]] = []

    for rec in items.values():
        flags = rec["flags"]
        pop = rec["population"]
        reason: str | None = None

        if "fictional" in flags:
            reason = "fictional"
        elif "non_settlement" in flags:
            reason = "non_settlement_poi"
        elif any(rx.search(rec["name"]) for rx in excl_patterns):
            reason = "excluded_name_pattern"
        elif "metro_area" in flags and "modern_city" not in flags and "city_state" not in flags:
            reason = "metro_area"
        elif "country" in flags and "city_state" not in flags:
            reason = "country_not_city_state"
        elif "region_or_county" in flags and "modern_city" not in flags and "city_state" not in flags:
            reason = "region_or_county"
        elif "subcity" in flags:
            reason = "subcity_class"
        elif ("historical" in flags or rec["dissolved_count"] > 0) and not (
            "modern_city" in flags and pop >= min_living_pop and rec["dissolved_count"] == 0
        ):
            reason = "historical_or_dissolved"
        elif not rec["enwiki"]:
            reason = "no_enwiki"

        if reason:
            rejected.append((rec, reason))
        else:
            kept.append(rec)

    return kept, rejected


def select_scoring_candidates(
    clean_items: list[dict[str, Any]], config: dict[str, Any]
) -> list[dict[str, Any]]:
    """
    Pick an unbiased candidate set for L1-article-depth scoring by taking the union of
    top cities by sitelinks and top cities by population. Population is used ONLY here
    to ensure large Asian/African/Latin American cities aren't omitted before L1 depth
    evaluation; it is NOT part of the ranking score.
    """
    t = config["thresholds"]
    top_sl = sorted(clean_items, key=lambda r: r["sitelinks"], reverse=True)[: int(t["candidate_top_by_sitelinks"])]
    top_pop = sorted(clean_items, key=lambda r: r["population"], reverse=True)[: int(t["candidate_top_by_population"])]

    seen: set[str] = set()
    candidates: list[dict[str, Any]] = []
    for r in top_sl + top_pop:
        if r["qid"] not in seen:
            seen.add(r["qid"])
            candidates.append(r)
    return candidates


def deduplicate_targets(
    scored_candidates: list[dict[str, Any]], config: dict[str, Any]
) -> tuple[list[dict[str, Any]], list[tuple[dict[str, Any], str]]]:
    """
    Stage 2 greedy acceptance from highest L1-article-depth score downward:
    - Rejects settlements administratively inside (P131) an already-accepted higher-ranked
      city within `p131_containment_radius_km`.
    - Rejects settlements within `target_min_distance_km` of an already-accepted city so
      target clues never spatially overlap.
    """
    t = config["thresholds"]
    min_dist = float(t["target_min_distance_km"])
    p131_radius = float(t["p131_containment_radius_km"])

    ordered = sorted(scored_candidates, key=lambda r: r["l1_depth_score"], reverse=True)
    accepted: list[dict[str, Any]] = []
    accepted_by_qid: dict[str, dict[str, Any]] = {}
    rejected: list[tuple[dict[str, Any], str]] = []
    grid: dict[tuple[int, int], list[dict[str, Any]]] = defaultdict(list)

    for rec in ordered:
        # 1. Administrative containment (P131) inside a higher-ranked accepted city
        p131_hit = None
        for parent_qid in rec["p131_parents"]:
            if parent_qid in accepted_by_qid:
                parent = accepted_by_qid[parent_qid]
                d = haversine_km(rec["lat"], rec["lon"], parent["lat"], parent["lon"])
                if d <= p131_radius:
                    p131_hit = (parent, d)
                    break
        if p131_hit:
            parent, d = p131_hit
            rejected.append((rec, f"p131_inside:{parent['name']}({d:.1f}km)"))
            continue

        # 2. Spatial separation
        if min_dist > 0:
            gx, gy = int(math.floor(rec["lat"])), int(math.floor(rec["lon"]))
            lat_span = max(1, int(math.ceil(min_dist / 111.0)))
            lon_span = max(
                1,
                int(math.ceil(min_dist / max(10.0, 111.0 * math.cos(math.radians(rec["lat"]))))),
            )
            too_close = None
            for dx in range(-lat_span, lat_span + 1):
                for dy in range(-lon_span, lon_span + 1):
                    for other in grid.get((gx + dx, gy + dy), ()):
                        d = haversine_km(rec["lat"], rec["lon"], other["lat"], other["lon"])
                        if d < min_dist:
                            too_close = (other, d)
                            break
                    if too_close:
                        break
                if too_close:
                    break
            if too_close:
                other, d = too_close
                rejected.append((rec, f"too_close:{other['name']}({d:.1f}km)"))
                continue

        accepted.append(rec)
        accepted_by_qid[rec["qid"]] = rec
        grid[(int(math.floor(rec["lat"])), int(math.floor(rec["lon"])))].append(rec)

    return accepted, rejected


def _extract_wiki_qualifier(name: str, enwiki_url: str) -> str:
    """
    Extract a human-readable regional disambiguator from an English Wikipedia title
    when `(name, country)` is ambiguous, e.g.:
      'Springfield,_Illinois' -> 'Illinois'
      'Portland,_Oregon' -> 'Oregon'
      'London,_Ontario' -> 'Ontario'
      'Georgetown_(Washington,_D.C.)' -> 'Washington, D.C.'
    """
    if not enwiki_url:
        return ""
    slug = urllib.parse.unquote(enwiki_url.rsplit("/", 1)[-1]).replace("_", " ").strip()
    if slug.lower() == name.lower():
        return ""
    # Pattern 1: "Name, Qualifier"
    prefix = name + ", "
    if slug.lower().startswith(prefix.lower()):
        return slug[len(prefix) :].strip()
    # Pattern 2: "Name (Qualifier)"
    if slug.endswith(")") and "(" in slug:
        inside = slug[slug.rfind("(") + 1 : -1].strip()
        if inside.lower() not in ("city", "town", "village"):
            return inside
    return ""


def build_guess_pool(
    clean_items: list[dict[str, Any]],
    targets: list[dict[str, Any]],
    config: dict[str, Any],
    en_aliases: dict[str, list[str]] | None = None,
    localized_sitelinks: dict[str, dict[str, str]] | None = None,
) -> list[dict[str, Any]]:
    """
    Build the broader searchable guess pool for user autocomplete/auto-filtering:
    - Always includes every secret target (with its 1..N `target_rank`).
    - Includes all other clean settlements meeting the guess thresholds, WITHOUT the 25 km
      target spacing rule so players can freely guess nearby cities (e.g. Rotterdam, Nice,
      Oakland, Newark, Vatican City).
    - Applies P131 administrative containment so sub-city districts/duplicates (e.g. Budapest
      districts inside Budapest, or duplicate 'Tokyo Proper' inside Tokyo) are excluded.
    - Removes exact/near-duplicate entries with identical `(name, country)` within
      `guess_pool_min_dedup_km`.
    - Adds regional `qualifier` whenever `(name, country)` appears >1 time, compact `wiki_slug`,
      and deduped English + multilingual `aliases` (e.g. 'Port Blair' for 'Sri Vijaya Puram').
    """
    t = config["thresholds"]
    min_sl = int(t["guess_pool_min_sitelinks"])
    mid_sl = int(t.get("guess_pool_mid_sitelinks", 25))
    mid_pop = int(t.get("guess_pool_mid_min_population", 15000))
    alt_pop = int(t["guess_pool_alt_min_population"])
    dedup_km = float(t["guess_pool_min_dedup_km"])
    p131_radius = float(t["p131_containment_radius_km"])
    wrapper_radius = float(t.get("p131_parent_wrapper_radius_km", 15.0))
    max_aliases = int(t.get("max_aliases_per_city", 24))

    target_rank_map = {c["qid"]: rank for rank, c in enumerate(targets, 1)}
    en_aliases = en_aliases or {}
    localized_sitelinks = localized_sitelinks or {}

    # Gather eligible guess entries (filters out tiny bot-stub hamlets while keeping all real towns/cities)
    raw_pool: list[dict[str, Any]] = []
    for rec in clean_items:
        qid = rec["qid"]
        if (
            qid in target_rank_map
            or rec["sitelinks"] >= min_sl
            or (rec["sitelinks"] >= mid_sl and rec["population"] >= mid_pop)
            or rec["population"] >= alt_pop
        ):
            raw_pool.append(rec)

    # Sort so targets come first (by target rank), then remaining cities by sitelinks & pop
    def sort_key(r: dict[str, Any]) -> tuple[int, int, int, int]:
        tr = target_rank_map.get(r["qid"], 0)
        return (0 if tr > 0 else 1, tr, -r["sitelinks"], -r["population"])

    raw_pool.sort(key=sort_key)

    # Filter out P131-contained sub-units (e.g. Budapest districts, Tokyo Proper),
    # P131 parent administrative wrappers (e.g. 'Brighton and Hove' wrapping 'Brighton' 1.3 km away),
    # and near-duplicate same-name entries within dedup_km (never drops targets)
    kept_by_qid: dict[str, dict[str, Any]] = {}
    kept_parent_wrappers: dict[str, list[dict[str, Any]]] = defaultdict(list)
    kept_by_name_country: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    deduped: list[dict[str, Any]] = []

    for rec in raw_pool:
        key = (rec["name"].lower(), rec["country"].lower())
        is_target = rec["qid"] in target_rank_map

        if not is_target:
            # Drop sub-entities administratively inside an already-accepted higher-ranked city
            contained = False
            for parent_qid in rec["p131_parents"]:
                parent = kept_by_qid.get(parent_qid)
                if parent and haversine_km(rec["lat"], rec["lon"], parent["lat"], parent["lon"]) <= p131_radius:
                    contained = True
                    break
            if contained:
                continue

            # Drop immediate parent administrative wrappers of an already-accepted higher-ranked city
            # (e.g. 'Brighton and Hove' unitary authority wrapping 'Brighton' 1.3 km away)
            is_wrapper = False
            for child in kept_parent_wrappers.get(rec["qid"], ()):
                if haversine_km(rec["lat"], rec["lon"], child["lat"], child["lon"]) <= wrapper_radius:
                    is_wrapper = True
                    break
            if is_wrapper:
                continue

            # Drop duplicate "<City> Municipality" / "Municipality of <City>" wrappers when the
            # bare city is already kept nearby in the same country (e.g. Copenhagen Municipality,
            # Tijuana Municipality), while preserving solo entries like Tromsø Municipality.
            base_muni_name = re.sub(
                r"(?:^municipality\s+of\s+|\s+municipality$)", "", rec["name"], flags=re.IGNORECASE
            ).strip()
            if base_muni_name.lower() != rec["name"].lower():
                muni_dup = False
                for existing in kept_by_name_country.get((base_muni_name.lower(), rec["country"].lower()), ()):
                    if haversine_km(rec["lat"], rec["lon"], existing["lat"], existing["lon"]) <= p131_radius:
                        muni_dup = True
                        break
                if muni_dup:
                    continue

            # Drop "Greater <City>" metro-area wrappers when <City> is already kept nearby
            # (e.g. Greater Buenos Aires), while preserving real standalone cities (Greater Noida).
            if "metro_area" in rec["flags"] and rec["name"].lower().startswith("greater "):
                core_name = rec["name"][8:].strip().lower()
                if any(
                    haversine_km(rec["lat"], rec["lon"], existing["lat"], existing["lon"]) <= p131_radius
                    for existing in kept_by_name_country.get((core_name, rec["country"].lower()), ())
                ):
                    continue

            # Drop combined twin-city / conurbation entries ("A–B") when BOTH A and B already
            # exist as separate kept cities nearby in the same country (e.g. Minneapolis–Saint Paul).
            if "–" in rec["name"] or "—" in rec["name"]:
                parts = [p.strip() for p in re.split(r"[–—]", rec["name"], maxsplit=1)]
                if len(parts) == 2 and parts[0] and parts[1]:
                    has_a = any(
                        haversine_km(rec["lat"], rec["lon"], ex["lat"], ex["lon"]) <= p131_radius
                        for ex in kept_by_name_country.get((parts[0].lower(), rec["country"].lower()), ())
                    )
                    has_b = any(
                        haversine_km(rec["lat"], rec["lon"], ex["lat"], ex["lon"]) <= p131_radius
                        for ex in kept_by_name_country.get((parts[1].lower(), rec["country"].lower()), ())
                    )
                    if has_a and has_b:
                        continue

            # Drop near-duplicate same-name entries within dedup_km
            duplicate = False
            for existing in kept_by_name_country[key]:
                if haversine_km(rec["lat"], rec["lon"], existing["lat"], existing["lon"]) < dedup_km:
                    duplicate = True
                    break
            if duplicate:
                continue

        kept_by_qid[rec["qid"]] = rec
        for parent_qid in rec["p131_parents"]:
            kept_parent_wrappers[parent_qid].append(rec)
        kept_by_name_country[key].append(rec)
        deduped.append(rec)

    # Add qualifiers for ambiguous (name, country) pairs + deduped English & multilingual aliases
    pair_counts = Counter((r["name"].lower(), r["country"].lower()) for r in deduped)
    l1_order = [entry["code"] for entry in config["l1_languages"]]

    guess_entries: list[dict[str, Any]] = []
    for rec in deduped:
        qid = rec["qid"]
        key = (rec["name"].lower(), rec["country"].lower())
        qualifier = _extract_wiki_qualifier(rec["name"], rec["enwiki"]) if pair_counts[key] > 1 else ""
        wiki_slug = _extract_wiki_slug(rec["name"], rec["enwiki"])

        # Collect clean alternate names:
        # 1. English Wikipedia base title (e.g. 'Port Blair' for 'Sri Vijaya Puram')
        # 2. Wikidata English skos:altLabel (e.g. 'Bombay', 'Saigon', 'Kiev', 'NYC')
        # 3. Localized Wikipedia titles across all 28 L1 languages (e.g. 'München', '東京', 'Москва')
        seen_norms = {_norm_basic(rec["name"])}
        aliases: list[str] = []

        def push_alias(candidate: str) -> None:
            if len(aliases) >= max_aliases:
                return
            cleaned = _clean_title_variant(candidate)
            if len(cleaned) < 2 or len(cleaned) > 42:
                return
            norm = _norm_basic(cleaned)
            if not norm or norm in seen_norms:
                return
            # Skip noisy boilerplate aliases like "City of X" or "Municipality of X"
            if norm.startswith(("city of ", "municipality of ", "commune of ", "town of ")):
                return
            seen_norms.add(norm)
            aliases.append(cleaned)

        if rec["enwiki"]:
            en_title = urllib.parse.unquote(rec["enwiki"].rsplit("/", 1)[-1]).replace("_", " ")
            push_alias(en_title)
        for alt in en_aliases.get(qid, ()):
            push_alias(alt)
        loc_map = localized_sitelinks.get(qid, {})
        for code in l1_order:
            if code in loc_map:
                push_alias(loc_map[code])

        guess_entries.append(
            {
                "qid": qid,
                "name": rec["name"],
                "country": rec["country"],
                "qualifier": qualifier,
                "lat": rec["lat"],
                "lon": rec["lon"],
                "target_rank": target_rank_map.get(qid, 0),
                "wiki_slug": wiki_slug,
                "aliases": aliases,
                "sitelinks": rec["sitelinks"],
                "population": rec["population"],
            }
        )

    return guess_entries
