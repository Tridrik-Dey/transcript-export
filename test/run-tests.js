// End-to-end tests for content.js against test/fake-transcript.html.
// Usage:  cd test && npm install && node run-tests.js
// Uses the locally installed Microsoft Edge (or Chrome) via playwright-core.
const fs = require('fs');
const http = require('http');
const path = require('path');
const os = require('os');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const CONTENT_JS = fs.readFileSync(path.join(ROOT, 'content.js'), 'utf8');
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
];
const executablePath = process.env.BROWSER || BROWSERS.find((p) => fs.existsSync(p));

let failures = 0;
function check(cond, label, detail) {
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${label}${!cond && detail ? `\n        ${detail}` : ''}`);
  if (!cond) failures++;
}

// --- tiny static server; every page gets a Trusted Types CSP like SharePoint may have
function serve() {
  const pages = {
    '/empty.html': '<!DOCTYPE html><title>No transcript here</title><p>Nothing to see.</p>',
    '/iframe.html': '<!DOCTYPE html><title>Iframe viewer</title><iframe src="/fake-transcript.html" style="width:1000px;height:640px"></iframe>',
  };
  const server = http.createServer((req, res) => {
    const url = req.url.split('?')[0];
    const body = pages[url] || (url === '/fake-transcript.html' && fs.readFileSync(path.join(__dirname, 'fake-transcript.html')));
    if (!body) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "require-trusted-types-for 'script'",
    });
    res.end(body);
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

// Expected output built independently from the fake page's data.
function expectedText(rows) {
  const clean = (s) => s.replace(/\s+/g, ' ').trim();
  const blocks = [];
  let cur = null;
  for (const r of rows) {
    if (r.kind === 'event') { blocks.push([`--- ${r.name} ${r.action} ---`]); cur = null; continue; }
    if (r.header || !cur) { cur = r.header ? [`${r.speaker}  ${r.timestamp}`] : []; blocks.push(cur); }
    cur.push(clean(r.text));
  }
  return blocks.map((b) => b.join('\n')).join('\n\n') + '\n';
}

const panel = (page) => page.locator('[data-transcript-export]');
const msg = (page) => panel(page).locator('.msg');
const inject = (page) => page.evaluate(CONTENT_JS);

async function waitForFinal(page, timeout = 180000) {
  await page.waitForFunction(() => {
    const host = document.querySelector('[data-transcript-export]');
    const m = host && host.shadowRoot.querySelector('.msg');
    return m && !/^(Collecting|Re-checking)/.test(m.textContent);
  }, null, { timeout, polling: 250 });
  return msg(page).textContent();
}

async function main() {
  if (!executablePath) throw new Error('No Edge/Chrome found; set BROWSER=path');
  console.log(`Browser: ${executablePath}`);
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath, headless: true });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1280, height: 720 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });

  // ---------------------------------------------------------------------
  console.log('\n[1] Sanity: naive fixed-step scrolling skips rows on the fake page');
  {
    const page = await context.newPage();
    await page.goto(`${base}/fake-transcript.html`);
    const seen = await page.evaluate(async () => {
      const c = document.getElementById('scrollToTargetTargetedFocusZone');
      const got = new Set();
      for (let i = 0; i < 400; i++) {
        c.querySelectorAll('.ms-List-cell[data-list-index]').forEach((e) => got.add(+e.dataset.listIndex));
        const before = c.scrollTop;
        c.scrollTop += c.clientHeight * 0.9;
        await new Promise((r) => setTimeout(r, 300));
        if (c.scrollTop === before) break;
      }
      c.querySelectorAll('.ms-List-cell[data-list-index]').forEach((e) => got.add(+e.dataset.listIndex));
      return got.size;
    });
    check(seen < 180, `naive scrolling only sees ${seen}/180 rows (fake page is harsh enough)`);
    await page.close();
  }

  // ---------------------------------------------------------------------
  console.log('\n[2] Full collection on fake page (Trusted Types CSP enforced)');
  {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${base}/fake-transcript.html`);
    await page.evaluate(() => { document.getElementById('scrollToTargetTargetedFocusZone').scrollTop = 300; });
    await page.waitForTimeout(400);

    const t0 = Date.now();
    await inject(page);
    const sawProgress = await msg(page).textContent();
    check(/^Collecting \d+ of 180…$/.test(sawProgress), `progress text shown ("${sawProgress}")`);
    const final = await waitForFinal(page);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const rows = await page.evaluate(() => window.__fakeTranscriptData);
    const expected = expectedText(rows);
    check(final === `✓ All 180 lines · ${expected.length.toLocaleString('en-US')} characters`, `success message: "${final}" (took ${secs}s)`);

    // Copy → clipboard
    await panel(page).getByRole('button', { name: 'Copy text' }).click();
    await page.waitForTimeout(300);
    const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'); // Windows clipboard uses CRLF
    check(clip === expected, 'clipboard text equals expected transcript exactly',
      firstDiff(clip, expected));
    check(await panel(page).locator('.note').textContent() === 'Copied to clipboard ✓', 'copy confirmation shown');

    // Structural checks on the output
    const lines = clip.split('\n');
    const headers = lines.filter((l) => /^(Speaker [ABC]|Dr\. Émilie Rossi)  \d+:\d{2}(:\d{2})?$/.test(l)).length;
    check(headers === rows.filter((r) => r.header).length, `headers only on speaker change (${headers})`);
    check(clip.startsWith('--- Speaker A started transcription ---\n\nSpeaker '), 'start event row first');
    check(clip.endsWith('\n\n--- Speaker A stopped transcription ---\n'), 'stop event row last');
    check(clip.includes('\nSpeaker ') && /  0:03\n/.test(clip), 'first header carries timestamp 0:03');
    check(/  1:\d{2}:\d{2}\n/.test(clip), 'h:mm:ss timestamps preserved');
    check(!/ {2,}\S/.test(clip.replace(/^.*  \d+:\d{2}(:\d{2})?$/gm, '')), 'whitespace collapsed in text');
    const textLines = rows.filter((r) => r.kind === 'line').length;
    const bodyLines = lines.filter((l) => l && !l.startsWith('---') && !/  \d+:\d{2}(:\d{2})?$/.test(l)).length;
    check(bodyLines === textLines, `every text row appears exactly once (${bodyLines}/${textLines})`);

    // Download
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      panel(page).getByRole('button', { name: 'Download .txt' }).click(),
    ]);
    const dlPath = path.join(os.tmpdir(), `te-${Date.now()}.txt`);
    await dl.saveAs(dlPath);
    check(dl.suggestedFilename() === 'Weekly sync_ Q3 planning.mp4 - transcript.txt', `download filename "${dl.suggestedFilename()}"`);
    check(fs.readFileSync(dlPath, 'utf8') === expected, 'downloaded file equals expected transcript');
    fs.unlinkSync(dlPath);

    const top = await page.evaluate(() => document.getElementById('scrollToTargetTargetedFocusZone').scrollTop);
    check(Math.abs(top - 300) <= 1, `original scrollTop restored (${top})`);
    check(await page.evaluate(() => window.transcript instanceof HTMLElement), 'decoy window.transcript untouched');
    check(errors.length === 0, 'no page errors / Trusted Types violations', errors.join(' | '));

    // Re-inject while a panel is open → replaces it
    await inject(page);
    await page.waitForTimeout(200);
    check(await panel(page).count() === 1, 'second injection replaces the panel (1 panel on page)');
    await panel(page).locator('.close').click();
    check(await panel(page).count() === 0, 'close (×) removes the panel');
    await page.waitForTimeout(1200);
    const top2 = await page.evaluate(() => document.getElementById('scrollToTargetTargetedFocusZone').scrollTop);
    check(Math.abs(top2 - 300) <= 1, `closing mid-run still restores scrollTop (${top2})`);
    await page.close();
  }

  // ---------------------------------------------------------------------
  console.log('\n[3] Transcript inside a same-origin iframe');
  {
    const page = await context.newPage();
    await page.goto(`${base}/iframe.html`);
    await page.frames()[1].waitForSelector('.ms-List-cell');
    await inject(page);
    const final = await waitForFinal(page);
    check(/^✓ All 180 lines · /.test(final), `found container in iframe: "${final}"`);
    await page.close();
  }

  // ---------------------------------------------------------------------
  console.log('\n[4] Container missing');
  {
    const page = await context.newPage();
    await page.goto(`${base}/empty.html`);
    await inject(page);
    const text = await msg(page).textContent();
    check(text === 'Transcript not found. Open the recording\'s Transcript panel, then click Try again.', `message: "${text}"`);
    check(await panel(page).getByRole('button', { name: 'Try again' }).count() === 1, 'Try again button present');
    await page.close();
  }

  // ---------------------------------------------------------------------
  console.log('\n[5] Cancel → partial result, then Try again');
  {
    const page = await context.newPage();
    await page.goto(`${base}/fake-transcript.html`);
    await inject(page);
    await page.waitForFunction(() => {
      const m = document.querySelector('[data-transcript-export]').shadowRoot.querySelector('.msg');
      const n = /^Collecting (\d+)/.exec(m.textContent);
      return n && +n[1] >= 30;
    }, null, { timeout: 60000, polling: 100 });
    await panel(page).getByRole('button', { name: 'Cancel' }).click();
    const final = await waitForFinal(page, 10000);
    check(/^Cancelled\. Collected \d+ of 180 lines\. First missing: line \d+\./.test(final), `message: "${final.replace(/\n/g, ' / ')}"`);
    for (const name of ['Copy text', 'Download .txt', 'Try again']) {
      check(await panel(page).getByRole('button', { name }).count() === 1, `"${name}" offered`);
    }
    await panel(page).getByRole('button', { name: 'Copy text' }).click();
    await page.waitForTimeout(300);
    const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'); // Windows clipboard uses CRLF
    check(clip.startsWith('--- Speaker A started transcription ---') && /\[… \d+ lines missing …\]\n$/.test(clip),
      'partial copy contains collected rows and a missing-lines marker');

    await panel(page).getByRole('button', { name: 'Try again' }).click();
    const again = await waitForFinal(page);
    check(/^✓ All 180 lines · /.test(again), `Try again completes: "${again}"`);
    await page.close();
  }

  // ---------------------------------------------------------------------
  // Rows whose text arrives late / never (like Teams fetching text in batches)
  const scenarios = [
    { id: '5a', q: 'pin=150', title: 'row 151 stays rendered far away (active entry) → no skipping', ok: true },
    { id: '5a2', q: 'pin=150&late=57&lateMs=8000', title: 'pinned row + line 58 arriving late', ok: true },
    { id: '5b', q: 'late=57&lateMs=8000', title: 'line 58 text arrives 8 s late → waits in place', ok: true },
    { id: '5c', q: 'late=57&lateMs=30000', title: 'line 58 arrives after 30 s (> wait budget) → skipped, then recovered in second pass', ok: true, warns: 1 },
    { id: '5d', q: 'hole=57', title: 'line 58 never fills in → skipped, rest collected', ok: false, warns: 2 },
    { id: '5e', q: 'gap=57', title: 'line 58 never rendered at all → skipped quickly, rest collected', ok: false, warns: 2 },
  ];
  for (const sc of scenarios) {
    console.log(`\n[${sc.id}] ${sc.title}`);
    const page = await context.newPage();
    const warns = [];
    page.on('console', (m) => { if (m.type() === 'warning' && m.text().startsWith('[Transcript export]')) warns.push(m.text()); });
    await page.goto(`${base}/fake-transcript.html?${sc.q}`);
    const t0 = Date.now();
    await inject(page);
    let sawRecheck = false;
    const poll = setInterval(async () => {
      try { if (/^Re-checking/.test(await msg(page).textContent())) sawRecheck = true; } catch (_) {}
    }, 200);
    const final = await waitForFinal(page);
    clearInterval(poll);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (sc.ok) {
      check(/^✓ All 180 lines · /.test(final), `complete: "${final}" (${secs}s)`);
      await panel(page).getByRole('button', { name: 'Copy text' }).click();
      await page.waitForTimeout(300);
      const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
      const rows = await page.evaluate(() => window.__fakeTranscriptData);
      check(clip === expectedText(rows), 'text equals expected transcript (late line has its real text)');
    } else {
      check(/^⚠ Collected 179 of 180 lines\. Line 58 could not be loaded\./.test(final), `message: "${final.replace(/\n/g, ' / ')}" (${secs}s)`);
      for (const name of ['Copy text', 'Download .txt', 'Try again']) {
        check(await panel(page).getByRole('button', { name }).count() === 1, `"${name}" offered`);
      }
      await panel(page).getByRole('button', { name: 'Copy text' }).click();
      await page.waitForTimeout(300);
      const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
      check(clip.includes('[… 1 line missing …]') && clip.endsWith('--- Speaker A stopped transcription ---\n'), 'gap marked, lines after it still collected');
    }
    if (sc.warns) {
      check(warns.length === sc.warns && warns.every((w) => w.includes('line 58')), `console diagnostics logged (${warns.length}): ${warns.map((w) => w.split(':')[1]).join(' |')}`);
      check(sawRecheck, 'second pass shown as "Re-checking … missing line…"');
    } else {
      check(warns.length === 0, 'no lines skipped');
    }
    await page.close();
  }

  await browser.close();
  server.close();

  // ---------------------------------------------------------------------
  console.log('\n[6] Extension loads unpacked (service worker starts)');
  await testExtensionLoads();

  console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll checks passed');
  process.exit(failures ? 1 : 0);
}

