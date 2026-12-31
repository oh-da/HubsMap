# מפת המתח״מים — תיעדוף · Hub Prioritization Map

An interactive map that visualizes the output of the **Hub Prioritization**
pipeline. It plots every transit hub (מתח״ם) on a Leaflet map, colored by
classification and sized by daily demand, with filtering, ranking context and a
per-hub detail drawer.

> נתיבי איילון · חטיבת תוכנית אב — אגף מודלים

## What it does

- **Map** — each hub is a circle: color = classification
  (ארצי / מטרופוליני / עירוני / לא מסווג), radius = daily demand (log scale).
- **Filters** (right rail) — by classification, metropolitan area, planned
  transport modes, minimum daily demand, and maximum rank.
- **Detail drawer** — click a hub for its contextual rank, daily demand, number
  of modes, daily demand by mode (when the run's `hub_demand_by_mode.xlsx` is
  in `data/`, see below), 2050 population/employment catchment by ring (0–500 /
  500–1,000 / 1,000–1,500 m), planned modes and the lines passing through it.
- **Layers** — switch base map (light/gray/dark), toggle an inferred line
  network, toggle **shared layers** committed to the repo (see below), and
  upload your own GeoJSON overlays (persisted per-browser in `localStorage`).
- **Ranking tables** — the "טבלאות דירוג" button ranks the hubs of a tier
  nationally or by area; the CSV download has, per hub, the rank, total demand,
  score and modes, plus one `ביקוש – <mode>` column per mode when the demand
  by mode is loaded (empty for a hub without it, 0 for a mode the hub lacks).
- **Weights screen** — the "בחינת משקלות" button opens `weights.html`, a separate
  screen that recomputes the ranking under other weights and shows every hub
  against its published rank (see "Weights screen" below).
- **PNG export** — the download button in the map's tool stack saves the current
  map view (base map, hubs, visible layers, title card and attribution) as a 2×
  PNG. The filter rail, detail drawer and buttons are left out.

## Project layout

| File | Purpose |
|------|---------|
| `index.html` | Dashboard shell, styles and layout |
| `app.js` | Map, filtering, ranking and detail-drawer logic |
| `hubs-data.js` | **Auto-generated** `window.HUBS` array consumed by `app.js`, and `window.HUBS_SCORING` for the weights screen |
| `weights.html`, `weights.js` | The weights screen: mode-weight scenarios and criterion weights |
| `data/hub_prioritization_results.xlsx` | Source output of the prioritization pipeline |
| `data/hub_demand_by_mode.xlsx` | Optional: the same run's demand by mode, for the detail drawer |
| `scripts/generate_hubs_data.py` | Builds `hubs-data.js` from the xlsx |
| `layers/` | Shared GeoJSON layers shown to every viewer ([layers/README.md](layers/README.md)) |
| `compare/` | Network comparison against the agency network (see below) |
| `scripts/build_network_routes_map.py` | Builds `compare/mt_network_routes.html`, `compare/mt_network_lines.csv` and `compare/mt_network_decisions.csv` from the agency GeoPackage |
| `scripts/add_mot_differences.py` | Adds the marked differences of the agency GeoPackage to the two comparison pages |
| `.github/workflows/deploy-pages.yml` | Auto-deploys the site to GitHub Pages on push to `main` |

### Weights screen

`weights.html` lets a viewer test how far the ranking depends on the weights.
It changes nothing in the published results, and the map does not read it.

- **Mode weights** — four scenarios for the weight of each mode in the service
  score: the model's current 5–8 scale (כרמלית, רכבלית, BRT, רק"ל 5 · מטרו,
  רכבת פרברית 6 · רכבת בינעירונית 7 · רכבת מהירה 8), which the screen opens on;
  the model's earlier 2–8 scale; all modes equal; three groups
  (local: כרמלית, רכבלית · metropolitan: BRT, רק"ל, מטרו, רכבת פרברית ·
  national: רכבת בינעירונית, רכבת מהירה) with equal weight inside a group and
  each group twice the one below it (1, 2, 4). The scenarios are the
  `SCENARIOS` list at the top of `weights.js`.
- **Criterion weights** — one slider per criterion; the total cannot pass
  100 %. While less than 100 % is allocated the score is taken relative to the
  allocated total. Until a slider is moved, the screen uses the weights the
  published score was made with.
- **Result** — per tier and area, each hub's new rank and score next to the
  published ones, the number of hubs that moved and the largest move, and a
  CSV download.

The calculation follows the HubPrioritizing pipeline: service score = square
root of the lines per mode × mode weight, +10 % per mode beyond the first,
min-max to 1–10 within the hub type; final score = Σ criterion score ×
criterion weight. Every scenario uses the square root, so they differ only in
the mode weights. The other four criterion scores are read from the workbook
as they are.
`scripts/generate_hubs_data.py` writes what the screen needs: `scoring` per hub
(lines per mode, the five 1–10 criterion scores) and `window.HUBS_SCORING`, the
criterion weights behind the published score. Those are recovered per hub type
by least squares (the published score is the mean of 10,000 random weight sets,
which is linear in the criterion scores), so with the current 5–8 scale and no slider
moved the screen reproduces the published ranking exactly.

