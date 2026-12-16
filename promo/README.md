# Promotional video

`hubs_map_promo.mp4` is a 15-second promotional clip of the hub map (1920×1080, 60 fps, H.264, no audio).

| Time | Shot |
|------|------|
| 0–4.5 s | All of Israel: the transit lines draw in, and the hubs appear tier by tier (ארצי, then מטרופוליני, then עירוני) with counters |
| 4.5–8.5 s | The camera flies to the Tel Aviv metropolitan area: hub counts for the area and name tags for its national hubs |
| 8.5–13.5 s | The camera dives to תחנת רכבת סבידור מרכז (national rank #1). The basemap turns to satellite imagery, the 500 / 1,000 / 1,500 m catchment rings expand, and a card shows 2050 demand, modes and the population and jobs in the catchment |
| 13.5–15 s | End title |

Every number on screen is read from `hubs-data.js` and `layers/lines.geojson`. Re-render after the data changes and the video follows.

## Rendering

```bash
node promo/render.js                       # about 8 minutes: master (CRF 15, ~34 MB, not committed) + share copy (CRF 22, ~12 MB)
node promo/render.js --preview 2,7.5,12    # stills at those seconds, for checking a change
```

The script needs Playwright with Chromium and `ffmpeg` with libx264, plus network access to `server.arcgisonline.com` (basemaps) and Google Fonts.

`stage.html` is a film stage, not a page to browse. `window.renderFrame(t)` sets the camera and every overlay for time `t` and waits for the map tiles. `render.js` captures the frames one by one and pipes them to ffmpeg. The same inputs always give the same video.

The timing, the camera keyframes (`V0` … `V4`) and the focus hub (`FOCUS`) are at the top of the script in `stage.html`.

Basemaps: Esri World Dark Gray Base and Esri World Imagery. The attribution is shown in the frame.