async function testExtensionLoads() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'te-profile-'));
  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(userDataDir, {
      executablePath,
      headless: false,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [
        `--disable-extensions-except=${ROOT}`,
        `--load-extension=${ROOT}`,
        '--disable-features=DisableLoadExtensionCommandLineSwitch',
      ],
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 10000 }).catch(() => null);
    if (!sw) {
      console.log('  SKIP  browser refused --load-extension; load it manually via edge://extensions');
      return;
    }
    check(/\/background\.js$/.test(sw.url()), `service worker running: ${sw.url()}`);
    const info = await sw.evaluate(() => ({
      name: chrome.runtime.getManifest().name,
      perms: chrome.runtime.getManifest().permissions,
    }));
    check(info.name === 'Transcript export' && info.perms.join() === 'activeTab,scripting', `manifest: ${JSON.stringify(info)}`);
    const cmds = await sw.evaluate(() => chrome.commands.getAll());
    const act = cmds.find((c) => c.name === '_execute_action');
    check(!!act, '_execute_action command declared');
    // (Alt+Shift+T is reserved by Edge for "focus toolbar", hence Alt+Shift+Y.)
    check(act && act.shortcut.replace(/\s/g, '') === 'Alt+Shift+Y', `shortcut assigned: ${act && act.shortcut}`);
  } finally {
    if (ctx) await ctx.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
}

function firstDiff(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `first difference at char ${i}: got ${JSON.stringify(a.slice(i, i + 60))} expected ${JSON.stringify(b.slice(i, i + 60))}`;
}

main().catch((e) => { console.error(e); process.exit(1); });