### `compare/`

Outputs of the network comparison run (our routes and hubs vs. the agency's
`MT_Network`). Nothing in the dashboard reads these files; the two HTML maps
are standalone pages.

| File | Purpose |
|------|---------|
| `compare_config.json` | Matching tolerances and thresholds used for the run |
| `compare_report.md`, `compare_report.json` | Run report: inputs, metrics and findings |
| `network_comparison.xlsx` | Comparison tables |
| `network_comparison.gpkg` | Comparison geometries (GeoPackage) |
| `network_comparison_routes.html` | Standalone map of the route comparison |
| `network_comparison_hubs.html` | Standalone map of the hub comparison |
| `MT_Network_12-11-2026.gpkg` | The agency network (layers `lines`, `stations`, `mot_differences`; EPSG:2039) |
| `MT_Network_MetaData.xlsx` | Code dictionary of the agency network (Hebrew labels) |
| `hub_results_vs_mt_network.xlsx` | Every hub of `data/hub_prioritization_results.xlsx` with the agency hub that matches it, by the rules of the hubs page (sheets `Hubs`, `Pairs`, the agency hubs and `About`). The results workbook is a later run than the one the pages were made from, so the pairs were worked out again for its 165 hubs |
| `mt_network_routes.html` | Standalone map of the agency routes, coloured by mode, with route names; filters by mode and by opening year ("up to 2050" = every line that opens by 2050) |
| `mt_network_decisions.csv` | The decision for every route: the columns of `mt_network_lines.csv` plus `status` and `comment`. Written by the routes map (see "Decision tracking") |
| `mt_network_lines.csv` | The same routes as a table, one row per route: mode, line number and names, opening and closing year, plan, length and number of stops (UTF-8 with BOM, opens in Excel) |

