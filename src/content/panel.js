/* 注入到选课页面的可视化面板（Shadow DOM 隔离，避免与页面样式互相污染）
 * - 自动识别结果预览 + 列映射修正
 * - 手动点选样本行
 * 依赖：CPA.util, CPA.time, CPA.detect
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var T = CPA.time;
  var D = CPA.detect;
  var U = (CPA.ui = {});

  var HOST_ID = 'cpa-shadow-host';
  var host = null;
  var shadow = null;

  function ensureHost() {
    if (host && document.body && host.parentNode === document.body) return host;
    host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      document.body.appendChild(host);
    }
    host.style.cssText = 'all: initial; position: fixed; top: 0; left: 0; width: 0; height: 0; z-index: 2147483000;';
    if (!host.shadowRoot) host.attachShadow({ mode: 'open' });
    shadow = host.shadowRoot;
    var style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);
    return host;
  }

  var CSS = [
    '.cpa-wrap{position:fixed;top:16px;right:16px;width:430px;max-height:88vh;display:flex;flex-direction:column;',
    'background:#ffffff;color:#1f2937;border-radius:14px;box-shadow:0 18px 48px rgba(15,23,42,.28);',
    'font-family:"Microsoft YaHei","PingFang SC",-apple-system,"Segoe UI",sans-serif;font-size:13px;line-height:1.5;overflow:hidden;border:1px solid #e5e7eb;}',
    '.cpa-head{display:flex;align-items:center;gap:8px;padding:12px 14px;background:linear-gradient(135deg,#2563eb,#4f46e5);color:#fff;}',
    '.cpa-head b{font-size:14px;font-weight:600;}',
    '.cpa-head .cpa-sp{flex:1;}',
    '.cpa-x{background:rgba(255,255,255,.18);border:0;color:#fff;width:24px;height:24px;border-radius:6px;cursor:pointer;font-size:14px;line-height:1;}',
    '.cpa-body{padding:12px 14px;overflow:auto;}',
    '.cpa-meta{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;}',
    '.cpa-chip{background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe;border-radius:999px;padding:2px 9px;font-size:11px;}',
    '.cpa-chip.warn{background:#fff7ed;color:#c2410c;border-color:#fed7aa;}',
    '.cpa-sec{font-weight:600;margin:12px 0 6px;color:#374151;font-size:12px;}',
    '.cpa-row{display:grid;grid-template-columns:1fr 118px;gap:8px;align-items:center;margin-bottom:6px;}',
    '.cpa-cell{background:#f8fafc;border:1px solid #e5e7eb;border-radius:7px;padding:5px 8px;font-size:12px;color:#334155;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.cpa-idx{color:#94a3b8;font-size:11px;margin-right:4px;}',
    '.cpa-sel{width:100%;border:1px solid #cbd5e1;border-radius:7px;padding:4px 6px;font-size:12px;background:#fff;color:#1f2937;}',
    '.cpa-sel.time{border-color:#2563eb;color:#1d4ed8;font-weight:600;}',
    '.cpa-prev{background:#f1f5f9;border-radius:8px;padding:8px 10px;font-size:12px;color:#475569;}',
    '.cpa-prev .cpa-item{padding:3px 0;border-bottom:1px dashed #e2e8f0;}',
    '.cpa-prev .cpa-item:last-child{border-bottom:0;}',
    '.cpa-prev .cpa-n{font-weight:600;color:#0f172a;}',
    '.cpa-foot{display:flex;gap:8px;padding:10px 14px;border-top:1px solid #eef2f7;background:#fafbfc;}',
    '.cpa-btn{flex:1;border:0;border-radius:9px;padding:9px 10px;font-size:13px;cursor:pointer;font-weight:600;}',
    '.cpa-btn.primary{background:#2563eb;color:#fff;}',
    '.cpa-btn.ghost{background:#eef2f7;color:#475569;}',
    '.cpa-btn.small{flex:0 0 auto;padding:6px 10px;font-size:12px;}',
    '.cpa-hint{color:#64748b;font-size:12px;margin:6px 0;}',
    '.cpa-hl{position:absolute;pointer-events:none;z-index:2147482000;outline:3px solid #2563eb;outline-offset:1px;background:rgba(37,99,235,.10);border-radius:4px;}',
    '.cpa-tip{position:fixed;left:50%;top:14px;transform:translateX(-50%);background:#111827;color:#fff;padding:9px 16px;border-radius:10px;font-size:13px;z-index:2147483001;box-shadow:0 8px 24px rgba(0,0,0,.3);}',
    '.cpa-toast{position:fixed;left:50%;bottom:34px;transform:translateX(-50%);background:#111827;color:#fff;padding:11px 18px;border-radius:10px;font-size:13px;z-index:2147483002;box-shadow:0 10px 30px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center;}',
    '.cpa-toast button{background:#2563eb;border:0;color:#fff;border-radius:7px;padding:5px 10px;cursor:pointer;font-size:12px;}',
    '.cpa-empty{color:#94a3b8;text-align:center;padding:14px 0;}'
  ].join('');

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  U.toast = function (message, actionLabel, onAction) {
    ensureHost();
    var t = el('div', 'cpa-toast');
    t.appendChild(el('span', '', message));
    if (actionLabel) {
      var b = el('button', '', actionLabel);
      b.onclick = function () { t.remove(); if (onAction) onAction(); };
      t.appendChild(b);
    }
    shadow.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.remove(); }, actionLabel ? 8000 : 3200);
  };

  /* ---------- 点选样本行 ---------- */
  U.pickRow = function (onPicked, onCancel) {
    var hl = el('div', 'cpa-hl');
    document.body.appendChild(hl);
    var tip = el('div', 'cpa-tip', '请点击页面中「一门课程」所在的那一行（Esc 取消）');
    document.body.appendChild(tip);
    document.body.style.cursor = 'crosshair';

    var current = null;

    function candidateFrom(target) {
      var node = target;
      var depth = 0;
      while (node && node.nodeType === 1 && node !== document.body && depth < 8) {
        var kids = [];
        for (var i = 0; i < node.children.length; i++) kids.push(node.children[i]);
        var txt = util.normalize(node.innerText || node.textContent || '');
        if (kids.length >= 2 && txt.length > 3 && txt.length < 400 && node.offsetHeight > 8) return node;
        node = node.parentNode;
        depth++;
      }
      return null;
    }

    function onMove(e) {
      var c = candidateFrom(e.target);
      current = c;
      if (!c) { hl.style.display = 'none'; return; }
      var r = c.getBoundingClientRect();
      hl.style.display = 'block';
      hl.style.top = (r.top + window.scrollY) + 'px';
      hl.style.left = (r.left + window.scrollX) + 'px';
      hl.style.width = r.width + 'px';
      hl.style.height = r.height + 'px';
    }

    function onClick(e) {
      e.preventDefault();
      e.stopPropagation();
      if (!current) return;
      cleanup();
      onPicked(current);
    }

    function onKey(e) {
      if (e.key === 'Escape') { cleanup(); if (onCancel) onCancel(); }
    }

    function cleanup() {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
      if (hl.parentNode) hl.remove();
      if (tip.parentNode) tip.remove();
      document.body.style.cursor = '';
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
  };

  /* ---------- 行元素 → 抓取 spec ---------- */
  U.specFromRow = function (rowEl) {
    var parent = rowEl.parentNode;
    var tag = rowEl.tagName;
    var sibs = [];
    for (var i = 0; i < parent.children.length; i++) if (parent.children[i].tagName === tag) sibs.push(parent.children[i]);
    var common = '';
    if (sibs.length) {
      var base = tokensOf(sibs[0]);
      for (var j = 1; j < sibs.length && base.length; j++) {
        var tk = tokensOf(sibs[j]);
        base = base.filter(function (c) { return tk.indexOf(c) !== -1; });
      }
      common = base.filter(function (c) { return c.length < 30 && !/^\d+$/.test(c); }).join('.');
    }
    return {
      kind: 'group',
      parentSelector: util.cssPath(parent),
      rowTag: tag,
      rowClass: common
    };
  };

  function tokensOf(el) {
    var c = el && el.className;
    if (!c || typeof c !== 'string') return [];
    return c.split(/\s+/).filter(Boolean);
  }

  /* ---------- 主面板 ---------- */
  /*
   * opts = {
   *   rowCount, headers, rows, mapping, spec,
   *   settings,
   *   onConfirm(mapping, courses),
   *   onRepick(),
   *   onClose()
   * }
   */
  U.showMappingPanel = function (opts) {
    ensureHost();
    var old = shadow.querySelector('.cpa-wrap');
    if (old) old.remove();

    var settings = opts.settings || {};
    var rows = opts.rows || [];
    var mapping = opts.mapping || {};
    var width = 0;
    rows.forEach(function (r) { if (r.length > width) width = r.length; });
    if (opts.headers && opts.headers.length > width) width = opts.headers.length;

    var wrap = el('div', 'cpa-wrap');

    var head = el('div', 'cpa-head');
    head.appendChild(el('b', '', '选课助手 · 列映射'));
    head.appendChild(el('span', 'cpa-sp'));
    var x = el('button', 'cpa-x', '✕');
    x.onclick = function () { wrap.remove(); if (opts.onClose) opts.onClose(); };
    head.appendChild(x);
    wrap.appendChild(head);

    var body = el('div', 'cpa-body');

    var meta = el('div', 'cpa-meta');
    meta.appendChild(el('span', 'cpa-chip', '识别到 ' + rows.length + ' 行'));
    meta.appendChild(el('span', 'cpa-chip', width + ' 列'));
    var hasTime = Object.keys(mapping).some(function (k) { return mapping[k] === 'time'; });
    if (!hasTime) meta.appendChild(el('span', 'cpa-chip warn', '未找到时间列，请手动指定'));
    body.appendChild(meta);

    body.appendChild(el('div', 'cpa-hint', '请核对每一列对应的字段；标蓝的「上课时间」列为必填项。'));

    body.appendChild(el('div', 'cpa-sec', '列字段映射'));

    var sampleRow = null;
    for (var i = 0; i < rows.length; i++) {
      if (!sampleRow || rows[i].filter(function (c) { return !!c; }).length > sampleRow.filter(function (c) { return !!c; }).length) sampleRow = rows[i];
    }
    sampleRow = sampleRow || [];

    var selects = [];
    for (var c = 0; c < width; c++) {
      var line = el('div', 'cpa-row');
      var cell = el('div', 'cpa-cell');
      var idx = el('span', 'cpa-idx', String(c + 1));
      cell.appendChild(idx);
      var sample = sampleRow[c] || (opts.headers && opts.headers[c]) || '(空)';
      cell.appendChild(document.createTextNode(sample.length > 40 ? sample.slice(0, 40) + '…' : sample));
      cell.title = sample;
      if (opts.headers && opts.headers[c]) cell.title = '表头：' + opts.headers[c] + '\n示例：' + sample;
      line.appendChild(cell);

      var sel = el('select', 'cpa-sel');
      D.FIELDS.forEach(function (f) {
        var o = el('option', '', f.label);
        o.value = f.key;
        sel.appendChild(o);
      });
      sel.value = mapping[c] || 'skip';
      if (sel.value === 'time') sel.className = 'cpa-sel time';
      sel.onchange = (function (col, select) {
        return function () {
          mapping[col] = select.value;
          select.className = select.value === 'time' ? 'cpa-sel time' : 'cpa-sel';
          refreshPreview();
        };
      })(c, sel);
      selects.push(sel);
      line.appendChild(sel);
      body.appendChild(line);
    }

    var prevSec = el('div', 'cpa-sec', '解析预览');
    body.appendChild(prevSec);
    var prevBox = el('div', 'cpa-prev');
    body.appendChild(prevBox);

    function refreshPreview() {
      prevBox.innerHTML = '';
      var courses = D.rowsToCourses(rows, mapping, settings, { url: location.href });
      if (!courses.length) {
        prevBox.appendChild(el('div', 'cpa-empty', '无法解析出课程，请检查「上课时间」列'));
      } else {
        var show = courses.slice(0, 5);
        show.forEach(function (cs) {
          var item = el('div', 'cpa-item');
          item.appendChild(el('span', 'cpa-n', cs.name));
          item.appendChild(document.createTextNode(' · ' + cs.sessions.map(function (s) {
            return (s.dayOfWeek ? util.WEEKDAY_NAMES[s.dayOfWeek] : '待定') + ' ' +
              (s.timeKnown ? util.minutesToHhmm(s.timeStart) + '-' + util.minutesToHhmm(s.timeEnd) : '时间待定');
          }).join('；')));
          prevBox.appendChild(item);
        });
        if (courses.length > 5) prevBox.appendChild(el('div', 'cpa-item', '…共 ' + courses.length + ' 门'));
      }
      return courses;
    }
    refreshPreview();

    wrap.appendChild(body);

    var foot = el('div', 'cpa-foot');
    var btnRepick = el('button', 'cpa-btn ghost small', '重新选行');
    btnRepick.onclick = function () { wrap.remove(); if (opts.onRepick) opts.onRepick(); };
    foot.appendChild(btnRepick);

    var btnCancel = el('button', 'cpa-btn ghost', '取消');
    btnCancel.onclick = function () { wrap.remove(); if (opts.onClose) opts.onClose(); };
    foot.appendChild(btnCancel);

    var btnOk = el('button', 'cpa-btn primary', '抓取并保存');
    btnOk.onclick = function () {
      var courses = D.rowsToCourses(rows, mapping, settings, { url: location.href });
      if (!courses.length) { U.toast('没有解析出任何课程，请检查时间列'); return; }
      wrap.remove();
      if (opts.onConfirm) opts.onConfirm(mapping, courses);
    };
    foot.appendChild(btnOk);

    wrap.appendChild(foot);
    shadow.appendChild(wrap);
    return wrap;
  };

  U.closePanel = function () {
    if (shadow) {
      var w = shadow.querySelector('.cpa-wrap');
      if (w) w.remove();
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
