// Builds the Microsoft Edge Add-ons listing images into store/images/.
// Usage: node store/make-store-assets.js   (needs `npm install` in test/ first)
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require(path.join(__dirname, '..', 'test', 'node_modules', 'playwright-core'));
const { encodePNG, render } = require(path.join(__dirname, '..', 'test', 'make-icons.js'));

const OUT = path.join(__dirname, 'images');
const CONTENT_JS = fs.readFileSync(path.join(__dirname, '..', 'content.js'), 'utf8');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const ICON_DATA = 'data:image/png;base64,' + encodePNG(256, render(256)).toString('base64');

const tile = (w, h, big) => `<!DOCTYPE html><html><head><style>
  body { margin: 0; width: ${w}px; height: ${h}px; overflow: hidden; font-family: "Segoe UI", system-ui, sans-serif;
         background: linear-gradient(135deg, #1240e0 0%, #0b2a9e 100%); color: #fff; display: flex; align-items: center; gap: ${big ? 56 : 22}px; padding: 0 ${big ? 110 : 30}px; box-sizing: border-box; }
  img { width: ${big ? 230 : 104}px; height: ${big ? 230 : 104}px; filter: drop-shadow(0 6px 18px rgba(0,0,0,.3)); border-radius: 22%; outline: 3px solid rgba(255,255,255,.35); }
  h1 { margin: 0 0 ${big ? 14 : 8}px; font-size: ${big ? 76 : 32}px; font-weight: 700; letter-spacing: -.5px; }
  p { margin: 0; font-size: ${big ? 32 : 16}px; line-height: 1.3; opacity: .92; max-width: ${big ? 800 : 250}px; }
</style></head><body><img src="${ICON_DATA}"><div><h1>Transcript export</h1>
<p>Copy or download the full transcript of a meeting recording in one click.</p></div></body></html>`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'logo-300.png'), encodePNG(300, render(300)));

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(fs.readFileSync(path.join(__dirname, 'demo-recording.html')));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;

  const browser = await chromium.launch({ executablePath: EDGE });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: url.slice(0, -1) });
  const page = await ctx.newPage();
  const msgText = () => page.evaluate(() => document.querySelector('[data-transcript-export]').shadowRoot.querySelector('.msg').textContent);

  // 1. Collecting in progress
  await page.goto(url);
  await page.waitForTimeout(500);
  await page.evaluate(CONTENT_JS);
  await page.waitForFunction(() => {
    const m = /Collecting (\d+)/.exec(document.querySelector('[data-transcript-export]').shadowRoot.querySelector('.msg').textContent);
    return m && +m[1] >= 110;
  }, null, { timeout: 120000, polling: 50 });
  await page.screenshot({ path: path.join(OUT, 'screenshot-1-collecting.png') });

  // 2. Done
  await page.waitForFunction(() => /^✓/.test(document.querySelector('[data-transcript-export]').shadowRoot.querySelector('.msg').textContent), null, { timeout: 120000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'screenshot-2-done.png') });
  console.log('panel:', await msgText());

  // 3. Copied
  await page.locator('[data-transcript-export]').getByRole('button', { name: 'Copy text' }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, 'screenshot-3-copied.png') });
  const text = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');

  // 4. The result as a text file
  const doc = await ctx.newPage();
  await doc.setContent(`<!DOCTYPE html><html><head><style>
    body { margin: 0; height: 800px; background: #e9ebf0; font-family: "Segoe UI", sans-serif; display: flex; align-items: center; justify-content: center; }
    .win { width: 1040px; height: 700px; background: #fff; border-radius: 10px; box-shadow: 0 12px 40px rgba(0,0,0,.18); overflow: hidden; display: flex; flex-direction: column; }
    .bar { height: 44px; background: #f6f7fa; border-bottom: 1px solid #e3e5ec; display: flex; align-items: center; padding: 0 18px; font-size: 14px; color: #33333b; gap: 10px; }
    .bar b { width: 16px; height: 20px; background: #1240e0; border-radius: 3px; }
    pre { margin: 0; padding: 22px 28px; font: 15px/1.55 Consolas, "Cascadia Mono", monospace; color: #1b1b1f; white-space: pre-wrap; overflow: hidden; flex: 1; }
  </style></head><body><div class="win"><div class="bar"><b></b>Product roadmap review.mp4 - transcript.txt</div><pre id="t"></pre></div></body></html>`);
  await doc.evaluate((t) => { document.getElementById('t').textContent = t; }, text);
  await doc.screenshot({ path: path.join(OUT, 'screenshot-4-result.png') });

  // Promotional tiles
  for (const [name, w, h, big] of [['promo-small-440x280.png', 440, 280, false], ['promo-large-1400x560.png', 1400, 560, true]]) {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    await p.setContent(tile(w, h, big));
    await p.screenshot({ path: path.join(OUT, name) });
    await p.close();
  }

  await browser.close();
  server.close();
  for (const f of fs.readdirSync(OUT)) console.log('store/images/' + f);
}

main().catch((e) => { console.error(e); process.exit(1); });
