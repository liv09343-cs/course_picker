/* 按需注入到选课页面的主控脚本
 * 由 popup 通过 chrome.scripting.executeScript 注入，注册消息监听
 * 依赖：util / time-parser / schedule / store / detector / panel
 */
(function () {
  'use strict';
  if (window.__CPA_INJECTED__) return;
  window.__CPA_INJECTED__ = true;

  var CPA = window.CPA;
  var D = CPA.detect;
  var U = CPA.ui;
  var S = CPA.schedule;
  var Store = CPA.store;

  var currentSpec = null;
  var currentRows = [];
  var currentHeaders = [];
  var currentSettings = null;

  function hostKey() { return Store.hostKey(location.href); }

  function getSettings() {
    return Store.getSettings().then(function (s) { currentSettings = s; return s; });
  }

  function saveAndFinish(mapping, courses) {
    var normalized = courses.map(function (c) {
      return S.normalizeCourse(c, { url: location.href, source: 'scrape', scrapedAt: Date.now() });
    });
    // 累加保存：不清空已有抓取结果，跨页抓取自动合并、按指纹去重
    return Store.addScraped(normalized)
      .then(function (res) { return Store.saveMapping(hostKey(), { spec: currentSpec, mapping: mapping, updatedAt: Date.now(), url: location.href }).then(function () { return res; }); })
      .then(function (res) {
        var msg = '已抓取 ' + res.added + ' 门（累计 ' + res.total + ' 门';
        if (res.existing) msg += '，跳过重复 ' + res.existing + ' 门';
        msg += '）';
        U.toast(msg, '查看结果', function () {
          chrome.runtime.sendMessage({ type: 'CPA_OPEN_RESULTS' });
        });
        try { chrome.runtime.sendMessage({ type: 'CPA_SCRAPE_DONE', count: res.added }); } catch (e) { /* 忽略 */ }
        return res.added;
      });
  }

  function openPanel(rows, headers, mapping, spec) {
    currentRows = rows;
    currentHeaders = headers || [];
    currentSpec = spec;
    U.showMappingPanel({
      rows: rows,
      headers: currentHeaders,
      mapping: mapping,
      spec: spec,
      settings: currentSettings,
      onConfirm: function (m, courses) { saveAndFinish(m, courses); },
      onRepick: function () { startPickRow(); },
      onClose: function () { }
    });
  }

  function startPickRow() {
    U.closePanel();
    U.pickRow(function (rowEl) {
      var spec = U.specFromRow(rowEl);
      var rows = D.collectRows(spec);
      if (!rows.length) {
        U.toast('没有取到相似的行，请换一行试试');
        return;
      }
      var mapping = D.autoMap([], rows);
      openPanel(rows, [], mapping, spec);
    }, function () {
      U.toast('已取消选行');
    });
  }

  function runAutoDetect() {
    return getSettings().then(function () {
      // 优先使用此前保存过的映射规则
      return Store.getMappings().then(function (m) {
        var saved = m[hostKey()];
        if (saved && saved.spec) {
          var rows = D.collectRows(saved.spec);
          if (rows && rows.length >= 2) {
            var probe = D.rowsToCourses(rows, saved.mapping, currentSettings, { url: location.href });
            if (probe.length >= 1) {
              openPanel(rows, [], saved.mapping, saved.spec);
              return { ok: true, reused: true, rows: rows.length };
            }
          }
        }
        var cand = D.autoDetect();
        if (!cand) {
          U.toast('没能自动识别课程列表，请手动点选一行');
          startPickRow();
          return { ok: false, reason: 'no-candidate' };
        }
        var mapping = D.autoMap(cand.headers, cand.rows);
        openPanel(cand.rows, cand.headers, mapping, cand.spec);
        return { ok: true, reused: false, rows: cand.rows.length, kind: cand.kind, score: cand.score };
      });
    });
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || !msg.type) return;
    switch (msg.type) {
      case 'CPA_PING':
        sendResponse({ ok: true });
        break;
      case 'CPA_AUTO_DETECT':
        runAutoDetect().then(sendResponse).catch(function (e) { sendResponse({ ok: false, error: String(e && e.message || e) }); });
        return true;
      case 'CPA_PICK_ROW':
        startPickRow();
        sendResponse({ ok: true });
        break;
      case 'CPA_CLEAR_MAPPING':
        Store.removeMapping(hostKey()).then(function () { sendResponse({ ok: true }); });
        return true;
      default:
        break;
    }
  });

  window.__CPA__ = { runAutoDetect: runAutoDetect, startPickRow: startPickRow };
})();
