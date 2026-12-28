/**
 * Builds the data the animated shop hero needs from the shopfront illustration (run by hand when that picture changes):
 *   node apps/web/scripts/build-hero-map.mjs
 * - shopfront-map-v1.webp: red = depth (0 far, 1 near), green = lit windows and lamps, blue = how much the awning sways.
 * - shopfront-v1-800.webp: the same picture for phones.
 * Shapes are traced by hand on the 1200 x 800 illustration. Needs Playwright's Chromium, which the e2e tests already use.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('@playwright/test');
const art = new URL('../public/artwork/', import.meta.url);
const picture = (await readFile(new URL('shopfront-v1.webp', art))).toString('base64');

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const page = await browser.newPage();
const out = await page.evaluate(async (base64) => {
  const W = 600, H = 400;
  const layer = (blur, draw) => {
    const make = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c.getContext('2d', { willReadFrequently: true }); };
    const sharp = make();
    sharp.fillStyle = '#000'; sharp.fillRect(0, 0, W, H); sharp.scale(W / 1200, H / 800);
    draw(sharp);
    const soft = make(); soft.filter = `blur(${blur}px)`; soft.drawImage(sharp.canvas, 0, 0);
    return soft.getImageData(0, 0, W, H).data;
  };
  const grey = (v) => `rgb(${v * 255} ${v * 255} ${v * 255})`;
  const poly = (g, fill, points) => { g.fillStyle = typeof fill === 'number' ? grey(fill) : fill; g.beginPath(); points.forEach(([x, y]) => g.lineTo(x, y)); g.closePath(); g.fill(); };
  const oval = (g, fill, x, y, rx, ry) => { g.fillStyle = typeof fill === 'number' ? grey(fill) : fill; g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
  const slope = (g, [x0, y0, a], [x1, y1, b]) => { const s = g.createLinearGradient(x0, y0, x1, y1); s.addColorStop(0, grey(a)); s.addColorStop(1, grey(b)); return s; };
  const AWNING = [[150, 118], [957, 66], [917, 205], [880, 228], [845, 212], [740, 236], [600, 238], [440, 246], [200, 254], [100, 256], [68, 212]];
  const WINDOWS = [[[205, 235], [436, 235], [436, 553], [205, 540]], [[487, 268], [612, 262], [612, 626], [487, 616]], [[648, 235], [929, 222], [929, 566], [648, 568]]];

  // Gentle steps and a wide blur: sharp ones bend the straight walls behind the bicycle and the tree.
  const depth = layer(12, (g) => {
    g.fillStyle = grey(0.35); g.fillRect(0, 0, 1200, 800);
    poly(g, slope(g, [975, 0, 0.5], [1180, 0, 0.3]), [[960, 0], [1200, 80], [1200, 680], [960, 700]]);
    poly(g, slope(g, [0, 610, 0.5], [0, 790, 1]), [[0, 690], [200, 640], [960, 690], [1200, 630], [1200, 800], [0, 800]]);
    WINDOWS.forEach((w) => poly(g, 0.22, w));
    poly(g, slope(g, [0, 90, 0.4], [0, 240, 0.65]), AWNING);
    oval(g, 0.7, 1080, 215, 66, 62);
    oval(g, 0.7, 130, 420, 135, 155); poly(g, 0.78, [[65, 545], [185, 545], [170, 665], [82, 665]]); // olive tree
    poly(g, 0.78, [[170, 555], [345, 580], [345, 668], [170, 668]]); // parcels
    poly(g, 0.74, [[792, 552], [942, 552], [935, 710], [800, 710]]); // herbs
    poly(g, 0.58, [[958, 470], [1090, 450], [1168, 510], [1168, 665], [1005, 712], [955, 640]]); // bicycle
  });
  const glow = layer(4, (g) => {
    WINDOWS.forEach((w) => poly(g, 0.55, w));
    for (const [x, y, r] of [[740, 290, 95], [545, 318, 60], [585, 308, 60], [681, 345, 45], [270, 250, 50], [345, 250, 50], [800, 240, 50], [905, 240, 45]]) {
      const lamp = g.createRadialGradient(x, y, 0, x, y, r); lamp.addColorStop(0, '#fff'); lamp.addColorStop(1, 'rgb(255 255 255 / 0)'); oval(g, lamp, x, y, r, r);
    }
    poly(g, 0, AWNING);
    oval(g, 0.6, 1082, 215, 52, 50);
  });
  const sway = layer(3, (g) => poly(g, slope(g, [0, 110, 0], [0, 250, 1]), AWNING));

  const map = document.createElement('canvas'); map.width = W; map.height = H;
  const g = map.getContext('2d'), image = g.createImageData(W, H);
  for (let i = 0; i < image.data.length; i += 4) { image.data[i] = depth[i]; image.data[i + 1] = glow[i]; image.data[i + 2] = sway[i]; image.data[i + 3] = 255; }
  g.putImageData(image, 0, 0);

  const full = new Image(); full.src = 'data:image/webp;base64,' + base64; await full.decode();
  const small = document.createElement('canvas'); small.width = 800; small.height = Math.round(800 * full.height / full.width);
  const s = small.getContext('2d'); s.imageSmoothingQuality = 'high'; s.drawImage(full, 0, 0, small.width, small.height);
  return { size: [full.width, full.height], map: map.toDataURL('image/webp', 0.9), small: small.toDataURL('image/webp', 0.82) };
}, picture);
await browser.close();
for (const [name, url] of [['shopfront-map-v1.webp', out.map], ['shopfront-v1-800.webp', out.small]]) {
  const bytes = Buffer.from(url.split(',')[1], 'base64');
  await writeFile(new URL(name, art), bytes);
  console.log(name, Math.round(bytes.length / 102.4) / 10 + ' kB', 'from', out.size.join(' x '));
}
