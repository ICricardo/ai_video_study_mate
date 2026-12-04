const APP = 'http://localhost:5178';

/** 点工具栏图标：已有 AiMate 标签页就切过去，没有就开一个 */
chrome.action.onClicked.addListener(async () => {
  const tabs = await chrome.tabs.query({});
  const found = tabs.find((t) => t.url && t.url.startsWith(APP));
  if (found) {
    await chrome.tabs.update(found.id, { active: true });
    await chrome.windows.update(found.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: APP + '/' });
  }
});
