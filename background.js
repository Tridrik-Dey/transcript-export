// Transcript export: service worker.
// Toolbar click and Alt+Shift+Y (commands._execute_action) both fire
// action.onClicked; activeTab then lets us inject content.js into that tab.

const DEFAULT_TITLE = 'Export transcript (Alt+Shift+Y)';

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || tab.id === undefined) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '' });
    await chrome.action.setTitle({ tabId: tab.id, title: DEFAULT_TITLE });
  } catch (err) {
    // edge://, chrome://, the extension stores, PDF viewer, etc.
    const message = (err && err.message) || String(err);
    try {
      await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: '#d13438' });
      await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
      await chrome.action.setTitle({
        tabId: tab.id,
        title: `Transcript export can't run on this page:\n${message}`,
      });
    } catch (_) { /* tab may be gone */ }
  }
});
