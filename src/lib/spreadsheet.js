/* 表格文件解析：CSV/TSV 自研解析，xlsx/xls 交给内置 SheetJS
 * 统一输出 rows[][]（字符串二维数组）
 * 依赖：CPA.util
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var SS = (CPA.sheet = {});

  SS.XLSX_READY = function () {
    return typeof XLSX !== 'undefined' && XLSX && XLSX.read;
  };

  /* ---------- CSV / TSV 解析（带引号转义与 BOM 处理） ---------- */
  SS.parseCSV = function (text, delimiter) {
    var src = String(text == null ? '' : text).replace(/^﻿/, '');
    var sep = delimiter || (/[\t]/.test(src.split(/\r?\n/)[0] || '') && !/,/.test(src.split(/\r?\n/)[0] || '') ? '\t' : ',');
    var rows = [];
    var row = [];
    var cur = '';
    var inQ = false;
    var i = 0;

    while (i < src.length) {
      var ch = src.charAt(i);
      if (inQ) {
        if (ch === '"') {
          if (src.charAt(i + 1) === '"') { cur += '"'; i++; }
          else inQ = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQ = true;
      } else if (ch === sep) {
        row.push(cur); cur = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && src.charAt(i + 1) === '\n') i++;
        row.push(cur); rows.push(row); row = []; cur = '';
      } else {
        cur += ch;
      }
      i++;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }

    return rows.map(function (r) {
      return r.map(function (c) { return util.normalize(c); });
    }).filter(function (r) {
      return r.some(function (c) { return !!c; });
    });
  };

  /* ---------- 判断首行是否为表头 ---------- */
  SS.detectHeader = function (rows, fieldFromHeader) {
    if (!rows || !rows.length) return [];
    var first = rows[0] || [];
    if (!first.length) return [];
    var hit = 0;
    for (var i = 0; i < first.length; i++) {
      var v = first[i];
      if (!v) continue;
      if (fieldFromHeader && fieldFromHeader(v)) hit++;
      else if (/[\u4e00-\u9fa5]/.test(v) && !/\d{1,2}\s*节/.test(v)) hit++;
    }
    var numericCells = 0;
    for (var j = 0; j < first.length; j++) if (/^\d+(\.\d+)?$/.test(first[j] || '')) numericCells++;
    // 表头行：中文关键词命中多，且几乎不含纯数字
    if (hit >= Math.ceil(first.length * 0.35) && numericCells <= 1) return first.slice();
    return [];
  };

  /* ---------- 文件解析 ---------- */
  /*
   * 返回 Promise<{ sheets:[{name, rows, headers}], type }>
   */
  SS.parseFile = function (file) {
    if (!file) return Promise.reject(new Error('没有选择文件'));
    var lower = String(file.name || '').toLowerCase();

    if (/\.(csv|tsv|txt)$/.test(lower)) {
      return new Promise(function (resolve, reject) {
        var fr = new FileReader();
        fr.onload = function () {
          var rows = SS.parseCSV(String(fr.result));
          resolve({ type: 'csv', sheets: [{ name: file.name, rows: rows }] });
        };
        fr.onerror = function () { reject(new Error('文件读取失败')); };
        fr.readAsText(file, 'utf-8');
      });
    }

    if (!SS.XLSX_READY()) {
      return Promise.reject(new Error('表格解析库未加载：请确认 vendor/xlsx.full.min.js 存在'));
    }

    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        try {
          var wb = XLSX.read(new Uint8Array(fr.result), { type: 'array' });
          var sheets = (wb.SheetNames || []).map(function (n) {
            var raw = XLSX.utils.sheet_to_json(wb.Sheets[n], {
              header: 1, defval: '', blankrows: false, raw: false
            });
            var rows = raw.map(function (r) {
              return (r || []).map(function (c) { return util.normalize(String(c)); });
            }).filter(function (r) {
              return r.some(function (c) { return !!c; });
            });
            return { name: n, rows: rows };
          });
          resolve({ type: 'workbook', sheets: sheets });
        } catch (e) {
          reject(new Error('表格解析失败：' + (e && e.message ? e.message : e)));
        }
      };
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  };

  SS.SUPPORTED_ACCEPT = '.xlsx,.xls,.csv,.tsv,.txt';
})(typeof globalThis !== 'undefined' ? globalThis : this);
