# Promotional video

Two versions of a promotional clip of the hub map, 1920×1080, 60 fps, H.264, no audio:

| File | Length | |
|------|--------|---|
| `hubs_map_promo.mp4` | 15 s | Opens on the map of Israel |
| `hubs_map_promo_intro.mp4` | 17.9 s | Opens with 2.9 s of H3 hexagons, then the same 15 s |

| Time (after the intro) | Shot |
|------|------|
| intro, 0–2.9 s | H3 hexagons at resolutions 4, 5, 6 and 7 emerge and dissolve into one another, each coloured by the top tier of the hubs inside, until the cells of the hubs give way to the hubs themselves |
| 0–4.5 s | All of Israel: the transit lines draw in and the hubs appear tier by tier (ארצי, then מטרופוליני, then עירוני), with national counters |
| 4.5–8.5 s | The camera flies to the Tel Aviv metropolitan area: the area's hub counts and name tags for its national hubs |
| 8.5–13.5 s | The camera dives to תחנת רכבת סבידור מרכז. The basemap turns to satellite imagery, the 500 / 1,000 / 1,500 m catchment rings expand, and a card shows its national rank, 2050 demand, modes, and the population and jobs within 1.5 km |
| 13.5–15 s | End title |

## Data

Every number on screen comes from `data/hub_prioritization_results.xlsx` (classified hubs only; the 27 "Not Hub" groups are left out):

- National counters: 16 ארצי, 83 מטרופוליני, 39 עירוני, 138 in all (whole country)
- Tel Aviv caption: 9 ארצי, 58 מטרופוליני, 20 עירוני, 87 in all (`Metro` = תל אביב)
- Savidor card: national rank 2 of 16 (`Overall_Rank` order among national hubs), 333,765 passengers a day (`TotalDemand`), 5 modes, 146.5K residents (`TotalPop_2050`) and 204K jobs (`TotalEmp_2050`) within 1.5 km

`promo/hubs-data.js` and `promo/h3-intro.js` are built from the workbook by `build_promo_data.py`. The site's own `hubs-data.js` is not used: it comes from an older run with 142 hubs.

```bash
pip install openpyxl h3
python3 promo/build_promo_data.py
```

## Rendering

```bash
node promo/render.js            # 15 s version, about 10 minutes
node promo/render.js --intro    # with the H3 intro
node promo/render.js --preview 2,7.5,12    # stills at those seconds, for checking a change
```

Each run writes a master (CRF 15, `*_master.mp4`, about 35 MB, not committed) and a share copy (CRF 22, about 12 MB).

The script needs Playwright with Chromium and `ffmpeg` with libx264, plus network access to `server.arcgisonline.com` (basemaps) and Google Fonts.

### Font

The text is set in Calibri. It is taken from the installed font, or from `promo/fonts/calibri.ttf` and `calibrib.ttf` (copy them from `C:\Windows\Fonts`; they are licensed fonts and are not committed). Without them the page falls back to Carlito, Calibri's metric-compatible clone, for Latin text and digits, and to Assistant for Hebrew, which Carlito lacks. `render.js` warns when Calibri is missing.

### How the stage works

`stage.html` is a film stage, not a page to browse (`stage.html?intro=1` adds the intro). `window.renderFrame(t)` sets the camera and every overlay for time `t` and waits for the map tiles. `render.js` captures the frames one by one and pipes them to ffmpeg. The same inputs always give the same video.

The camera does not move Leaflet's view on every frame, because Leaflet snaps the map to whole pixels and a slow move would shake. The Leaflet map is twice the frame size and stays on one view (an anchor) for a whole slow segment. The camera is a sub-pixel CSS transform of that map. During the flights the anchor is renewed when the zoom drifts from it, and the anchor schedule is worked out from the camera path alone.

The timing, the camera keyframes (`V0` … `V5`), the intro windows (`HEX_WIN`) and the focus hub (`FOCUS`) are in the script in `stage.html`.

Basemaps: Esri World Dark Gray Base and Esri World Imagery. The attribution is shown in the frame.
