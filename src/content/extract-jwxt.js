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
    var dayCols = {};      // 列索引 -> 星期 1..7
    var maxCol = 0;
    var headerCells = rows[0].cells;
    for (var c = 0; c < headerCells.length; c++) {
      var d = JW.dayIndex(headerCells[c].innerText || headerCells[c].textContent || '');
      if (d) { dayCols[c] = d; maxCol = Math.max(maxCol, c); }
    }
    // 收集每行左侧第一列的节次信息（rowIndex -> {start,end}），没有则为 null
    var periods = [];
    periods.length = rows.length;
    for (var r = 1; r < rows.length; r++) {
      var first = rows[r].cells[0];
      var label = first ? cellText(first) : '';
      var pr = JW.periodRange(label);
      periods[r] = pr ? { start: pr.start, end: pr.end } : null;
      if (pr) maxCol = Math.max(maxCol, rows[r].cells.length - 1);
    }
    return { dayCols: dayCols, periods: periods, rows: rows, maxCol: maxCol };
  }

  function tableToLines(t) {
    var g = parseGrid(t);
    var dayList = Object.keys(g.dayCols);
    if (!dayList.length) return null;
    var hasPeriod = false;
    for (var r = 1; r < g.periods.length; r++) if (g.periods[r]) { hasPeriod = true; break; }
    if (!hasPeriod) return null;

    var lines = [];
    var spans = [];  // 每列剩余被 rowspan 占用的行数
    for (var i = 0; i <= g.maxCol; i++) spans.push(0);

    for (var r = 1; r < g.rows.length; r++) {
      var row = g.rows[r];
      var cells = row.cells;
      var cIdx = 1;  // 跳过第一列（节次标签）

      for (var col = 1; col <= g.maxCol; col++) {
        if (spans[col] > 0) {
          spans[col]--;
          continue;
        }
        if (cIdx >= cells.length) continue;
        var td = cells[cIdx];
        var rowspan = Math.max(1, parseInt(td.rowSpan, 10) || 1);
        var colspan = Math.max(1, parseInt(td.colSpan, 10) || 1);

        var day = g.dayCols[col];
        if (day && g.periods[r]) {
          var tx = cellText(td);
          if (tx) {
            var start = g.periods[r].start;
            var endRow = Math.min(r + rowspan - 1, g.rows.length - 1);
            var end = g.periods[r].end;
            for (var er = endRow; er >= r; er--) {
              if (g.periods[er]) { end = g.periods[er].end; break; }
            }
            var blocks = JW.splitCellText(tx);
            for (var b = 0; b < blocks.length; b++) {
              var parsed = JW.parseCourseBlock(blocks[b]);
              if (parsed) {
                lines.push(JW.formatCourseLine({
                  name: parsed.name,
                  teacher: parsed.teacher,
                  day: day,
                  start: start,
                  end: end,
                  location: parsed.location,
                  weeks: parsed.weeks
                }));
              }
            }
          }
        }

        // 标记被本单元格 rowspan 占用的后续行
        for (var s = 0; s < colspan; s++) {
          if (col + s <= g.maxCol) spans[col + s] = rowspan - 1;
        }
        col += colspan - 1;
        cIdx++;
      }
    }
    return lines.length ? lines : null;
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
