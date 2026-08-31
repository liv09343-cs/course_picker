/* 通用工具函数：所有运行环境（content script / popup / 页面 / service worker）共用 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = (CPA.util = {});

  /* ---------- 字符串 ---------- */

  // 全角转半角 + 空白压缩，中文教务系统文本常见污染源
  util.normalize = function (s) {
    if (s == null) return '';
    s = String(s);
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var code = s.charCodeAt(i);
      if (code === 0x3000) {
        out += ' ';
      } else if (code > 0xfee0 && code < 0xffef) {
        out += String.fromCharCode(code - 0xfee0);
      } else {
        out += s.charAt(i);
      }
    }
    return out.replace(/[ ​\t]+/g, ' ').replace(/[ ]{2,}/g, ' ').trim();
  };

  util.escapeHtml = function (s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };

  util.uid = function (prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  };

  /* ---------- 时间 ---------- */

  // "08:30" -> 510；非法返回 -1
  util.hhmmToMinutes = function (t) {
    if (!t) return -1;
    var m = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(String(t).trim());
    if (!m) return -1;
    var h = parseInt(m[1], 10);
    var mi = parseInt(m[2], 10);
    if (h > 23 || mi > 59) return -1;
    return h * 60 + mi;
  };

  util.minutesToHhmm = function (v) {
    if (v == null || v < 0 || isNaN(v)) return '';
    var h = Math.floor(v / 60);
    var m = v % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  };

  util.clampTime = function (t) {
    var v = util.hhmmToMinutes(t);
    return v < 0 ? '' : t;
  };

  /* ---------- 周次 ---------- */

  util.maxWeek = 30;

  // 生成周次数组，支持单双周过滤
  util.expandWeeks = function (weeks, parity) {
    var set = [];
    if (!weeks || !weeks.length) return set;
    for (var i = 0; i < weeks.length; i++) {
      var w = weeks[i];
      if (w < 1 || w > util.maxWeek) continue;
      if (parity === 'odd' && w % 2 === 0) continue;
      if (parity === 'even' && w % 2 === 1) continue;
      if (set.indexOf(w) === -1) set.push(w);
    }
    return set.sort(function (a, b) { return a - b; });
  };

  util.intersect = function (a, b) {
    var out = [];
    if (!a || !b) return out;
    for (var i = 0; i < a.length; i++) {
      if (b.indexOf(a[i]) !== -1) out.push(a[i]);
    }
    return out;
  };

  // [1,2,3,5,8] -> "1-3,5,8"
  util.formatWeeks = function (weeks) {
    if (!weeks || !weeks.length) return '';
    var arr = weeks.slice().sort(function (a, b) { return a - b; });
    var parts = [];
    var start = arr[0];
    var prev = arr[0];
    for (var i = 1; i <= arr.length; i++) {
      var cur = arr[i];
      if (cur !== prev + 1) {
        parts.push(start === prev ? String(start) : start + '-' + prev);
        start = cur;
      }
      prev = cur;
    }
    return parts.join(',');
  };

  /* ---------- DOM ---------- */

  // 生成一个在文档中相对稳定的 CSS 选择器
  util.cssPath = function (el, rootEl) {
    if (!el || el.nodeType !== 1) return '';
    var path = [];
    var cur = el;
    var stop = rootEl || document.body;
    while (cur && cur.nodeType === 1 && cur !== stop.parentNode) {
      var seg = cur.tagName.toLowerCase();
      if (cur.id) {
        seg += '#' + cur.id.replace(/(:|\.|\[|\]|,|=|#)/g, '\\$1');
        path.unshift(seg);
        break;
      }
      var parent = cur.parentNode;
      if (parent) {
        var sameTag = [];
        for (var i = 0; i < parent.children.length; i++) {
          if (parent.children[i].tagName === cur.tagName) sameTag.push(parent.children[i]);
        }
        if (sameTag.length > 1) seg += ':nth-of-type(' + (sameTag.indexOf(cur) + 1) + ')';
      }
      path.unshift(seg);
      if (cur === stop) break;
      cur = cur.parentNode;
    }
    return path.join(' > ');
  };

  util.shareClasses = function (a, b) {
    if (a.tagName !== b.tagName) return false;
    var ca = (a.className && typeof a.className === 'string' ? a.className : '').split(/\s+/).filter(Boolean);
    var cb = (b.className && typeof b.className === 'string' ? b.className : '').split(/\s+/).filter(Boolean);
    if (!ca.length || !cb.length) return ca.length === cb.length;
    var common = 0;
    for (var i = 0; i < ca.length; i++) if (cb.indexOf(ca[i]) !== -1) common++;
    return common >= Math.min(ca.length, cb.length) * 0.6;
  };

  util.debounce = function (fn, wait) {
    var timer = null;
    return function () {
      var args = arguments;
      var self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, wait || 200);
    };
  };

  util.downloadFile = function (filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
  };

  util.WEEKDAY_NAMES = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
})(typeof globalThis !== 'undefined' ? globalThis : this);
