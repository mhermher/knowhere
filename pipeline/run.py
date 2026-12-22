#!/usr/bin/env python3
"""
PointWhere Reproducible City Database Builder
---------------------------------------------
Usage:
    python -m pipeline.run
    python -m pipeline.run --config pipeline/config.json
    python -m pipeline.run --fresh   # ignore local caches and rebuild from APIs
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from .cleaning import build_guess_pool, deduplicate_targets, filter_semantic, select_scoring_candidates
from .export import export_all
from .scoring import assign_continuous_ratings, score_l1_article_depth
from .wikidata import (
    fetch_core_tables,
    fetch_english_aliases,
    fetch_localized_sitelinks,
    fetch_missing_countries,
    load_settlements,
)
from .wikipedia import fetch_article_depths

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = Path(__file__).resolve().parent / "config.json"


def main() -> None:
    parser = argparse.ArgumentParser(description="Build PointWhere city database (L1-article-depth).")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG, help="Path to pipeline config JSON")
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "data" / "raw", help="Raw API cache directory")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "data" / "output", help="Generated outputs directory")
    parser.add_argument("--fresh", action="store_true", help="Ignore caches and re-fetch everything from APIs")
    args = parser.parse_args()

    config = json.loads(args.config.read_text(encoding="utf-8"))
    args.raw_dir.mkdir(parents=True, exist_ok=True)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    # 1. Fetch & load Wikidata settlements, P31 flags, and P131 containment
    p_settlements, p_flags, p_p131 = fetch_core_tables(args.raw_dir, config, force=args.fresh)
    items = load_settlements(p_settlements, p_flags, p_p131)
    print(f"[load] Loaded {len(items):,} geolocated settlements with English labels")

    # 2. Semantic cleanup (config-driven P31 / metadata filtering)
    clean_items, semantic_rejected = filter_semantic(items, config)
    print(f"[clean] Retained {len(clean_items):,} clean settlements ({len(semantic_rejected):,} semantically filtered)")

    # 3. Select unbiased candidate pool & fetch localized Wikipedia article depths
    candidates = select_scoring_candidates(clean_items, config)
    print(f"[pool] Selected {len(candidates):,} candidates for L1-article-depth scoring")

    l1_codes = [entry["code"] for entry in config["l1_languages"]]
    sitelinks = fetch_localized_sitelinks(
        [c["qid"] for c in candidates], l1_codes, args.raw_dir, config, force=args.fresh
    )
    depths = fetch_article_depths(sitelinks, args.raw_dir, config, force=args.fresh)

    # 4. Score by L1-speaker-weighted article depth (zero population weighting)
    score_l1_article_depth(candidates, depths, config)

    # 5. Deduplicate targets (P131 containment + spatial min spacing)
    accepted_targets, dedup_rejected = deduplicate_targets(candidates, config)
    target_count = int(config["thresholds"]["target_count"])
    targets = accepted_targets[:target_count]
    print(f"[targets] Accepted {len(accepted_targets):,} non-overlapping targets; exporting top {len(targets):,}")

    # 6. Fetch English Wikidata altLabels for candidate cities & build broader searchable guess pool
    en_aliases = fetch_english_aliases(
        [c["qid"] for c in candidates], args.raw_dir, config, force=args.fresh
    )
    guess_pool = build_guess_pool(
        clean_items,
        targets,
        config,
        en_aliases=en_aliases,
        localized_sitelinks=sitelinks,
    )

    # 6b. Resolve country/territory labels for autonomous territories & non-Q6256 polities
    #     (e.g. Taiwan, Cayman Islands, Greenland, Faroe Islands, Bermuda, Guernsey, Jersey),
    #     and drop ancient-only ruins that have no living country/territory (e.g. Londinium, Lutetia).
    missing_country_qids = sorted(
        {r["qid"] for r in guess_pool if not r["country"]}
        | {t["qid"] for t in targets if not t["country"]}
    )
    if missing_country_qids:
        resolved_countries = fetch_missing_countries(
            missing_country_qids, args.raw_dir, config, force=args.fresh
        )
        for rec in targets:
            if not rec["country"] and resolved_countries.get(rec["qid"]):
                rec["country"] = resolved_countries[rec["qid"]]
        for rec in guess_pool:
            if not rec["country"] and resolved_countries.get(rec["qid"]):
                rec["country"] = resolved_countries[rec["qid"]]
        before_len = len(guess_pool)
        guess_pool = [r for r in guess_pool if r["country"]]
        dropped_no_country = before_len - len(guess_pool)
        if dropped_no_country:
            print(f"[clean] Dropped {dropped_no_country} historical/unresolved entries with no living country")

    assign_continuous_ratings(guess_pool, candidates)
    print(f"[guess] Built searchable guess pool of {len(guess_pool):,} cities with continuous rarity ratings")

    # 7. Export JSON bundle, readable files, and audit diagnostics
    report = export_all(
        out_dir=args.out_dir,
        targets=targets,
        guess_pool=guess_pool,
        semantic_rejected=semantic_rejected,
        dedup_rejected=dedup_rejected,
        total_raw=len(items),
        total_candidates=len(candidates),
        config=config,
    )
    print(report)
    print(f"[done] Artifacts written to {args.out_dir}")


if __name__ == "__main__":
    main()
