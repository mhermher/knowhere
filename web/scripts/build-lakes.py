"""
Build a compact GeoJSON FeatureCollection of major world lakes from
Natural Earth 1:50m public-domain vector data (`ne_50m_lakes.geojson`),
oriented in d3-geo's spherical winding convention (clockwise exterior rings,
counter-clockwise holes) for exact horizon clipping on 3D globes.
"""

from __future__ import annotations

import json
import urllib.request
from pathlib import Path

NE_50M_LAKES_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_lakes.geojson"
)

# Iconic major lakes at min_zoom == 4.0 to include alongside all min_zoom <= 3.0 lakes
EXTRA_LAKE_NAMES = {
    "Lake Kivu",
    "Lake Edward",
    "Lake Urmia",
    "Lake Van",
    "Lake Geneva",
    "Poyang Hu",
    "Lake Eyre North",
    "Lake Balaton",
}


def ring_signed_area(ring: list[list[float]]) -> float:
    """2D shoelace signed area in (lon, lat): > 0 is CCW, < 0 is CW."""
    area = 0.0
    n = len(ring)
    for i in range(n - 1):
        x1, y1 = ring[i]
        x2, y2 = ring[i + 1]
        area += (x1 * y2) - (x2 * y1)
    return 0.5 * area


def simplify_ring(ring: list[list[float]], want_cw: bool) -> list[list[float]] | None:
    """Round to 2 decimals (~1 km), dedup consecutive vertices, and enforce winding."""
    pts: list[list[float]] = []
    for coord in ring:
        pt = [round(float(coord[0]), 2), round(float(coord[1]), 2)]
        if not pts or pts[-1] != pt:
            pts.append(pt)
    if len(pts) >= 2 and pts[0] != pts[-1]:
        pts.append(pts[0])
    if len(pts) < 4:
        return None
    area = ring_signed_area(pts)
    if abs(area) < 1e-4:
        return None
    is_cw = area < 0
    if is_cw != want_cw:
        pts.reverse()
    return pts


def convert_polygon(rings: list[list[list[float]]]) -> list[list[list[float]]] | None:
    out: list[list[list[float]]] = []
    for idx, ring in enumerate(rings):
        # d3-geo convention: exterior ring = CW, interior islands (holes) = CCW
        cleaned = simplify_ring(ring, want_cw=(idx == 0))
        if cleaned is None:
            if idx == 0:
                return None
            continue
        out.append(cleaned)
    return out if out else None


def main() -> None:
    print(f"[lakes] Downloading {NE_50M_LAKES_URL} ...")
    req = urllib.request.Request(
        NE_50M_LAKES_URL,
        headers={"User-Agent": "PointWherePipeline/1.0 (Natural Earth 50m lakes)"},
    )
    raw = json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8"))

    features = []
    names = []
    for feat in raw.get("features", []):
        props = feat.get("properties") or {}
        name = (props.get("name") or "").strip()
        mz = props.get("min_zoom")
        keep = (mz is not None and float(mz) <= 3.0) or (name in EXTRA_LAKE_NAMES)
        if not keep:
            continue

        geom = feat.get("geometry") or {}
        gtype = geom.get("type")
        coords = geom.get("coordinates")
        if gtype == "Polygon":
            poly = convert_polygon(coords)
            if not poly:
                continue
            new_geom = {"type": "Polygon", "coordinates": poly}
        elif gtype == "MultiPolygon":
            polys = [p for p in (convert_polygon(c) for c in coords) if p]
            if not polys:
                continue
            new_geom = {"type": "MultiPolygon", "coordinates": polys}
        else:
            continue

        features.append(
            {
                "type": "Feature",
                "properties": {"n": name} if name else {},
                "geometry": new_geom,
            }
        )
        if name:
            names.append(name)

    out_path = Path(__file__).resolve().parent.parent / "src" / "assets" / "lakes.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {"type": "FeatureCollection", "features": features}
    text = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    out_path.write_text(text, encoding="utf-8")
    print(f"[lakes] Wrote {len(features)} major lakes -> {out_path} ({len(text) / 1024:.1f} KB)")
    print(f"[lakes] Sample: {', '.join(sorted(set(names))[:25])} ...")


if __name__ == "__main__":
    main()
