# Publishing "Transcript export" on Microsoft Edge Add-ons

Everything you need to fill in the Partner Center form, in the order the form asks for it. Copy the text from the grey boxes.

**Upload these files:**

| What | File |
|------|------|
| Extension package | `transcript-export-extension.zip` (project root) |
| Extension logo (300×300) | `store/images/logo-300.png` |
| Small promotional tile (440×280) | `store/images/promo-small-440x280.png` |
| Large promotional tile (1400×560, optional) | `store/images/promo-large-1400x560.png` |
| Screenshots (1280×800) | `store/images/screenshot-1-collecting.png`, `screenshot-2-done.png`, `screenshot-3-copied.png`, `screenshot-4-result.png` |

---

## Step 1: Register as an Edge developer (free, once)

1. Go to <https://partner.microsoft.com/dashboard/microsoftedge/overview> and sign in.
   - Use a **personal** Microsoft account (outlook.com / hotmail.com / live.com) if you publish as yourself.
   - Use your work account only if your company agrees to publish it under the company's name.
2. Fill in the registration form:
   - **Account type: Individual** (for yourself) or Company (needs company verification).
   - Your **publisher display name** is shown publicly on the store page. It can be your name or a name you choose.
   - Contact details are used by Microsoft and aren't shown publicly.
3. Accept the agreement. There is no fee.

## Step 2: Create the submission

In the dashboard: **Microsoft Edge → Overview → Create new extension**, then upload `transcript-export-extension.zip`. The form fills in the name, version and icon from the package.

## Step 3: Availability

- **Visibility:** Public
- **Markets:** all markets (default)

## Step 4: Properties

- **Category:** Productivity
- **Privacy policy requirements:** answer **Yes**, it accesses personal information, because it reads names and spoken text shown in the transcript, even though it never collects or sends them.
- **Privacy policy URL:** `https://tridrik-dey.github.io/transcript-export/privacy-policy.html`
- **Website URL:** `https://github.com/Tridrik-Dey/transcript-export` (optional)
- **Support contact details:** an email address you're happy to show publicly (a personal one or a new one just for this), or a website URL.
- **Mature content:** No

## Step 4b: Privacy

**Single purpose**
```
Copies or downloads the full transcript of a Microsoft Teams / Stream meeting recording. It scrolls the recording's transcript panel, collects every line and offers Copy text / Download .txt.
```

**Permission justification: activeTab**
```
Gives access to the current tab only when the user clicks the toolbar button or presses the shortcut, so the extension can read the transcript shown on that recording page. No access to any site otherwise.
```

**Permission justification: scripting**
```
Used to inject the extension's own content script (content.js, included in the package) into the active tab after the user clicks, to read and scroll the transcript panel and show the result panel.
```

- **Remote code:** No. All code is in the package.
- **Data usage:** don't tick any data type. Nothing is collected or transmitted; the transcript only goes to the user's clipboard or a downloaded file. Tick the certifications (not sold, not used for unrelated purposes, not used for creditworthiness).

## Step 5: Store listing (language: English)

**Extension name** (comes from the package): `Transcript export`

**Short description**
```
Copy or download the full transcript of a Microsoft Teams / Stream meeting recording, not just the lines on screen.
```

**Description**
```
Transcript export copies the complete transcript of a Microsoft Teams meeting recording in one click.

The transcript panel of a recording only keeps a few lines on the page at a time and swaps the rest in as you scroll. That's why Ctrl+A or copy-paste only gets what's on screen. Transcript export scrolls the panel for you, collects every line as it appears, and gives you the whole transcript in the right order.

HOW TO USE
1. Open a meeting recording (the Stream viewer on SharePoint / OneDrive) and open its Transcript panel.
2. Click the Transcript export button, or press Alt+Shift+Y.
3. Wait while it collects the lines. A progress bar shows "Collecting X of N". Long meetings take about a minute.
4. Click "Copy text" to put the transcript on your clipboard, or "Download .txt" to save it as a file.

WHAT YOU GET
- Every line, in order, without duplicates
- Speaker name and timestamp at each change of speaker, with that speaker's lines below
- "Started / stopped transcription" markers
- A plain text file named after the recording

RELIABLE ON LONG MEETINGS
Teams sometimes loads transcript text in batches. Transcript export waits for lines that are still loading, goes back to retry any that were late, and tells you exactly which lines are missing if something can't be loaded. You can always copy what was collected, or try again.

PRIVATE BY DESIGN
- Runs only when you click it, and only in the current tab (activeTab permission). No access to any website otherwise.
- No data collection, no tracking, no network requests. The transcript goes only to your clipboard or to a file you download.
- No account, no setup.

Works with Microsoft Teams / Stream meeting recordings that have a transcript, in any language.

Transcript export is an independent extension and is not made or endorsed by Microsoft.
```

**Search terms** (one per box; max 7)
```
teams transcript
meeting transcript
transcript export
copy transcript
stream transcript
download transcript
meeting notes
```

**Images:** upload the logo, tiles and screenshots listed at the top.

## Step 6: Notes for certification

On the Submit page, choose **"Yes, I need to provide credentials, accounts, or other info"** and paste:
```
No account is needed to test. The extension works on any page with the Teams/Stream transcript markup, so a public demo page is provided:

QUICK TEST (no login):
1. Open https://tridrik-dey.github.io/transcript-export/store/demo-recording.html (a fake recording page with a 240-line virtualized transcript, fictional content).
2. Click the Transcript export toolbar button (or press Alt+Shift+Y).
3. A panel at the bottom right shows "Collecting X of 240…" and then "All 240 lines · N characters" (about 20-30 seconds).
4. Click "Copy text" (copies the full transcript) or "Download .txt" (saves "Product roadmap review.mp4 - transcript.txt").

REAL USE: open any Microsoft Teams meeting recording that has a transcript (Stream viewer, https://<tenant>-my.sharepoint.com/.../stream.aspx), open its Transcript panel and click the button. Same flow.

On a page without a transcript the panel shows "Transcript not found. Open the recording's Transcript panel, then click Try again."

Permissions: only activeTab and scripting. The bundled content.js is injected only after a user click / keyboard shortcut via chrome.scripting.executeScript. No host permissions, no remote code, no network requests, no data storage.

Source code: https://github.com/Tridrik-Dey/transcript-export
```

## Step 7: Submit

Click **Publish**. Microsoft reviews it, which usually takes a few working days and can take up to about 7. You'll get an email when it's live, with the public store link to share.

---

## Privacy policy link

The privacy policy is hosted on GitHub Pages:
<https://tridrik-dey.github.io/transcript-export/privacy-policy.html>

Open it in an InPrivate window to check that it loads before pasting it into the form. The source is `privacy-policy.html` in the repository root, and `store/privacy-policy.html` is the same file.

**Website URL** (optional field): <https://github.com/Tridrik-Dey/transcript-export>

## Publishing an update later

1. Change the code, raise `"version"` in `manifest.json` (e.g. `1.2.0` → `1.2.1`), and rebuild the zip.
2. Partner Center → your extension → **Package → Replace**, upload the new zip, then **Publish**.
3. Existing users get the update automatically after review.

## Before you submit: quick checklist

- [ ] Registered in Partner Center (personal or company account, decided)
- [ ] Privacy policy link checked in an InPrivate window
- [ ] Support email chosen (shown publicly)
- [ ] Zip uploaded, version 1.2.0
- [ ] Logo, tiles and screenshots uploaded
- [ ] Description, search terms and certification notes pasted
