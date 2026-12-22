"""Export client-ready JSON bundles, readable target files, and diagnostics reports."""

from __future__ import annotations

import csv
import json
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .cleaning import haversine_km


def rough_region(lat: float, lon: float) -> str:
    if lon < -30:
        return "North America" if lat >= 15 else "Latin America"
    if -30 <= lon <= 60:
        if lat >= 35 and not (lon > 26 and lat < 42):
            return "Europe"
        if lat < 35 and (lon < 35 or lat < 12):
            return "Africa"
        return "MENA / West Asia"
    if lat < -10 and lon > 110:
        return "Oceania"
    if lon < 100 and lat < 40:
        return "South Asia"
    if lon >= 95 and lat < 22:
        return "Southeast Asia"
    if lat >= 45:
        return "North/Central Asia"
    return "East Asia"


def find_closest_pairs(cities: list[dict[str, Any]], max_km: float = 35.0) -> list[tuple[float, dict[str, Any], dict[str, Any]]]:
    pairs = []
    n = len(cities)
    for i in range(n):
        c1 = cities[i]
        for j in range(i + 1, n):
            c2 = cities[j]
            if abs(c1["lat"] - c2["lat"]) > max_km / 110.0:
                continue
            d = haversine_km(c1["lat"], c1["lon"], c2["lat"], c2["lon"])
            if d <= max_km:
                pairs.append((d, c1, c2))
    pairs.sort(key=lambda x: x[0])
    return pairs


