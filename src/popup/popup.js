/* Popup：触发注入、展示抓取与冲突概览 */
(function () {
  'use strict';
  var S = CPA.schedule;
  var Store = CPA.store;

  var FILES = [
    'src/lib/util.js',
    'src/lib/time-parser.js',
    'src/lib/schedule.js',
    'src/lib/store.js',
    'src/lib/jwxt.js',
    'src/content/detector.js',
    'src/content/panel.js',
    'src/content/injected.js',
    'src/content/extract-jwxt.js'
  ];

  var tabId = null;
  var tabUrl = '';

  var $ = function (id) { return document.getElementById(id); };

  function setTip(text, cls) {
    var t = $('tip');
    t.textContent = text;
    t.className = 'tip' + (cls ? ' ' + cls : '');
  }

  function isInjectable(url) {
    return !!url && /^https?:\/\//i.test(url);
  }

  function ensureInjected() {
    if (!isInjectable(tabUrl)) {
      setTip('当前页面不支持抓取（请打开 http/https 的选课网页）。', 'err');
      return Promise.reject(new Error('unsupported'));
    }
    return new Promise(function (resolve, reject) {
      chrome.tabs.sendMessage(tabId, { type: 'CPA_PING' }, function (res) {
        if (chrome.runtime.lastError || !res || !res.ok) {
          chrome.scripting.executeScript(
            { target: { tabId: tabId }, files: FILES, world: 'ISOLATED' },
            function () {
              if (chrome.runtime.lastError) {
                setTip('注入失败：' + (chrome.runtime.lastError.message || '未知错误'), 'err');
                reject(new Error(chrome.runtime.lastError.message));
              } else {
                resolve();
              }
            }
          );
        } else {
          resolve();
        }
      });
    });
  }

  function refreshStats() {
    return Promise.all([Store.getScraped(), Store.getMySchedule(), Store.getCart()])
      .then(function (r) {
        var scraped = r[0];
        var mine = r[1];
        var cart = r[2];

        $('nScraped').textContent = scraped.length;
        $('nMy').textContent = mine.length;
        $('nCart').textContent = cart.length;

        var counts = { ok: 0, warn: 0, conflict: 0, unknown: 0 };
        scraped.forEach(function (c) {
          var r2 = S.checkAgainstMySchedule(c, mine);
          counts[r2.level] = (counts[r2.level] || 0) + 1;
        });
        $('cOk').textContent = counts.ok;
        $('cWarn').textContent = counts.warn;
        $('cBad').textContent = counts.conflict;
        $('cUnk').textContent = counts.unknown;

        var has = scraped.length > 0;
        $('emptyTip').style.display = has ? 'none' : 'block';
        if (has) {
          $('emptyTip').textContent = mine.length
            ? '已与你的 ' + mine.length + ' 门课完成比对。'
            : '提示：还没有导入自己的课表，冲突检测暂不可用。点击底部按钮去导入。';
        } else {
          $('emptyTip').textContent = '还没有抓取结果。';
        }
      });
  }

  document.addEventListener('DOMContentLoaded', function () {
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tab = tabs && tabs[0];
      if (!tab) return;
      tabId = tab.id;
      tabUrl = tab.url || '';
      try {
        $('siteName').textContent = tabUrl ? new URL(tabUrl).host : '未识别到网页';
      } catch (e) {
        $('siteName').textContent = '未识别到网页';
      }
      $('btnDetect').disabled = !isInjectable(tabUrl);
      $('btnPick').disabled = !isInjectable(tabUrl);
      refreshStats();
    });

    $('btnDetect').addEventListener('click', function () {
      setTip('正在识别页面结构…');
      ensureInjected().then(function () {
        return new Promise(function (resolve) {
          chrome.tabs.sendMessage(tabId, { type: 'CPA_AUTO_DETECT' }, function (res) {
            resolve(res || { ok: false, reason: 'no-response' });
          });
        });
      }).then(function (res) {
        if (res && res.ok) {
          setTip('已弹出识别面板，请在页面上核对列映射后确认抓取。', 'ok');
        } else if (res && res.reason === 'no-candidate') {
          setTip('没能自动识别，已切换到手动点选模式：请点击页面中代表一门课程的那一行。');
        } else {
          setTip('识别未成功，请改用「手动点选一行」。');
        }
      }).catch(function () { /* 错误提示已在 ensureInjected 内给出 */ });
    });

    $('btnPick').addEventListener('click', function () {
      ensureInjected().then(function () {
        chrome.tabs.sendMessage(tabId, { type: 'CPA_PICK_ROW' });
        setTip('请在页面上点击代表一门课程的那一行（Esc 取消）。');
        window.close();
      }).catch(function () { });
    });

    $('btnOpen').addEventListener('click', function () {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/page/timetable.html') });
      window.close();
    });

    $('btnJwxt').addEventListener('click', function () {
      if (!isInjectable(tabUrl)) {
        setTip('请先打开教务系统的课表页面（http/https）。', 'err');
        return;
      }
      setTip('正在从当前页提取课表…');
      ensureInjected().then(function () {
        return new Promise(function (resolve) {
          chrome.tabs.sendMessage(tabId, { type: 'CPA_EXTRACT_SCHEDULE' }, function (res) {
            resolve(res || { text: '', tableFound: false });
          });
        });
      }).then(function (res) {
        if (res && res.tableFound && res.text) {
          return Store.setPendingJwxt({ text: res.text, host: res.host, method: res.method, at: Date.now() })
            .then(function () {
              chrome.tabs.create({ url: chrome.runtime.getURL('src/page/timetable.html') + '?tab=my&imp=paste' });
              window.close();
            });
        }
        setTip('没能在当前页找到课表表格。请确认你停留在「课表查询 / 个人课表」页面，且页面已完整加载。', 'err');
      }).catch(function () { /* 错误提示已在 ensureInjected 内给出 */ });
    });

    $('btnClearMapping').addEventListener('click', function () {
      if (!tabUrl) return;
      Store.removeMapping(Store.hostKey(tabUrl)).then(function () {
        setTip('已清除本站的列映射记忆，下次将重新识别。', 'ok');
      });
    });

    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(function (changes, area) {
        if (area === 'local') refreshStats();
      });
    }
  });
})();
