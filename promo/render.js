/* Renders promo/stage.html frame by frame and encodes the promotional video.
 *
 *   node promo/render.js                    # 15 s version  -> promo/hubs_map_promo.mp4
 *   node promo/render.js --intro            # with the H3 intro (17.9 s) -> promo/hubs_map_promo_intro.mp4
 *   node promo/render.js --preview 1,6,12   # stills at those seconds -> promo/preview_*.png
 *   node promo/render.js --fps 30
 *
 * Each run writes a master (CRF 15, *_master.mp4, not committed) and a share copy (CRF 22).
 * Needs Playwright (Chromium) and ffmpeg with libx264. Each frame waits until its map
 * tiles have loaded, so the result does not depend on network speed.
 * The data comes from promo/hubs-data.js and promo/h3-intro.js (promo/build_promo_data.py).
 */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : dflt; };
const INTRO = args.includes('--intro');
const FPS = Number(opt('fps', 60));
const base = INTRO ? 'hubs_map_promo_intro' : 'hubs_map_promo';
const SHARE = path.resolve(opt('out', path.join(__dirname, base + '.mp4')));
const MASTER = SHARE.replace(/\.mp4$/, '_master.mp4');
const PREVIEW = opt('preview', null);
const W = 1920, H = 1080;

const run = (cmd, argv, opts) => new Promise((res, rej) => {
  const p = spawn(cmd, argv, opts); p.on('close', c => c ? rej(new Error(`${cmd} exited ${c}`)) : res()); if (opts && opts.feed) opts.feed(p);
});

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const lines = fs.readFileSync(path.join(__dirname, '..', 'layers', 'lines.geojson'), 'utf8');
  await page.addInitScript(`window.LINES=${lines};`);
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.goto('file://' + path.join(__dirname, 'stage.html') + (INTRO ? '?intro=1' : ''));
  const info = await page.evaluate(() => window.stageReady);
  if (!info.calibri) console.warn('Calibri not found (not installed, no promo/fonts/calibri.ttf): rendering with Carlito + Assistant');
  const DURATION = Number(opt('duration', info.total));

  const shoot = async t => {
    const ok = await page.evaluate(t => window.renderFrame(t), t);
    if (!ok) console.warn(`t=${t.toFixed(3)}: tiles still loading after timeout`);
    return page.screenshot({ type: 'png' });
  };

  if (PREVIEW) {
    for (const t of PREVIEW.split(',').map(Number)) {
      const file = path.join(__dirname, `preview_${INTRO ? 'intro_' : ''}${String(t).replace('.', '_')}.png`);
      fs.writeFileSync(file, await shoot(t));
      console.log('wrote', file);
    }
    await browser.close();
    return;
  }

  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(FPS), '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '15', '-pix_fmt', 'yuv420p', '-profile:v', 'high',
    '-movflags', '+faststart', MASTER], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise(r => ff.on('close', r));
  const N = Math.round(FPS * DURATION);
  const t0 = Date.now();
  for (let f = 0; f < N; f++) {
    const buf = await shoot(f / FPS);
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (f % 120 === 0) console.log(`frame ${f}/${N}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
  ff.stdin.end();
  await done;
  await browser.close();
  console.log('wrote', MASTER);
  // lighter copy for sharing and for the repository
  await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', MASTER, '-c:v', 'libx264', '-preset', 'slow', '-crf', '22',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', SHARE], { stdio: 'inherit' });
  console.log('wrote', SHARE);
})();
