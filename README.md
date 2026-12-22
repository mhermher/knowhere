# PointWhere

A client-side 3D globe geography game suite powered by a reproducible, config-driven Wikidata + Wikipedia L1-article-depth city database.

## Game Modes (Unified 0–100 Scoring)

1. **Triangulate** (Endless & Daily · Top 100 / Easy 250 / Classic 500 / Hard 1,000 / Extreme 2,500)
   - A hidden mystery city (`?`) sits at the center of a blank 3D globe (North up). Each guess shoots an animated great-circle vector outward from `? → guess` with distance and bearing, auto-zooming to your closest 3 guesses.
   - Solve in 1–4 guesses for **100 pts**, with `−5 pts` per guess from the 5th onward (95 / 90 / 85 / 80); misses scale on a 4th-power closeness curve relative to blind guess #1 (`0–79`).
   - Post-game reveals world coastlines, country borders, and major lakes directly beneath your triangulation arcs.
2. **Circle** (Easy 500 km / Medium 300 km / Hard 175 km)
   - Name 5 cities inside a glowing geodesic circle on the 3D globe while avoiding the 3 highest-rated cities inside (`#1 = 5 pts`, `#2 = 10 pts`, `#3 = 15 pts`, all others inside `= 20 pts`, outside `= 0 pts`).
3. **Beeline** (Easy Borders / Medium Coastlines / Hard No Map)
   - Name 5 cities as close as possible (spherical perpendicular distance) to the curved great-circle segment between two cities (`2–20 pts` each, `0` off-segment). Guesses inside the `50 km` endpoint cushions bounce without penalty.

Also includes a searchable **City Index** (~32.5k locations with continuous ratings, aliases, and Wikipedia links) and a persistent `localStorage` **Stats & Geographic Rating** dashboard tracking every mode, difficulty tier, and 10 world regions.

---

## Reproducible City Database Pipeline

Generated data artifacts (`data/` and `web/public/data/`) are excluded from Git (`.gitignore`). The full dataset—**2,500 non-overlapping secret clue targets** and **~32,500 searchable cities**—is built from live Wikidata and Wikipedia APIs using Python 3 standard library only (zero external packages):

```bash
python -m pipeline.run
```

Options:
- `--config pipeline/config.json` — declarative ontology QIDs, name filters, L1 language weights, spacing, and pool thresholds
- `--fresh` — ignore local caches in `data/raw/` and re-fetch everything from Wikidata and Wikipedia
- `--out-dir <path>` — write outputs to a custom directory

### Pipeline Overview
1. **Wikidata Discovery (`pipeline/wikidata.py`)**: Fetches geolocated settlements (`Q486972`, `Q15284`, `Q515`, ≥ 20 sitelinks), direct `P31` flags, `P131` containment edges, localized sitelinks, English `skos:altLabel` aliases (e.g. `Port Blair` → `Srivijayapuram`), and territory country labels via QLever with automatic batched WDQS fallback.
2. **Semantic Cleanup (`pipeline/cleaning.py`)**: Config-driven removal of fictional places, neighborhoods/boroughs/districts, counties/parishes/provinces/regencies, airports/parks/lakes/monasteries/camps, metro/twin-city wrappers, and historical-only ruins while retaining living ancient cities.
3. **L1-Article-Depth Scoring (`pipeline/wikipedia.py`, `pipeline/scoring.py`)**: Fetches Wikipedia article byte lengths (`prop=info`) across the top 28 languages by Ethnologue L1 native speakers, normalizing $\log_{10}(\text{bytes} + 1)$ per language with zero population or pageview bias, plus a smooth `[0.000, 1.000]` continuous prominence rating across all ~32.5k cities.
4. **Target Deduplication & Export (`pipeline/cleaning.py`, `pipeline/export.py`)**: Enforces `P131` containment and `25 km` minimum spacing for the Top 2,500 targets, adds regional qualifiers and multilingual aliases, and exports `data/output/game_data.json` (~3 MB raw / ~850 KB gzipped).

---

## Local Development (`web/`)

```bash
cd web
npm install
npm run dev
```

`dev` and `build` automatically sync `data/output/game_data.json` into `web/public/data/game_data.json`.

---

## Deploying to GitHub Pages (Without Committing Generated Data)

The workflow in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) deploys `web/dist` to GitHub Pages by downloading `game_data.json` from a permanent GitHub Release asset (`data-latest`), keeping Git 100% pure source code:

1. Push this repo to GitHub on `main`.
2. Upload your locally built `data/output/game_data.json` as the `data-latest` release asset:
   ```bash
   gh release create data-latest data/output/game_data.json \
     --title "PointWhere City Dataset" \
     --notes "Generated via python -m pipeline.run"
   ```
3. In GitHub repo settings: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
4. Trigger **Actions → Deploy PointWhere to GitHub Pages → Run workflow** (subsequent pushes to `main` deploy automatically).
5. To publish a refreshed dataset later:
   ```bash
   python -m pipeline.run
   gh release upload data-latest data/output/game_data.json --clobber
   ```
