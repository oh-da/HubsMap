/* Renders promo/stage.html frame by frame and encodes the promotional video.
 *
 *   node promo/render.js                         # master (CRF 15) -> promo/hubs_map_promo_master.mp4
 *                                                # + share copy (CRF 22) -> promo/hubs_map_promo.mp4
 *   node promo/render.js --preview 1,6,12        # stills at those seconds -> promo/preview_*.png
 *   node promo/render.js --fps 30 --out x.mp4
 *
 * Needs Playwright (Chromium) and ffmpeg with libx264. Each frame waits until its map
 * tiles have loaded, so the result does not depend on network speed.
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const FPS = Number(opt('fps', 60));
const DURATION = Number(opt('duration', 15));
const OUT = path.resolve(opt('out', path.join(__dirname, 'hubs_map_promo_master.mp4')));
const SHARE = path.resolve(opt('share', path.join(__dirname, 'hubs_map_promo.mp4')));
const PREVIEW = opt('preview', null);
const W = 1920, H = 1080;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const lines = fs.readFileSync(path.join(__dirname, '..', 'layers', 'lines.geojson'), 'utf8');
  await page.addInitScript(`window.LINES=${lines};`);
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto('file://' + path.join(__dirname, 'stage.html'));
  await page.evaluate(() => window.stageReady);

  const shoot = async t => {
    const ok = await page.evaluate(t => window.renderFrame(t), t);
    if (!ok) console.warn(`t=${t.toFixed(3)}: tiles still loading after timeout`);
    return page.screenshot({ type: 'png' });
  };

  if (PREVIEW) {
    for (const t of PREVIEW.split(',').map(Number)) {
      const file = path.join(__dirname, `preview_${String(t).replace('.', '_')}.png`);
      fs.writeFileSync(file, await shoot(t));
      console.log('wrote', file);
    }
    await browser.close();
    return;
  }

  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
    '-movflags', '+faststart', OUT], { stdio: ['pipe', 'inherit', 'inherit'] });
  const N = Math.round(FPS * DURATION);
  const t0 = Date.now();
  for (let f = 0; f < N; f++) {
    const buf = await shoot(f / FPS);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (f % 60 === 0) console.log(`frame ${f}/${N}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  await browser.close();
  console.log('wrote', OUT);
  // lighter copy for sharing and for the repository
  const sh = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', OUT, '-c:v', 'libx264', '-preset', 'slow', '-crf', '22',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', SHARE], { stdio: 'inherit' });
  await new Promise(r => sh.on('close', r));
  console.log('wrote', SHARE);
})();