def export_all(
    out_dir: Path,
    targets: list[dict[str, Any]],
    guess_pool: list[dict[str, Any]],
    semantic_rejected: list[tuple[dict[str, Any], str]],
    dedup_rejected: list[tuple[dict[str, Any], str]],
    total_raw: int,
    total_candidates: int,
    config: dict[str, Any],
) -> str:
    out_dir.mkdir(parents=True, exist_ok=True)
    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    top_n = len(targets)

    # 1. Human-readable targets JSON & CSV
    readable_targets = []
    for rank, c in enumerate(targets, 1):
        readable_targets.append(
            {
                "rank": rank,
                "qid": c["qid"],
                "name": c["name"],
                "country": c["country"],
                "lat": c["lat"],
                "lon": c["lon"],
                "score": c["l1_depth_score"],
                "l1_coverage": c["l1_coverage"],
                "l1_langs_present": c["l1_langs_present"],
                "sitelinks": c["sitelinks"],
                "population": c["population"],
                "enwiki": c["enwiki"],
            }
        )

    (out_dir / f"targets_{top_n}.json").write_text(
        json.dumps(readable_targets, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    csv_fields = [
        "rank", "qid", "name", "country", "lat", "lon", "score",
        "l1_coverage", "l1_langs_present", "sitelinks", "population", "enwiki",
    ]
    with open(out_dir / f"targets_{top_n}.csv", "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=csv_fields)
        w.writeheader()
        w.writerows(readable_targets)

    # 2. Compact client-only JSON bundle (`game_data.json`)
    # Intern country strings to keep client payload small & fast to parse.
    country_list = sorted({c["country"] for c in guess_pool})
    country_idx = {name: i for i, name in enumerate(country_list)}

    compact_cities = [
        [
            c["qid"],
            c["name"],
            country_idx[c["country"]],
            c["qualifier"],
            c["lat"],
            c["lon"],
            c["target_rank"],
            c["wiki_slug"],
            c["aliases"],
            c.get("rating", 0.0),
        ]
        for c in guess_pool
    ]

    game_bundle = {
        "meta": {
            "version": 3,
            "generatedAt": generated_at,
            "scoringMethod": "l1-article-depth",
            "l1LanguageCount": len(config["l1_languages"]),
            "targetCount": top_n,
            "guessCount": len(guess_pool),
            "targetMinDistanceKm": config["thresholds"]["target_min_distance_km"],
            "fields": [
                "id",
                "name",
                "countryIndex",
                "qualifier",
                "lat",
                "lon",
                "targetRank",
                "wikiSlug",
                "aliases",
                "rating",
            ],
        },
        "countries": country_list,
        "cities": compact_cities,
    }
    bundle_path = out_dir / "game_data.json"
    bundle_text = json.dumps(game_bundle, ensure_ascii=False, separators=(",", ":"))
    bundle_path.write_text(bundle_text, encoding="utf-8")
    bundle_kb = bundle_path.stat().st_size / 1024.0

    # 3. Diagnostics & audit report
    reason_counts: dict[str, int] = defaultdict(int)
    for _, reason in semantic_rejected + dedup_rejected:
        reason_counts[reason.split(":")[0]] += 1

    lines: list[str] = []
    lines.append("=" * 96)
    lines.append("POINTWHERE REPRODUCIBLE PIPELINE DIAGNOSTICS (L1-ARTICLE-DEPTH)")
    lines.append("=" * 96)
    lines.append(f"Generated at (UTC)             : {generated_at}")
    lines.append(f"Raw Wikidata settlements       : {total_raw:,}")
    lines.append(f"After semantic cleanup         : {total_raw - len(semantic_rejected):,}")
    lines.append(f"Scored L1 candidates           : {total_candidates:,} across {len(config['l1_languages'])} L1 languages")
    lines.append(f"Final secret clue targets      : {top_n:,} (min spacing: {config['thresholds']['target_min_distance_km']} km)")
    lines.append(f"Searchable guess pool          : {len(guess_pool):,} cities")
    lines.append(f"Client bundle (game_data.json) : {bundle_kb:,.1f} KB uncompressed")
    lines.append("Filter breakdown:")
    for k, v in sorted(reason_counts.items(), key=lambda kv: -kv[1]):
        lines.append(f"  - {k:28s}: {v:,}")

    def format_table(title: str, start_rank: int, subset: list[dict[str, Any]]) -> None:
        lines.append("")
        lines.append(title)
        lines.append("-" * 96)
        lines.append(
            f"{'Rank':>4}  {'Name':<24} {'Country':<22} {'Depth':>6} {'L1Cov':>6} {'Langs':>5} {'SL':>4} {'Pop':>10}"
        )
        for idx, c in enumerate(subset, start_rank):
            lines.append(
                f"{idx:4d}  {c['name'][:23]:<24} {(c['country'] or '-')[:21]:<22} "
                f"{c['l1_depth_score']:6.4f} {c['l1_coverage']:6.3f} "
                f"{c['l1_langs_present']:2d}/{len(config['l1_languages']):<2d} "
                f"{c['sitelinks']:4d} {c['population']:10,d}"
            )

    format_table("TOP 35 SECRET CLUE TARGETS", 1, targets[:35])
    if len(targets) >= 115:
        format_table("SAMPLE: RANKS 100 - 115", 100, targets[99:115])
    if len(targets) >= 515:
        format_table("SAMPLE: RANKS 500 - 515", 500, targets[499:515])
    if len(targets) >= top_n:
        format_table(f"SAMPLE: RANKS {top_n - 19} - {top_n}", top_n - 19, targets[top_n - 20 : top_n])

    # Top 25 high-ranking filtered-out items (audit)
    lines.append("")
    lines.append("TOP 25 FILTERED-OUT ITEMS (AUDIT)")
    lines.append("-" * 96)
    all_rej = sorted(
        dedup_rejected,
        key=lambda p: p[0].get("l1_depth_score", 0.0),
        reverse=True,
    )[:15] + sorted(
        semantic_rejected,
        key=lambda p: p[0].get("sitelinks", 0),
        reverse=True,
    )[:15]
    for rec, reason in all_rej[:25]:
        sc = rec.get("l1_depth_score")
        sc_str = f"Depth={sc:.3f}" if sc is not None else f"SL={rec['sitelinks']:<4d}  "
        lines.append(
            f"  {rec['qid']:10s} {rec['name'][:24]:<24} {(rec['country'] or '-')[:18]:<18} {sc_str}  [{reason}]"
        )

    # Closest pairs remaining in targets
    closest = find_closest_pairs(targets, max_km=35.0)
    lines.append("")
    lines.append(f"CLOSEST TARGET PAIRS (<= 35 km): {len(closest)} pairs")
    lines.append("-" * 96)
    for d, c1, c2 in closest[:15]:
        r1 = targets.index(c1) + 1
        r2 = targets.index(c2) + 1
        lines.append(
            f"  {d:5.1f} km : #{r1} {c1['name']} ({c1['country']})  <-->  #{r2} {c2['name']} ({c2['country']})"
        )

    # Regional balance
    lines.append("")
    lines.append(f"REGIONAL DISTRIBUTION (Top 15 / Top 100 / Top {top_n})")
    lines.append("-" * 96)
    for n in (15, 100, top_n):
        sub = targets[:n]
        rc = Counter(rough_region(c["lat"], c["lon"]) for c in sub)
        summary = ", ".join(f"{k}: {v} ({100 * v / len(sub):.0f}%)" for k, v in rc.most_common())
        lines.append(f"  Top {n:4d}: {summary}")

    # Country distribution
    by_country = Counter(c["country"] or "(unknown)" for c in targets)
    lines.append("")
    lines.append(f"COUNTRY DISTRIBUTION IN TOP {top_n} (Top 20; {len(by_country)} total countries represented)")
    lines.append("-" * 96)
    for country, cnt in by_country.most_common(20):
        lines.append(f"  {country:<32s}: {cnt:4d}")

    report = "\n".join(lines) + "\n"
    (out_dir / "diagnostics.txt").write_text(report, encoding="utf-8")
    return report
