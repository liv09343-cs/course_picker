/* 教务系统课表提取注入脚本
 * 由 popup 经 chrome.scripting.executeScript 注入（与 injected.js 同批），
 * 注册 CPA_EXTRACT_SCHEDULE 消息：在当前页 DOM 中找到课表，序列化为文本后返回，
 * 由 page 灌入「粘贴文本导入」通道复用既有解析与预览。
 * 依赖：CPA.jwxt（已在注入文件列表中先于本文件加载）
 */
(function () {
  'use strict';
  if (window.__CPA_JWXT__) return;
  window.__CPA_JWXT__ = true;

  var JW = (window.CPA && window.CPA.jwxt) || null;
  if (!JW) return;

  function cellText(td) {
    if (!td) return '';
    return (td.innerText || td.textContent || '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  }

  function scoreTable(t) {
    var rows = t.rows;
    if (!rows || !rows.length) return 0;
    var score = 0;
    var headerText = rows[0] ? (rows[0].innerText || '') : '';
    score += (headerText.match(/周[一二三四五六日天]/g) || []).length * 2;
    var cellCount = 0, periodHits = 0, timeHits = 0;
    for (var r = 0; r < rows.length; r++) {
      var cells = rows[r].cells;
      if (!cells) continue;
      for (var c = 0; c < cells.length; c++) {
        var tx = cellText(cells[c]);
        if (!tx) continue;
        cellCount++;
        if (/第?\s*\d{1,2}\s*[-~到至—]+\s*\d{1,2}\s*节/.test(tx)) periodHits++;
        else if (/\d{1,2}\s*节/.test(tx)) periodHits++;
        if (/\d{1,2}[:：]\d{2}\s*[-~]\s*\d{1,2}[:：]\d{2}/.test(tx)) timeHits++;
      }
    }
    score += Math.min(periodHits, 12);
    score += timeHits;
    if (cellCount < 8) score -= 5;
    return score;
  }

  function findTimetableTable() {
    var tables = document.querySelectorAll('table');
    var best = null, bestScore = 0;
    for (var i = 0; i < tables.length; i++) {
      var s = scoreTable(tables[i]);
      if (s > bestScore) { bestScore = s; best = tables[i]; }
    }
    return bestScore >= 3 ? best : null;
  }

  function parseGrid(t) {
    var rows = t.rows;
    var dayCols = {};
    var headerCells = rows[0].cells;
    for (var c = 0; c < headerCells.length; c++) {
      var d = JW.dayIndex(headerCells[c].innerText || headerCells[c].textContent || '');
      if (d) dayCols[c] = d;
    }
    var periods = [];
    for (var r = 1; r < rows.length; r++) {
      var first = rows[r].cells[0];
      var label = first ? cellText(first) : '';
      var pr = JW.periodRange(label);
      if (pr) periods.push({ rowIndex: r, start: pr.start, end: pr.end });
    }
    return { dayCols: dayCols, periods: periods, rows: rows };
  }

  function blockToCourse(block, day, start, end) {
    if (!block.length) return null;
    var name = block[0];
    var teacher = '', location = '', weeks = '';
    for (var i = 1; i < block.length; i++) {
      var line = block[i];
      if (/^\d+[-~]\d+周$|全周|每周|单周|双周/.test(line.replace(/\s/g, ''))) {
        if (!weeks) weeks = line.replace(/\s/g, '');
        continue;
      }
      if (/[教图实验楼馆室场栋号院分院系].*\d|\d+\s*[号楼室场]|校区|阶梯/.test(line)) {
        if (!location) location = line.trim();
        continue;
      }
      if (!teacher && /^[\u4e00-\u9fa5]{2,4}$/.test(line.trim()) && !/课程|实验|上机|设计|实习|星期|节/.test(line)) {
        teacher = line.trim();
      }
    }
    if (!name) return null;
    return { name: name.trim(), teacher: teacher, day: day, start: start, end: end, location: location, weeks: weeks };
  }

  function tableToLines(t) {
    var g = parseGrid(t);
    var dayList = Object.keys(g.dayCols);
    if (!dayList.length || !g.periods.length) return null;
    var lines = [];
    for (var p = 0; p < g.periods.length; p++) {
      var period = g.periods[p];
      var rowCells = g.rows[period.rowIndex].cells;
      for (var k = 0; k < dayList.length; k++) {
        var col = parseInt(dayList[k], 10);
        var day = g.dayCols[col];
        var td = rowCells[col];
        if (!td) continue;
        var tx = cellText(td);
        if (!tx) continue;
        var blocks = tx.split(/\n\s*\n/).map(function (b) {
          return b.split('\n').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
        });
        for (var b = 0; b < blocks.length; b++) {
          var course = blockToCourse(blocks[b], day, period.start, period.end);
          if (course) lines.push(JW.formatCourseLine(course));
        }
      }
    }
    return lines;
  }

  function extractScheduleText() {
    var host = location.host;
    var table = findTimetableTable();
    if (table) {
      var lines = tableToLines(table);
      if (lines && lines.length) return { text: lines.join('\n'), host: host, tableFound: true, method: 'grid' };
    }
    // 列表式回退：把任意表格每行序列化为 TSV，交给粘贴解析兜底
    var tables = document.querySelectorAll('table');
    for (var i = 0; i < tables.length; i++) {
      var rows = tables[i].rows;
      if (!rows || rows.length < 2) continue;
      var out = [];
      for (var r = 0; r < rows.length; r++) {
        var cells = rows[r].cells;
        if (!cells) continue;
        var parts = [];
        for (var c = 0; c < cells.length; c++) parts.push(cellText(cells[c]));
        out.push(parts.join('\t'));
      }
      if (out.length > 1) return { text: out.join('\n'), host: host, tableFound: true, method: 'list' };
    }
    return { text: '', host: host, tableFound: false };
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (msg && msg.type === 'CPA_EXTRACT_SCHEDULE') {
      try { sendResponse(extractScheduleText()); }
      catch (e) { sendResponse({ text: '', host: location.host, tableFound: false, error: String((e && e.message) || e) }); }
      return true;
    }
  });

  window.__CPA_JWXT_EXTRACT__ = extractScheduleText;
})();
