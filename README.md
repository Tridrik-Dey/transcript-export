# Transcript export

A small Edge/Chrome extension (Manifest V3) that copies the **full** transcript of a Microsoft Teams / Stream meeting recording: the viewer at `*.sharepoint.com/.../stream.aspx`.

The transcript panel only keeps about 10–30 lines in the page at a time and swaps the rest out as you scroll, so Ctrl+A or copy‑paste gets only what's on screen. This extension scrolls the panel for you, collects every line as it appears, and gives you the whole transcript in order.

## Install

1. Unzip `transcript-export-extension.zip` into a **permanent** folder (for example `Documents\Extensions\transcript-export`). The browser loads the extension from that folder each time it starts, so don't delete or move it.
2. Open `edge://extensions` (Chrome: `chrome://extensions`).
3. Turn on **Developer mode** (left sidebar in Edge, top right in Chrome).
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin it: click the puzzle‑piece (Extensions) icon in the toolbar, then the pin/eye icon next to **Transcript export**.

Edge may show a "Turn off extensions in developer mode" reminder at startup. Click **Keep** or just close it.

## Use

1. Open the recording, then open its **Transcript** panel so the text is visible.
2. Click the **Transcript export** toolbar button (or press **Alt+Shift+Y**; see [Keyboard shortcut](#keyboard-shortcut)).
3. A panel appears in the bottom‑right corner showing *Collecting X of N…*. Long meetings take about a minute. Leave the tab in front while it runs.
4. When it's done you'll see **✓ All N lines · C characters**. Click:
   - **Copy text** to put the transcript on the clipboard, or
   - **Download .txt** to save `<page title> - transcript.txt`.

Other outcomes:

- **Slow lines**: Teams sometimes fetches transcript text in batches, so a line can show up empty at first. The extension keeps an empty line on screen and waits up to about 20 seconds for its text. If it still hasn't arrived, the extension skips it, carries on, and at the end goes back to retry it (*Re-checking N missing lines…*).
- **Some lines couldn't be loaded**: the panel lists the missing line numbers. You can still copy or download what was collected (gaps are marked `[… N lines missing …]`), or click **Try again**. Details about each line that wouldn't load are logged in the browser console: press F12, open **Console**, and look for `[Transcript export]`.
- **Cancel** stops collecting and offers what was collected so far.
- **Transcript not found**: open the recording's Transcript panel, then click **Try again**.
- A red **!** on the toolbar button means the browser doesn't allow extensions on that page (`edge://`, `chrome://`, the extension stores, the PDF viewer). Hover over the button to see the reason.

Clicking the button again while the panel is open starts over. **×** closes the panel. Either way, the panel's scroll position is put back where it was.

### Output format

```
--- Speaker A started transcription ---

Speaker B  0:03
No.

Speaker A  0:03
Have you had a chance to read the two documents?
Second line from the same speaker.
```

A speaker/timestamp header is printed only where Teams shows one (when the speaker changes), and lines from the same speaker follow it directly.

### Keyboard shortcut

The shortcut is **Alt+Shift+Y**. (Alt+Shift+T can't be used: Edge reserves it to move focus to the toolbar, and its own command wins even if you assign it to the extension.)

To change it, open `edge://extensions/shortcuts` (Chrome: `chrome://extensions/shortcuts`), find **Transcript export → Activate the extension**, click the box and press the keys you want. If you set a shortcut there yourself, it stays in place when the extension is updated.

## Permissions

| Permission  | Why |
|-------------|-----|
| `activeTab` | Gives the extension access to the current tab only when you click its button or press its shortcut. Nothing runs on any page otherwise. |
| `scripting` | Lets it inject `content.js` into that tab at that moment. |

There are no host permissions and no background access to any site. The extension makes no network requests, and the transcript only goes to your clipboard or a file you download.

## Files

| File | Purpose |
|------|---------|
| `manifest.json` | Extension definition (MV3). |
| `background.js` | Service worker. On click/shortcut it injects `content.js`, or shows the red `!` badge if the page doesn't allow it. |
| `content.js` | Finds the transcript, scrolls it, collects the lines, and shows the panel. |
| `icons/` | Toolbar/extension icons. |

## Reloading after edits

After changing any file, open `edge://extensions` and click **Reload** (circular arrow) on the Transcript export card. Then **refresh the Stream tab** before using the extension again.

## When Microsoft changes the page

If the extension suddenly says *Transcript not found* or collects empty lines, the transcript markup has probably changed. All selectors are at the top of `content.js` in the `SEL` object:

| Key | Current selector | What it is |
|-----|------------------|------------|
| `container` | `#scrollToTargetTargetedFocusZone` | The scrollable transcript list (`data-is-scrollable="true"`). |
| `row` | `.ms-List-cell[data-list-index]` | One transcript row; `data-list-index` is its 0‑based position. |
| `speaker` | `[data-transcript-copy-field="speaker"]` | Speaker name (only on speaker change). |
| `timestamp` | `[data-transcript-copy-field="timestamp"]` | Timestamp (only on speaker change). |
| `text` | `[data-transcript-copy-field="text"]` | The spoken text. |
| `eventText` | `[id^="sub-entry-"]` | "X started/stopped transcription" rows. |
| `setSize` | `[aria-setsize]` | Total number of rows. |

To find the new ones: open the Transcript panel, right‑click a line → **Inspect**, and look for the equivalent elements and attributes in DevTools. Update `SEL`, reload the extension, and refresh the tab.

The scrolling tuning (wait times, step sizes, how long to keep trying) is in the `CFG` object just below `SEL`. For example, raise `loadingTries` if lines on your tenant regularly take longer than 20 seconds to load.

## Development / tests

`test/` is for development only and isn't part of the packaged extension:

- `test/fake-transcript.html`: a deliberately harsh fake of the virtualized transcript list (180 rows, wrong height estimates, 14‑row window, delayed re‑render). Simple fixed‑step scrolling misses rows on it.
- `test/run-tests.js`: runs `content.js` against the fake page in the locally installed Edge (via `playwright-core`). It checks completeness, order, headers, event rows, copy, download, cancel, retry, "not found", the iframe case, a Trusted Types CSP, and that the unpacked extension loads.
- `test/make-icons.js`: regenerates `icons/`.

```
cd test
npm install
node run-tests.js
```

## License

[MIT](LICENSE) © 2026 Tridrik Dey. Transcript export is an independent project and is not made or endorsed by Microsoft.
