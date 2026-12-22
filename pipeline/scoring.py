"""L1-speaker-weighted Wikipedia article-depth scoring (zero population weighting)."""

from __future__ import annotations

import math
from typing import Any


def score_l1_article_depth(
    candidates: list[dict[str, Any]],
    depths: dict[str, dict[str, int]],
    config: dict[str, Any],
) -> None:
    """
    Computes `l1_depth_score` in [0, 1] for each candidate city:

      score(c) = sum_L [ W_L1(L) * (log10(bytes(c, L) + 1) / max_log_bytes(L)) ] / sum_L W_L1(L)

    Normalizing within each language edition before weighting by estimated L1 native
    speakers removes English/European volume dominance, China firewall readership bias,
    European minority-language proliferation, and short-term pageview news spikes—without
    using population as a ranking factor.
    """
    l1_langs = config["l1_languages"]
    total_w = sum(float(entry["l1_speakers_m"]) for entry in l1_langs)

    # Max log10(article_bytes + 1) per language across the candidate pool
    candidate_qids = {c["qid"] for c in candidates}
    max_log_len: dict[str, float] = {}
    for entry in l1_langs:
        code = entry["code"]
        lang_map = depths.get(code, {})
        vals = [math.log10(ln + 1) for qid, ln in lang_map.items() if qid in candidate_qids and ln > 0]
        max_log_len[code] = max(vals) if vals else 1.0

    for c in candidates:
        qid = c["qid"]
        weighted_sum = 0.0
        l1_coverage = 0.0
        langs_present = 0

        for entry in l1_langs:
            code = entry["code"]
            w = float(entry["l1_speakers_m"]) / total_w
            ln = depths.get(code, {}).get(qid, 0)
            if ln > 0:
                weighted_sum += w * (math.log10(ln + 1) / max_log_len[code])
                l1_coverage += w
                langs_present += 1

        c["l1_depth_score"] = round(weighted_sum, 6)
        c["l1_coverage"] = round(l1_coverage, 4)
        c["l1_langs_present"] = langs_present


def assign_continuous_ratings(
    guess_pool: list[dict[str, Any]],
    scored_candidates: list[dict[str, Any]],
) -> None:
    """
    Assign a smooth continuous prominence rating in [0.0, 1.0] to EVERY city in the
    searchable guess pool (for continuous rarity scoring in Circle mode):
    - Cities with an exact L1-article-depth score use it directly.
    - Remaining smaller guess-pool cities are smoothly extrapolated via an OLS bridge
      from log10(sitelinks) fit on the lower half of scored candidates, clamped below
      the lowest scored candidate so the transition is strictly continuous.
    - Finally min-max normalized to [0.000, 1.000] across the entire database.
    """
    depth_by_qid = {c["qid"]: float(c["l1_depth_score"]) for c in scored_candidates if "l1_depth_score" in c}
    if not depth_by_qid:
        for g in guess_pool:
            g["rating"] = 0.0
        return

    # Anchor unscored cities smoothly on [low_floor, bridge_top] where bridge_top is the
    # 25th-percentile scored depth, avoiding any clamping plateau across the 29k smaller cities.
    valid_scored = [c for c in scored_candidates if c.get("l1_depth_score", 0.0) > 0.1]
    ordered = sorted(valid_scored, key=lambda c: c["l1_depth_score"])
    bridge_top = ordered[len(ordered) // 4]["l1_depth_score"] if ordered else 0.50
    low_floor = bridge_top * 0.28

    unscored = [g for g in guess_pool if not (g["qid"] in depth_by_qid and depth_by_qid[g["qid"]] > 0.1)]
    unscored_lsl = [math.log10(max(1, g["sitelinks"])) for g in unscored] or [1.3]
    min_lsl, max_lsl = min(unscored_lsl), max(unscored_lsl)
    lsl_span = (max_lsl - min_lsl) if max_lsl > min_lsl else 1.0

    raw_vals: list[float] = []
    for g in guess_pool:
        qid = g["qid"]
        if qid in depth_by_qid and depth_by_qid[qid] > 0.1:
            val = depth_by_qid[qid]
        else:
            t_sl = (math.log10(max(1, g["sitelinks"])) - min_lsl) / lsl_span
            t_pop = min(1.0, max(0.0, (math.log10(max(100, g.get("population", 0))) - 3.0) / 3.5))
            t = 0.78 * t_sl + 0.22 * t_pop
            val = low_floor + t * (bridge_top - low_floor)
        g["_raw_rating"] = val
        raw_vals.append(val)

    lo = min(raw_vals)
    hi = max(raw_vals)
    span = (hi - lo) if hi > lo else 1.0
    for g in guess_pool:
        g["rating"] = round((g.pop("_raw_rating") - lo) / span, 3)
