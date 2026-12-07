// Render one PNG per chart by screenshotting its Flourish embed, plus a card thumbnail.
// Usage: node render-images.mjs site/data.json site/images [--full]
// Skips charts whose image already exists unless --full is given.
import { chromium } from 'playwright';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const [dataPath, outDir, flag] = process.argv.slice(2);
const FULL = flag === '--full';
const WIDTH = 900, SCALE = 2, THUMB = 450, CONCURRENCY = 4;
const charts = JSON.parse(fs.readFileSync(dataPath, 'utf8')).filter(c => !c.nodl);
fs.mkdirSync(path.join(outDir, 'thumb'), { recursive: true });

const todo = charts.filter(c => FULL || !fs.existsSync(path.join(outDir, c.img)));
console.log(`${charts.length} charts, ${todo.length} to render`);

const browser = await chromium.launch();
const failed = [];
async function render(c) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: 600 }, deviceScaleFactor: SCALE });
  try {
    await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fff">
      <div id="wrap" style="width:${WIDTH}px"><div class="flourish-embed flourish-chart" data-src="visualisation/${c.id}">
      <script src="https://public.flourish.studio/resources/embed.js"></script></div></div>`, { waitUntil: 'load' });
    const iframe = page.locator('#wrap iframe');
    await iframe.waitFor({ timeout: 30000 });
    // wait for the embed script to settle the frame height
    let last = 0;
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(500);
      const h = await iframe.evaluate(el => el.getBoundingClientRect().height);
      if (h > 50 && h === last) break;
      last = h;
    }
    await page.waitForTimeout(1500); // animations and fonts
    const full = path.join(outDir, c.img);
    await page.locator('#wrap').screenshot({ path: full, type: 'png' });
    await sharp(full).resize({ width: THUMB }).png().toFile(path.join(outDir, 'thumb', c.img));
    console.log('ok ', c.id, c.img);
  } catch (e) {
    failed.push(c.id); console.log('FAIL', c.id, e.message.split('\n')[0]);
  } finally { await page.close(); }
}
const queue = todo.slice();
await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (queue.length) await render(queue.shift()); }));
await browser.close();
if (failed.length) console.log('Failed:', failed.join(' '));
