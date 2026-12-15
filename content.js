// Transcript export: content script.
// Injected on demand (toolbar click / Alt+Shift+Y). Scrolls the virtualized
// Teams/Stream transcript list, collects every row by its data-list-index,
// and offers the full text via a floating panel (Copy / Download).
//
// The script can be injected many times into the same page, so all state
// lives under one namespaced global and a new injection tears down the old
// panel first. Never rely on generic globals: the page has id="transcript",
// so `window.transcript` is a DOM element.
(() => {
  'use strict';

  const NS = '__transcriptExportExtension__';

  // A previous injection is still around: stop it and remove its panel.
  try {
    const prev = window[NS];
    if (prev && typeof prev.destroy === 'function') prev.destroy();
  } catch (_) { /* ignore */ }

  // ---------------------------------------------------------------------
  // Selectors. If Microsoft changes the transcript markup, update these.
  // ---------------------------------------------------------------------
  const SEL = {
    container: '#scrollToTargetTargetedFocusZone',
    row: '.ms-List-cell[data-list-index]',
    speaker: '[data-transcript-copy-field="speaker"]',
    timestamp: '[data-transcript-copy-field="timestamp"]',
    text: '[data-transcript-copy-field="text"]',
    eventText: '[id^="sub-entry-"]',
    setSize: '[aria-setsize]',
  };

  // Scrolling parameters (see collect()).
  const CFG = {
    initialWaitMs: 1000,
    waitMs: 400,
    stuckWaitMs: 700,
    loadingWaitMs: 1000,  // wait between checks while a visible row is still empty
    loadingTries: 20,     // ≈20 s of waiting for one row's text before skipping it
    giveUpAfter: 30,      // iterations without progress (row not reachable) before skipping it
    gapSkipAfter: 4,      // skip sooner if rows on both sides render but this one never does
    maxSkips: 25,         // skipped rows before giving up on the rest
    retryLoadingTries: 10,// second pass: per-row budgets for re-trying skipped rows
    retryGiveUpAfter: 20,
    retryMaxRows: 15,
    jumpRows: 40,         // second pass: jump proportionally if the target is this far away
    downFactor: 0.45,     // × clientHeight when the next row is below
    upFactor: 0.3,        // × clientHeight when we overshot
    nudgePx: 40,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  // ---------------------------------------------------------------------
  // DOM lookup
  // ---------------------------------------------------------------------

  // The container may live in the top document or in a same-origin iframe.
  function findContainer() {
    const docs = [document];
    for (let i = 0; i < docs.length; i++) {
      const doc = docs[i];
      const found = doc.querySelector(SEL.container);
      if (found) return found;
      for (const frame of doc.querySelectorAll('iframe, frame')) {
        try {
          const d = frame.contentDocument; // throws / null if cross-origin
          if (d && !docs.includes(d)) docs.push(d);
        } catch (_) { /* cross-origin: skip */ }
      }
    }
    return null;
  }

  function readTotal(container) {
    const el = container.querySelector(SEL.setSize) ||
      container.ownerDocument.querySelector(SEL.setSize);
    const n = el ? parseInt(el.getAttribute('aria-setsize'), 10) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function renderedRows(container) {
    const out = [];
    for (const el of container.querySelectorAll(SEL.row)) {
      const idx = parseInt(el.getAttribute('data-list-index'), 10);
      if (Number.isFinite(idx)) out.push({ idx, el });
    }
    return out;
  }

  function fieldText(root, sel) {
    const el = root.querySelector(sel);
    if (!el) return null;
    return clean(el.innerText || el.textContent);
  }

  // Returns {kind:'line', speaker, timestamp, text} | {kind:'event', text} | null.
  // null means "not filled in yet, try again later" (Teams may still be
  // fetching the text). With `lenient` (we've waited a long time for this row)
  // accept a row of unknown structure using whatever text it has, but never
  // record an empty text field: that is a placeholder, not a real line.
  function parseRow(cell, lenient) {
    const speaker = fieldText(cell, SEL.speaker) || '';
    const timestamp = fieldText(cell, SEL.timestamp) || '';
    const text = fieldText(cell, SEL.text);

    if (text !== null) {
      return text ? { kind: 'line', speaker, timestamp, text } : null;
    }
    // Event rows ("X started transcription") have no text field.
    const ev = fieldText(cell, SEL.eventText);
    if (ev) return { kind: 'event', text: ev };

    if (lenient) {
      const any = clean(cell.innerText || cell.textContent);
      if (any) return { kind: 'line', speaker: '', timestamp: '', text: any };
    }
    return null;
  }

  // ---------------------------------------------------------------------
  // Collection loop
  // ---------------------------------------------------------------------

  // Scrolls so `rowEl` sits at the top of the container. Equivalent to
  // scrollIntoView({block:'start'}) but never scrolls the outer page.
  function alignTop(container, rowEl) {
    const delta = rowEl.getBoundingClientRect().top -
      container.getBoundingClientRect().top;
    container.scrollTop += delta;
  }

  async function collect(container, run, onProgress) {
    const rows = new Map();    // data-list-index -> parsed row (dedupes)
    const skipped = new Set(); // rows given up on in the first pass
    const originalTop = container.scrollTop;
    let total = readTotal(container);

    // Read every rendered row and describe where `target` stands.
    // lo/hi describe only the block of consecutive rows around the visible
    // area: the list can keep an unrelated row rendered far away (e.g. the
    // entry at the current playback position), which must not count as
    // "the window already reaches past the target".
    function harvest(target, lenient) {
      total = readTotal(container) || total;
      const rendered = renderedRows(container);
      const view = { count: 0, lo: Infinity, hi: -Infinity, targetEl: null, prevEl: null,
        has: new Set(), blocks: '' };
      for (const { idx, el } of rendered) {
        view.has.add(idx);
        if (idx === target) view.targetEl = el;
        if (idx === target - 1) view.prevEl = el;
        if (!rows.has(idx)) {
          const parsed = parseRow(el, lenient && idx === target);
          if (parsed) rows.set(idx, parsed);
        }
      }
      const block = mainBlock(rendered);
      view.blocks = block.all;
      if (block.rows.length) {
        view.count = block.rows.length;
        view.lo = block.rows[0].idx;
        view.hi = block.rows[block.rows.length - 1].idx;
      }
      return view;
    }

    // Splits rendered rows into runs of consecutive indexes and returns the
    // run that overlaps (or is closest to) the container's visible area.
    function mainBlock(rendered) {
      const sorted = rendered.slice().sort((a, b) => a.idx - b.idx);
      const runs = [];
      for (const r of sorted) {
        const run = runs[runs.length - 1];
        if (run && r.idx <= run[run.length - 1].idx + 1) run.push(r); else runs.push([r]);
      }
      const all = runs.map((r) => `${r[0].idx + 1}–${r[r.length - 1].idx + 1}`).join(', ');
      if (runs.length <= 1) return { rows: runs[0] || [], all };
      const box = container.getBoundingClientRect();
      let best = runs[0], bestDist = Infinity;
      for (const run of runs) {
        const top = run[0].el.getBoundingClientRect().top;
        const bottom = run[run.length - 1].el.getBoundingClientRect().bottom;
        const dist = bottom < box.top ? box.top - bottom : top > box.bottom ? top - box.bottom : 0;
        if (dist < bestDist) { best = run; bestDist = dist; }
      }
      return { rows: best, all };
    }

    // One scroll move towards `target`; returns how long to wait afterwards.
    // Fixed pixel steps alone skip ranges because the spacer heights are only
    // estimates, so anchor on real rows whenever possible.
    function moveToward(target, view, stuck, allowJump) {
      const h = container.clientHeight || 400;
      if (view.targetEl) {
        // The row is rendered but empty: its text is probably still loading.
        // Keep it on screen and wait; the 1px wiggle fires scroll events so the
        // list keeps treating it as visible.
        alignTop(container, view.prevEl || view.targetEl);
        container.scrollTop += stuck % 2 ? 1 : -1;
        return CFG.loadingWaitMs;
      }
      if (view.prevEl && stuck < 2) {
        alignTop(container, view.prevEl);                 // last collected row to top
        return CFG.waitMs;
      }
      if (allowJump && total && view.count &&
          (target < view.lo - CFG.jumpRows || target > view.hi + CFG.jumpRows)) {
        // Far away (second pass): jump to the row's approximate position.
        container.scrollTop = container.scrollHeight * (target / total) - h * 0.2;
      } else if (!view.count || view.hi < target) {
        container.scrollTop += h * CFG.downFactor;        // target is further down
      } else if (view.lo > target) {
        container.scrollTop -= h * CFG.upFactor;          // overshot: go back up
      } else {
        container.scrollTop += CFG.nudgePx;               // in range but not rendered
      }
      return stuck ? CFG.stuckWaitMs : CFG.waitMs;
    }

    // Is `target` hopeless for now? Separate budgets for "rendered but still
    // empty" (loading) and "can't get it rendered at all".
    function shouldSkip(target, view, c, budgets) {
      const isGap = !view.has.has(target) && view.has.has(target - 1) && view.has.has(target + 1);
      c.gap = isGap ? c.gap + 1 : 0;
      if (view.targetEl) c.loading++;
      return c.loading >= budgets.loading || c.stuck >= budgets.stuck + c.loading || c.gap >= CFG.gapSkipAfter;
    }

    try {
      container.scrollTop = 0;
      await sleep(CFG.initialWaitMs);

      // ---- First pass: walk the list top to bottom.
      let next = 0; // first index neither collected nor skipped
      const c = { stuck: 0, loading: 0, gap: 0 };
      while (!run.cancelled) {
        const view = harvest(next, c.loading >= CFG.loadingTries - 1);
        const before = next;
        while (rows.has(next) || skipped.has(next)) next++;
        if (next > before) { c.stuck = 0; c.loading = 0; c.gap = 0; } else c.stuck++;
        onProgress(rows.size, total);

        if (total !== null && next >= total) break;
        // Without a known total: stop once we're at the bottom and nothing new arrives.
        const atBottom = container.scrollTop + container.clientHeight >= container.scrollHeight - 2;
        if (total === null && atBottom && c.stuck >= 5) break;

        if (c.stuck && shouldSkip(next, view, c, { loading: CFG.loadingTries, stuck: CFG.giveUpAfter })) {
          logStuckRow(next, view, 'skipping for now, will retry at the end');
          skipped.add(next);
          if (skipped.size > CFG.maxSkips) break; // something is systematically wrong
          while (rows.has(next) || skipped.has(next)) next++;
          c.stuck = 0; c.loading = 0; c.gap = 0;
          if (total !== null && next >= total) break;
          continue;
        }

        await sleep(moveToward(next, view, c.stuck, false));
      }

      // ---- Second pass: by now Teams has often loaded the rows we skipped.
      const retry = [...skipped].filter((i) => !rows.has(i)).slice(0, CFG.retryMaxRows);
      let failedInARow = 0;
      for (const target of retry) {
        if (run.cancelled || failedInARow >= 3) break;
        if (rows.has(target)) continue; // picked up while retrying a neighbour
        const rc = { stuck: 0, loading: 0, gap: 0 };
        const left = retry.filter((i) => !rows.has(i)).length;
        onProgress(rows.size, total, `Re-checking ${left} missing line${left === 1 ? '' : 's'}…`);
        while (!run.cancelled && !rows.has(target)) {
          const view = harvest(target, rc.loading >= CFG.retryLoadingTries - 1);
          if (rows.has(target)) break;
          rc.stuck++;
          if (shouldSkip(target, view, rc, { loading: CFG.retryLoadingTries, stuck: CFG.retryGiveUpAfter })) {
            logStuckRow(target, view, 'still not loaded after retry');
            break;
          }
          await sleep(moveToward(target, view, rc.stuck, true));
        }
        failedInARow = rows.has(target) ? 0 : failedInARow + 1;
        onProgress(rows.size, total);
      }
    } finally {
      container.scrollTop = originalTop;
    }

    const known = total !== null ? total : (rows.size ? Math.max(...rows.keys()) + 1 : 0);
    const missing = [];
    for (let i = 0; i < known; i++) if (!rows.has(i)) missing.push(i);

    return {
      rows,
      total,
      missing,
      cancelled: !!run.cancelled,
      complete: rows.size > 0 && missing.length === 0 && !(run.cancelled && total === null),
    };
  }

  // Diagnostics for a row that won't load (DevTools console, F12). Helps
  // tell "text never arrived" from "row never rendered" from "markup changed".
  function logStuckRow(index, view, what) {
    const info = {
      line: index + 1,
      renderedLines: view.blocks || 'none',
      rowInDom: !!view.targetEl,
      rowHtml: view.targetEl ? view.targetEl.outerHTML.slice(0, 3000) : null,
    };
    console.warn(`[Transcript export] line ${index + 1}: ${what}`, info);
  }

  // ---------------------------------------------------------------------
  // Output formatting
  // ---------------------------------------------------------------------

  // Blocks separated by a blank line; a header (speaker + timestamp) only
  // where the row had one; same-speaker rows continue the current block.
  function formatTranscript(result) {
    const { rows } = result;
    const last = result.total !== null ? result.total - 1 : Math.max(-1, ...rows.keys());
    const blocks = [];
    let current = null; // lines of the block being built (null = start a new one)
    let gap = 0;

    const flushGap = () => {
      if (!gap) return;
      blocks.push([`[… ${gap} line${gap === 1 ? '' : 's'} missing …]`]);
      current = null;
      gap = 0;
    };

    for (let i = 0; i <= last; i++) {
      const row = rows.get(i);
      if (!row) { gap++; continue; }
      flushGap();

      if (row.kind === 'event') {
        blocks.push([`--- ${row.text} ---`]);
        current = null;
        continue;
      }
      const header = [row.speaker, row.timestamp].filter(Boolean).join('  ');
      if (header || !current) {
        current = header ? [header] : [];
        blocks.push(current);
      }
      current.push(row.text);
    }
    flushGap();

    return blocks.map((b) => b.join('\n')).join('\n\n') + '\n';
  }

  function downloadName() {
    let base = clean(document.title)
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
      .replace(/^[.\s]+|[.\s]+$/g, '')
      .slice(0, 150);
    if (!base) base = 'Meeting';
    return `${base} - transcript.txt`;
  }

  // ---------------------------------------------------------------------
  // Clipboard / download (must run from a click handler: user gesture)
  // ---------------------------------------------------------------------

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through */ }
    return copyWithExecCommand(text);
  }

  function copyWithExecCommand(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:-9999px;width:1px;height:1px;opacity:0;';
    (document.body || document.documentElement).appendChild(ta);
    const prevFocus = document.activeElement;
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove();
    if (prevFocus && prevFocus.focus) try { prevFocus.focus(); } catch (_) { /* ignore */ }
    return ok;
  }

  function downloadText(text, filename) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    (document.body || document.documentElement).appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // ---------------------------------------------------------------------
  // Floating panel (Shadow DOM; built with createElement, no innerHTML,
  // because the page may enforce Trusted Types)
  // ---------------------------------------------------------------------

  const CSS = `
    :host { all: initial; }
    .panel {
      position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
      width: 340px; box-sizing: border-box; padding: 14px 16px 16px;
      background: #fff; color: #1b1b1f; border: 1px solid #d6d9e0;
      border-radius: 10px; box-shadow: 0 8px 28px rgba(0,0,0,.22);
      font: 14px/1.4 "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    .head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .title { flex: 1; font-weight: 600; font-size: 14px; color: #1240e0; }
    .close {
      all: unset; cursor: pointer; width: 24px; height: 24px; line-height: 24px;
      text-align: center; border-radius: 6px; font-size: 18px; color: #555;
    }
    .close:hover { background: #eef0f5; }
    .msg { margin: 0 0 10px; white-space: pre-line; }
    .msg.ok { color: #0f7b3a; font-weight: 600; }
    .msg.warn { color: #9a5b00; }
    .msg.err { color: #b3261e; }
    .bar { height: 6px; background: #e6e9f2; border-radius: 3px; overflow: hidden; margin-bottom: 12px; }
    .fill { height: 100%; width: 0; background: #1240e0; transition: width .2s; }
    .fill.indeterminate { width: 30%; }
    .btns { display: flex; gap: 8px; flex-wrap: wrap; }
    button.b {
      all: unset; cursor: pointer; padding: 6px 12px; border-radius: 6px;
      border: 1px solid #c4c8d2; background: #fff; color: #1b1b1f;
      font: 600 13px/1.4 "Segoe UI", system-ui, sans-serif;
    }
    button.b:hover { background: #f2f4f8; }
    button.b:focus-visible, .close:focus-visible { outline: 2px solid #1240e0; outline-offset: 2px; }
    button.b.primary { background: #1240e0; border-color: #1240e0; color: #fff; }
    button.b.primary:hover { background: #0e33b5; }
    .note { margin-top: 8px; font-size: 12px; color: #555; min-height: 1em; }
  `;

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v);
      }
    }
    for (const c of children) if (c) el.appendChild(c);
    return el;
  }

  function createPanel(handlers) {
    const host = document.createElement('div');
    host.setAttribute('data-transcript-export', '');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });

    // Constructable stylesheets aren't affected by style-src CSP; fall back to <style>.
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
    } catch (_) {
      root.appendChild(h('style', { text: CSS }));
    }

    const body = h('div', { class: 'body' });
    const panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Transcript export' },
      h('div', { class: 'head' },
        h('div', { class: 'title', text: 'Transcript export' }),
        h('button', { class: 'close', title: 'Close', 'aria-label': 'Close', text: '×', onclick: handlers.close })),
      body);
    root.appendChild(panel);
    document.documentElement.appendChild(host);

    const setBody = (...nodes) => body.replaceChildren(...nodes.filter(Boolean));
    const button = (label, onclick, primary) =>
      h('button', { class: primary ? 'b primary' : 'b', text: label, onclick });

    // Copy / Download buttons for a finished text, plus an optional extra button.
    function resultButtons(text, extra) {
      const note = h('div', { class: 'note', 'aria-live': 'polite' });
      const copyBtn = button('Copy text', async () => {
        const ok = await copyText(text);
        note.textContent = ok ? 'Copied to clipboard ✓' : 'Copy failed. Use Download .txt instead.';
        if (ok) copyBtn.textContent = 'Copied ✓';
      }, true);
      const dlBtn = button('Download .txt', () => {
        downloadText(text, downloadName());
        note.textContent = 'Download started.';
      });
      return [h('div', { class: 'btns' }, copyBtn, dlBtn, extra), note];
    }

    return {
      host,
      progress(count, total, label) {
        const pct = total ? Math.min(100, Math.round((count / total) * 100)) : 0;
        const fill = h('div', { class: total ? 'fill' : 'fill indeterminate' });
        if (total) fill.style.width = pct + '%';
        setBody(
          h('p', { class: 'msg', text: label || (total ? `Collecting ${count} of ${total}…` : `Collecting ${count}…`) }),
          h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct) }, fill),
          h('div', { class: 'btns' }, button('Cancel', handlers.cancel)));
      },
      success(text, count) {
        setBody(
          h('p', { class: 'msg ok', text: `✓ All ${count} lines · ${text.length.toLocaleString()} characters` }),
          ...resultButtons(text));
      },
      partial(text, message) {
        setBody(
          h('p', { class: 'msg warn', text: message }),
          ...resultButtons(text, button('Try again', handlers.retry)));
      },
      problem(message) {
        setBody(
          h('p', { class: 'msg err', text: message }),
          h('div', { class: 'btns' }, button('Try again', handlers.retry, true)));
      },
    };
  }

  // ---------------------------------------------------------------------
  // Controller
  // ---------------------------------------------------------------------

  let currentRun = null;
  let destroyed = false;

  const ui = createPanel({
    close: () => destroy(),
    cancel: () => { if (currentRun) currentRun.cancelled = true; },
    retry: () => start(),
  });

  function destroy() {
    destroyed = true;
    if (currentRun) currentRun.cancelled = true;
    ui.host.remove();
    if (window[NS] && window[NS].destroy === destroy) delete window[NS];
  }

  window[NS] = { destroy };

  // "Line 122", "Lines 122 and 340", "Lines 122, 340, 341 and 5 more".
  function describeMissing(missing) {
    const n = missing.map((i) => i + 1);
    if (n.length === 1) return `Line ${n[0]}`;
    const shown = n.slice(0, 5);
    const rest = n.length - shown.length;
    return rest > 0
      ? `Lines ${shown.join(', ')} and ${rest} more`
      : `Lines ${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`;
  }

  async function start() {
    if (currentRun) currentRun.cancelled = true;
    const run = { cancelled: false };
    currentRun = run;

    const container = findContainer();
    if (!container) {
      ui.problem('Transcript not found. Open the recording\'s Transcript panel, then click Try again.');
      return;
    }

    ui.progress(0, readTotal(container));
    let result;
    try {
      result = await collect(container, run, (n, t, label) => {
        if (currentRun === run && !destroyed) ui.progress(n, t, label);
      });
    } catch (e) {
      if (currentRun === run && !destroyed) ui.problem('Something went wrong: ' + (e && e.message ? e.message : e));
      return;
    }
    if (currentRun !== run || destroyed) return; // superseded or closed

    const count = result.rows.size;
    if (!count) {
      ui.problem(result.cancelled ? 'Cancelled before any lines were collected.' :
        'No transcript lines could be read. Make sure the Transcript panel shows text, then click Try again.');
      return;
    }

    const text = formatTranscript(result);
    if (result.complete) {
      ui.success(text, result.total !== null ? result.total : count);
      return;
    }

    const of = result.total !== null ? ` of ${result.total}` : '';
    const first = result.missing.length ? result.missing[0] + 1 : null;
    let msg = result.cancelled ? `Cancelled. Collected ${count}${of} lines.` : `⚠ Collected ${count}${of} lines.`;
    if (first !== null) {
      msg += result.cancelled
        ? ` First missing: line ${first}.`
        : ` ${describeMissing(result.missing)} could not be loaded.`;
    }
    msg += '\nYou can copy or download what was collected, or try again.';
    ui.partial(text, msg);
  }

  start();
})();
