/* 页面结构探测：不依赖任何具体教务系统
 * 1) 表格评分识别（thead/th 表头 + 行内时间特征）
 * 2) 通用重复元素组识别（div/li 网格、卡片列表等）
 * 3) 表头关键词 → 字段自动映射
 * 依赖：CPA.util, CPA.time
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var T = CPA.time;
  var D = (CPA.detect = {});

  // 顺序即优先级：先匹配到的规则生效
  var FIELD_RULES = [
    // 课程序号 = 纯数字（如 20231045）；课程代码 = 字母+数字（如 MATH1001）。两者区分对待
    ['serial', /课程序号|课号序号|教学班序号|班次序号|序号/],
    ['code', /课程编号|课程代码|课程号|课号|选课号|教学班号|编号|代码/],
    ['time', /上课时间|上课安排|排课时间|时间安排|时间|节次|时段|上课时段|上课节次/],
    ['weeks', /周次|上课周|起止周|教学周|开课周/],
    // location 需排在 teacher 之前，否则「授课地点」会被「授课」抢走
    ['location', /上课地点|教学地点|授课地点|地点|教室|教学楼|课室|场地/],
    ['teacher', /教师|老师|任课|主讲|授课教师|授课/],
    ['credit', /学分|学时/],
    ['quota', /放课名额|投放名额|开放名额|本轮名额|选课名额|限选名额|招生名额|名额/],
    ['remaining', /剩余名额|剩余|课余量|余量|空余|可选余量|可选余额/],
    ['capacity', /课容量|容量|人数上限|计划人数|限选人数|上限|可选人数|总人数/],
    ['selectedCount', /已选人数|已选|选中人数|当前人数|已报人数/],
    ['category', /课程类别|课程性质|课程属性|课程类型|类别|性质|类型|模块|课组|通识|选修|必修/],
    ['name', /课程名称|课程名|课名|科目|学科|课程|班级名称|教学班/],
    ['action', /操作|选择|选课|退选|选定|按钮/]
  ];

  D.FIELDS = [
    { key: 'name', label: '课程名称' },
    { key: 'time', label: '上课时间（必填）' },
    { key: 'weeks', label: '上课周次' },
    { key: 'teacher', label: '任课教师' },
    { key: 'location', label: '授课地点' },
    { key: 'credit', label: '学分' },
    { key: 'category', label: '课程类型' },
    { key: 'code', label: '课程代码（字母+数字）' },
    { key: 'serial', label: '课程序号（纯数字）' },
    { key: 'capacity', label: '容量' },
    { key: 'quota', label: '放课名额' },
    { key: 'remaining', label: '剩余名额' },
    { key: 'selectedCount', label: '已选人数' },
    { key: 'note', label: '备注' },
    { key: 'skip', label: '（不使用）' }
  ];

  function textOf(el) {
    if (!el) return '';
    var s = (el.innerText != null && el.innerText !== '') ? el.innerText : (el.textContent || '');
    return util.normalize(s);
  }

  function elementChildren(el) {
    var out = [];
    if (!el || !el.children) return out;
    for (var i = 0; i < el.children.length; i++) out.push(el.children[i]);
    return out;
  }

  function keywordScore(text) {
    var s = text || '';
    var score = 0;
    for (var i = 0; i < FIELD_RULES.length; i++) {
      if (FIELD_RULES[i][1].test(s)) score += (FIELD_RULES[i][0] === 'time' ? 3 : 2);
    }
    return score;
  }

  D.fieldFromHeader = function (header) {
    var h = util.normalize(header);
    if (!h) return '';
    for (var i = 0; i < FIELD_RULES.length; i++) {
      if (FIELD_RULES[i][1].test(h)) return FIELD_RULES[i][0];
    }
    return '';
  };

  /* ---------- 表格识别 ---------- */
  function evalTable(table) {
    var rowEls = [];
    var trs = table.querySelectorAll('tr');
    for (var i = 0; i < trs.length; i++) rowEls.push(trs[i]);
    if (rowEls.length < 2) return null;

    var headerCells = elementChildren(rowEls[0]);
    if (!headerCells.length) {
      var ths = rowEls[0].querySelectorAll('th,td');
      headerCells = [];
      for (var j = 0; j < ths.length; j++) headerCells.push(ths[j]);
    }
    var headers = headerCells.map(textOf);
    var headScore = 0;
    headers.forEach(function (h) { headScore += keywordScore(h); });

    var bodyRows = [];
    for (var k = 1; k < rowEls.length; k++) bodyRows.push(rowEls[k]);
    if (!bodyRows.length) return null;

    var timeRows = 0;
    var colCounts = {};
    bodyRows.forEach(function (r) {
      if (T.looksLikeTime(textOf(r)) >= 3) timeRows++;
      var n = elementChildren(r).length || (r.querySelectorAll('td,th').length);
      colCounts[n] = (colCounts[n] || 0) + 1;
    });
    var modalCols = 0;
    var modalCount = 0;
    for (var key in colCounts) {
      if (Object.prototype.hasOwnProperty.call(colCounts, key) && colCounts[key] > modalCount) {
        modalCount = colCounts[key];
        modalCols = parseInt(key, 10);
      }
    }

    var rows = bodyRows.map(function (r) {
      var cells = elementChildren(r);
      if (!cells.length) {
        var tds = r.querySelectorAll('td,th');
        cells = [];
        for (var m = 0; m < tds.length; m++) cells.push(tds[m]);
      }
      return cells.map(textOf);
    }).filter(function (r) { return r.some(function (c) { return !!c; }); });

    if (!rows.length) return null;

    var score = headScore * 3 + rows.length * 0.4 + timeRows * 4;
    if (headScore === 0) score *= 0.35; // 没有表头，权重降低
    return {
      kind: 'table',
      headers: headers,
      rows: rows,
      rowCount: rows.length,
      score: score,
      spec: {
        kind: 'table',
        parentSelector: util.cssPath(table),
        rowTag: 'TR',
        rowClass: '',
        tableIndex: indexOfNode(document.querySelectorAll('table'), table)
      }
    };
  }

  function indexOfNode(list, node) {
    for (var i = 0; i < list.length; i++) if (list[i] === node) return i;
    return -1;
  }

  /* ---------- 通用重复元素组识别 ---------- */
  var MAX_SCAN = 12000;

  function evalGroup(parent, members, rowTag, rowClass) {
    if (members.length < 3) return null;
    var rows = [];
    var timeHit = 0;
    var headHit = 0;
    for (var i = 0; i < members.length; i++) {
      var cells = elementChildren(members[i]);
      var texts;
      if (cells.length >= 2) {
        texts = cells.map(textOf);
      } else {
        texts = [textOf(members[i])];
      }
      if (texts.some(function (t) { return !!t; })) rows.push(texts);
      var joint = texts.join(' ');
      if (T.looksLikeTime(joint) >= 3) timeHit++;
      headHit += keywordScore(joint);
    }
    if (rows.length < 3) return null;

    var score = rows.length * 0.6 + timeHit * 5 + headHit * 0.5;
    if (timeHit === 0) score *= 0.3;
    return {
      kind: 'group',
      headers: [],
      rows: rows,
      rowCount: rows.length,
      score: score,
      spec: {
        kind: 'group',
        parentSelector: util.cssPath(parent),
        rowTag: rowTag,
        rowClass: rowClass
      }
    };
  }

  function scanGroups() {
    var all = document.querySelectorAll('body *');
    var limit = Math.min(all.length, MAX_SCAN);
    var best = null;
    for (var i = 0; i < limit; i++) {
      var parent = all[i];
      if (!parent.children || parent.children.length < 3) continue;
      var byTag = {};
      for (var c = 0; c < parent.children.length; c++) {
        var child = parent.children[c];
        var tag = child.tagName;
        if (!byTag[tag]) byTag[tag] = [];
        byTag[tag].push(child);
      }
      for (var tag in byTag) {
        if (!Object.prototype.hasOwnProperty.call(byTag, tag)) continue;
        var members = byTag[tag];
        if (members.length < 3) continue;
        if (members.length < parent.children.length * 0.6) continue; // 需占据父节点多数子节点
        // 取成员的共同 class
        var common = commonClasses(members);
        var r = evalGroup(parent, members, tag, common);
        if (r && (!best || r.score > best.score)) best = r;
      }
    }
    return best;
  }

  function commonClasses(members) {
    if (!members.length) return '';
    var base = classTokens(members[0]);
    for (var i = 1; i < members.length && base.length; i++) {
      var t = classTokens(members[i]);
      base = base.filter(function (c) { return t.indexOf(c) !== -1; });
    }
    return base.filter(function (c) { return c.length < 30 && !/^\d+$/.test(c); }).join('.');
  }

  function classTokens(el) {
    var c = el && el.className;
    if (!c || typeof c !== 'string') return [];
    return c.split(/\s+/).filter(Boolean);
  }

  /* ---------- 对外主入口 ---------- */
  D.autoDetect = function () {
    var best = null;
    var tables = document.querySelectorAll('table');
    for (var i = 0; i < tables.length; i++) {
      var r = evalTable(tables[i]);
      if (r && (!best || r.score > best.score)) best = r;
    }
    var g = scanGroups();
    if (g && (!best || g.score > best.score + 2)) best = g;
    return best;
  };

  /* ---------- 按 spec 取行 ---------- */
  D.collectRows = function (spec) {
    var rows = [];
    if (!spec) return rows;
    if (spec.kind === 'table') {
      var tables = document.querySelectorAll('table');
      var table = spec.tableIndex >= 0 ? tables[spec.tableIndex] : null;
      if (!table) table = document.querySelector(spec.parentSelector);
      if (!table) return rows;
      var trs = table.querySelectorAll('tr');
      for (var i = 1; i < trs.length; i++) {
        var cells = elementChildren(trs[i]);
        if (!cells.length) {
          var tds = trs[i].querySelectorAll('td,th');
          cells = [];
          for (var m = 0; m < tds.length; m++) cells.push(tds[m]);
        }
        var texts = cells.map(textOf);
        if (texts.some(function (t) { return !!t; })) rows.push(texts);
      }
      return rows;
    }

    var parents;
    try { parents = document.querySelectorAll(spec.parentSelector); } catch (e) { parents = []; }
    for (var p = 0; p < parents.length; p++) {
      var kids = elementChildren(parents[p]);
      for (var k = 0; k < kids.length; k++) {
        var child = kids[k];
        if (child.tagName !== spec.rowTag) continue;
        if (spec.rowClass) {
          var need = spec.rowClass.split('.').filter(Boolean);
          var tokens = classTokens(child);
          var ok = need.every(function (c) { return tokens.indexOf(c) !== -1; });
          if (!ok) continue;
        }
        var cells2 = elementChildren(child);
        var texts2;
        if (cells2.length >= 2) texts2 = cells2.map(textOf);
        else if (cells2.length === 1) {
          var inner = elementChildren(cells2[0]);
          texts2 = inner.length >= 2 ? inner.map(textOf) : [textOf(child)];
        } else {
          texts2 = [textOf(child)];
        }
        if (texts2.some(function (t) { return !!t; })) rows.push(texts2);
      }
    }
    return rows;
  };

  /* ---------- 表头 → 字段自动映射 ---------- */
  D.autoMap = function (headers, rows) {
    var map = {};
    if (headers && headers.length) {
      for (var i = 0; i < headers.length; i++) {
        var f = D.fieldFromHeader(headers[i]);
        if (f && f !== 'skip') map[i] = f;
      }
    }
    // 无表头/未识别时，按内容特征兜底
    if (!rows || !rows.length) return map;
    var sampleCount = Math.min(rows.length, 12);
    for (var col = 0; col < (rows[0] ? rows[0].length : 0); col++) {
      if (map[col]) continue;
      var votes = {};
      for (var r = 0; r < sampleCount; r++) {
        var v = rows[r] ? rows[r][col] : '';
        if (!v) continue;
        var g = guessByContent(v);
        if (g) votes[g] = (votes[g] || 0) + 1;
      }
      var bestF = '';
      var bestN = 0;
      for (var kk in votes) {
        if (Object.prototype.hasOwnProperty.call(votes, kk) && votes[kk] > bestN) { bestN = votes[kk]; bestF = kk; }
      }
      if (bestF && bestN >= Math.max(1, Math.ceil(sampleCount * 0.3))) map[col] = bestF;
    }
    // 时间列必须有，否则把"最像时间"的列强制标为时间
    var hasTime = Object.keys(map).some(function (k) { return map[k] === 'time'; });
    if (!hasTime) {
      var bestCol = -1;
      var bestScore = 0;
      var width = rows[0] ? rows[0].length : 0;
      for (var c2 = 0; c2 < width; c2++) {
        var s = 0;
        for (var r2 = 0; r2 < sampleCount; r2++) s += T.looksLikeTime(rows[r2] ? rows[r2][c2] : '');
        if (s > bestScore) { bestScore = s; bestCol = c2; }
      }
      if (bestCol >= 0 && bestScore > 0) map[bestCol] = 'time';
    }
    // 课程名列兜底：取最长文本且未被占用的列
    var hasName = Object.keys(map).some(function (k) { return map[k] === 'name'; });
    if (!hasName) {
      var cand = -1;
      var candLen = 0;
      var w2 = rows[0] ? rows[0].length : 0;
      for (var c3 = 0; c3 < w2; c3++) {
        if (map[c3]) continue;
        var total = 0;
        for (var r3 = 0; r3 < sampleCount; r3++) {
          var v3 = rows[r3] ? rows[r3][c3] : '';
          if (/[一-龥]/.test(v3)) total += v3.length;
        }
        if (total > candLen) { candLen = total; cand = c3; }
      }
      if (cand >= 0) map[cand] = 'name';
    }
    return map;
  };

  function guessByContent(v) {
    var s = util.normalize(v);
    if (!s) return '';
    if (T.looksLikeTime(s) >= 3) {
      // 只有周次没有星期/节次时算周次列
      if (/\d{1,2}\s*[-~－—至]\s*\d{1,2}\s*周/.test(s) && !/(?:周|星期)\s*[一二三四五六日天1-7]/i.test(s) && !/\d{1,2}\s*节/.test(s)) return 'weeks';
      return 'time';
    }
    if (/^\d+(\.\d+)?$/.test(s) && parseFloat(s) <= 20) return 'credit';
    if (/^\d+\s*[\/／]\s*\d+$/.test(s)) return 'capacity';
    if (/^\d+$/.test(s) && s.length >= 4) return 'serial';
    // 课程代码 = 字母+数字（如 MATH1001 / CS101）；用 >=2 个前导字母避免与教室编号（A101）混淆
    if (/^[A-Za-z]{2,}-?\d{2,}$/.test(s)) return 'code';
    if (/(教|楼|馆|场|室|厅|中心|实验室)/.test(s) || /^[A-Za-z]{1,3}-?\d{2,4}$/.test(s)) return 'location';
    if (/^[一-龥]{2,4}$/.test(s)) return 'teacher';
    return '';
  }
  D.guessByContent = guessByContent;

  /* ---------- 行 → 课程 ---------- */
  D.rowsToCourses = function (rows, mapping, settings, meta) {
    var periods = (settings && settings.periodTable) || T.DEFAULT_PERIODS;
    var out = [];
    var seen = {};
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var obj = {
        name: '', teacher: '', location: '', credit: '', capacity: '',
        quota: '', remaining: '', selectedCount: '', category: '', code: '', serial: '',
        note: '', timeText: '', weekText: '', sessions: []
      };
      var unused = [];
      for (var c = 0; c < row.length; c++) {
        var field = mapping[c];
        var val = row[c];
        if (!field || field === 'skip' || !val) { if (val && (!field || field === 'skip')) unused.push(val); continue; }
        if (field === 'time') obj.timeText += (obj.timeText ? ';' : '') + val;
        else if (field === 'weeks') obj.weekText += (obj.weekText ? ';' : '') + val;
        else obj[field] = obj[field] ? (obj[field] + ' ' + val) : val;
      }
      if (!obj.timeText) continue;

      var sessions = T.parseSessions(obj.timeText, obj.weekText, periods);
      if (!sessions.length) continue;
      obj.sessions = sessions;
      if (!obj.name) obj.name = unused[0] || ('课程 ' + (r + 1));
      obj.source = 'scrape';
      obj.url = (meta && meta.url) || location.href;
      obj.rowIndex = r;
      var key = obj.name + '|' + obj.teacher + '|' + obj.timeText;
      if (seen[key]) continue;
      seen[key] = true;
      out.push(obj);
    }
    return out;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
