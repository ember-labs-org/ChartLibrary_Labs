// Render one PNG per chart by screenshotting its Flourish embed, plus a card thumbnail.
// Usage: node render-images.mjs site/data.json site/images [--full]
// Skips charts whose image already exists unless --full is given.
import { chromium } from 'playwright';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const [dataPath, outDir, flag] = process.argv.slice(2);
const FULL = flag === '--full';
const WIDTH = 900, SCALE = 2, THUMB = 900, CONCURRENCY = 4;
const charts = JSON.parse(fs.readFileSync(dataPath, 'utf8')).filter(c => !c.nodl);
fs.mkdirSync(path.join(outDir, 'thumb'), { recursive: true });

const todo = charts.filter(c => FULL || !fs.existsSync(path.join(outDir, c.img)));
console.log(`${charts.length} charts, ${todo.length} to render`);

// Thumbnails are derived from the full images, so (re)make any that are missing or the wrong width
for (const c of charts.filter(c => !todo.includes(c))) {
  const full = path.join(outDir, c.img), th = path.join(outDir, 'thumb', c.img);
  if (!fs.existsSync(full)) continue;
  let ok = false;
  try { ok = (await sharp(th).metadata()).width === THUMB; } catch (e) {}
  if (!ok) { await sharp(full).resize({ width: THUMB }).png().toFile(th); console.log('thumb', c.id); }
}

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
    // Ember's licence does not require the "Made with Flourish" strip: remove it inside the frame and shrink to fit
    const chart = page.frames().find(f => /flo\.uri\.sh|flourish\.studio/.test(f.url()));
    let info = { removed: 0, h: 0, err: chart ? '' : 'no chart frame among ' + page.frames().map(f => f.url()).join(' ') };
    if (chart) {
      info = await chart.evaluate(() => {
        const bodyBottom = document.body.getBoundingClientRect().bottom;
        let removed = 0;
        // any element whose own text says "Made with Flourish" (anchors, spans, shadow-free)
        const hits = [...document.querySelectorAll('body *')].filter(e => /made with flourish/i.test(e.textContent || '') && ![...e.children].some(k => /made with flourish/i.test(k.textContent || '')));
        for (const hit of hits) {
          let el = hit;
          while (el.parentElement && el.parentElement !== document.body && (el.parentElement.innerText || '').trim().length < 80) el = el.parentElement;
          el.remove(); removed++;
        }
        // anything named "credit" sitting at the foot of the page
        for (const e of document.querySelectorAll('[class*="credit" i], [id*="credit" i]')) {
          if (bodyBottom - e.getBoundingClientRect().top < 80) { e.remove(); removed++; }
        }
        const h = Math.ceil(Math.max(0, ...[...document.body.children].map(e => e.getBoundingClientRect().bottom)));
        return { removed, h, tail: removed ? '' : document.body.innerHTML.slice(-600) };
      }).catch(e => ({ removed: 0, h: 0, err: String(e) }));
      if (info.h > 50) { await iframe.evaluate((el, h) => { el.style.height = h + 'px'; }, info.h); await page.waitForTimeout(300); }
    }
    if (info.err) console.log('    credit: error', info.err);
    else if (!info.removed) console.log('    credit: not found; page tail:', info.tail.replace(/\s+/g, ' '));
    const full = path.join(outDir, c.img);
    await page.locator('#wrap').screenshot({ path: full, type: 'png' });
    await sharp(full).resize({ width: THUMB }).png().toFile(path.join(outDir, 'thumb', c.img));
    console.log('ok ', c.id, c.img, info.removed ? '(credit removed)' : '');
  } catch (e) {
    failed.push(c.id); console.log('FAIL', c.id, e.message.split('\n')[0]);
  } finally { await page.close(); }
}
const queue = todo.slice();
await Promise.all(Array.from({ length: CONCURRENCY }, async () => { while (queue.length) await render(queue.shift()); }));
await browser.close();
if (failed.length) console.log('Failed:', failed.join(' '));
