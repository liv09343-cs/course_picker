/* 后台 service worker：打开结果页、安装时初始化默认设置 */
'use strict';

chrome.runtime.onInstalled.addListener(function () {
  chrome.storage.local.get(['cpa_settings'], function (obj) {
    if (!obj || !obj.cpa_settings) {
      // 默认设置由 CPA.store.defaultSettings 生成，这里只做占位初始化
      chrome.storage.local.set({ cpa_settings: null });
    }
  });
});

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (!msg || !msg.type) return;

  if (msg.type === 'CPA_OPEN_RESULTS') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/page/timetable.html?tab=scraped') });
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'CPA_OPEN_MY') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/page/timetable.html?tab=my') });
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'CPA_GET_SETTINGS') {
    chrome.storage.local.get(['cpa_settings'], function (obj) { sendResponse(obj.cpa_settings || null); });
    return true;
  }
});

chrome.action.onClicked.addListener(function () {
  // 已配置 default_popup，这里作为兜底
  chrome.tabs.create({ url: chrome.runtime.getURL('src/page/timetable.html') });
});