The comparison files were produced by `hubs compare-network` of the
[HubPrioritizing](https://github.com/oh-da/HubPrioritizing) project from the
2026-11-04 run. The `lines` and `stations` layers of
`MT_Network_12-11-2026.gpkg` are the same network that run was compared with:
re-running the comparison against it reproduces every row of
`network_comparison.xlsx`, so the comparison files are current for it.

The two comparison pages also show the 18 points of the GeoPackage's
`mot_differences` layer as a set of their own ("Marked differences"): the
`line` points on the routes page, the `hub` points on the hubs page, each with
who is to correct it, the reason and the note. They are added by a script that
inserts one marked block into each page and can be run again at any time, also
after the pages are regenerated:

```bash
pip install geopandas
python3 scripts/add_mot_differences.py --gpkg compare/MT_Network_12-11-2026.gpkg
```

The agency file gives no origin or destination for a line, so the table has
none either.

To rebuild the routes map and the table after replacing the GeoPackage:

```bash
pip install geopandas openpyxl
python3 scripts/build_network_routes_map.py \
    --gpkg compare/MT_Network_12-11-2026.gpkg \
    --meta compare/MT_Network_MetaData.xlsx \
    --out compare/mt_network_routes.html \
    --csv compare/mt_network_lines.csv \
    --decisions compare/mt_network_decisions.csv --github-repo oh-da/HubsMap \
    --leaflet ../vendor/leaflet
```

Run it on an up-to-date checkout of `main`: the script rewrites
`mt_network_decisions.csv` with the current lines and keeps the status and
comment that are already in the file.

### Decision tracking

The routes map records, for every line, whether it has to be updated in the
Hubs model. Click a line (or pick it under "Find a line"): its popup has four
choices — **Updated**, **No need to update**, **Need to update**,
**Irrelevant** — and a comment box. The panel counts the lines per status,
the "any decision" filter shows one status (or the lines not decided yet), and
a decided line carries a mark beside its name on the map.

Changes are kept in the browser until **Save to GitHub** is pressed. Saving
commits `compare/mt_network_decisions.csv` to `main` through the GitHub API, so
everyone sees the same decisions and the file's history shows who changed what.
Before writing, the page reads the file again and keeps the decisions other
people saved in the meantime.

Saving needs a GitHub token, asked for on the first save and kept in that
browser only:

1. GitHub → **Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token**.
2. **Repository access**: "Only select repositories" → `HubsMap`.
3. **Permissions → Repository permissions → Contents**: "Read and write".

Anyone can open the map and read the decisions; only people with such a token
can save. A save is a commit to `main` that changes only the decisions file,
and such a commit does not redeploy the site: the map reads the file through
the GitHub API, so it shows the saved decisions at once. The copy of the file
on the site is only a fallback for when the API cannot be reached, and it is
refreshed by the next deploy.
Because the page handles a token, it loads Leaflet from this site's own
`vendor/leaflet` instead of a CDN.

## Regenerating the data

`hubs-data.js` is generated from the pipeline's results sheet (named
`hub_prioritization_results`; the generator also falls back to the only sheet if
it's named differently). After dropping a new xlsx into `data/`, regenerate it:

```bash
pip install openpyxl
python3 scripts/generate_hubs_data.py \
    --xlsx data/hub_prioritization_results.xlsx \
    --out hubs-data.js
```

### Demand by mode

The pipeline also writes `hub_demand_by_mode.xlsx`: each hub's `TotalDemand`
split by mode. Put it in `data/` next to the results workbook **of the same run**
and regenerate: the generator reads it automatically (or pass `--by-mode PATH`)
and the drawer shows a bar of the split with the passengers and share of each
mode. Without the file nothing changes and the drawer has no such section.

All rail (high-speed, interurban, suburban) is one mode, `רכבת`: the pipeline
does not split a station's riders between rail services by line count. To apply
this to a file written by an earlier run, use `scripts/rebuild_demand_by_mode.py`
of HubPrioritizing (no new run needed).

Hubs are matched on `group`. A hub whose `TotalDemand` differs between the two
files gets no split, and the generator prints a warning listing those groups:
that means the files come from different runs.

| Hub field | Source (`hub_demand_by_mode.xlsx`) | Notes |
|-----------|------------------------------------|-------|
| `demandByMode` | sheet `ByMode_Long`: `ModeHE`, `Demand` | list of `{mode, demand}` |
| `demandShared` | sheet `ByMode`: `Demand_SharedNodes` | demand at stations served by several modes, split between them by line count; shown as a note |
| `demandOverride` | sheet `ByMode`: `ManualOverride` | a manual demand correction applies to the hub; shown as a note |

### Column mapping

The generator maps the spreadsheet's results sheet onto the fields `app.js`
expects:

| Hub field | xlsx column | Notes |
|-----------|-------------|-------|
| `name` | `HubNameHE` | |
| `lat`, `lng` | `y`, `x` | latitude / longitude |
| `type` | `HubTypeHE` | ארצי / מטרופוליני / עירוני / Not Hub |
| `metro` | `Metro` | metropolitan area |
| `ring` | `LocationForChart` | גלעין / טבעת / חוץ |
| `rank` | `Overall_Rank` | drives ranking + the rank slider |
| `demand` | `TotalDemand` | daily passengers |
| `logDemand` | `LogDemand` | marker radius scale |
| `numModes` | `Num_Modes` | |
| `modes` | `Modes_ForPlot` | comma-separated Hebrew mode names |
| `lines` | `Line_Names_forPlot` | comma-separated Hebrew line names (older exports: `LineNamesHE`) |
| `pop`, `emp` | `TotalPop_2050`, `TotalEmp_2050` | 1.5 km catchment, 2050 |
| `pop_0_500` … `emp_1000_1500` | matching columns | catchment by ring |

## Running locally

It's a static site — serve the folder and open it:

```bash
python3 -m http.server 8000
# then open http://localhost:8000/index.html
```

(A server is needed rather than opening the file directly, because `app.js`
fetches `hubs-data.js`, the shared layers, and remote map tiles.)

## Shared layers

Drop a GeoJSON file into `layers/` and register it in `layers/layers.json` to
make it a toggle that **every viewer** sees. This is the way to publish extra
layers (rail lines, planning boundaries, shapefiles converted to GeoJSON) — see
[`layers/README.md`](layers/README.md) for the conversion/reprojection steps.
(The in-app upload button is separate: those layers stay in one person's
browser via `localStorage` and are not shared.)

## Hosting (GitHub Pages)

The site is published with one shareable link via GitHub Pages:

1. In the repo: **Settings → Pages → Build and deployment → Source = "GitHub
   Actions"** (one-time).
2. Merge to `main`. The [`deploy-pages.yml`](.github/workflows/deploy-pages.yml)
   workflow builds and deploys automatically on every push to `main` (except a
   push that only changes `compare/mt_network_decisions.csv`), and retries the
   deploy step once if GitHub fails it.
3. Share the URL — `https://hubsmap.ohad.pro/`.

Every later push to `main` (new data, new layers) redeploys automatically.
Since this is a purely client-side site, **all hub data is downloadable by
anyone who can open the link** — a GitHub Pages site is public. Don't publish
data here that shouldn't be public.

### Custom domain

The site is served from `hubsmap.ohad.pro`. Two things make that work:

- The [`CNAME`](CNAME) file at the repo root. The deploy workflow uploads the
  whole repo (`path: '.'`), so this file ships with every deploy and the domain
  survives redeploys.
- A DNS `CNAME` record at the registrar (GoDaddy, on `ohad.pro`):
  `hubsmap` → `oh-da.github.io`.

After DNS propagates, set **Settings → Pages → Custom domain** to
`hubsmap.ohad.pro` and tick **Enforce HTTPS** once the certificate is issued.
To change the domain later, edit the `CNAME` file and the DNS record together —
changing only one of them takes the site offline.
