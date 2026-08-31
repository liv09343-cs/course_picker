/* 中文上课时间表达式解析
 * 覆盖教务系统常见写法：
 *   "周一第1,2节{第1-16周}" / "1-16周 周三 3-4节 教三301"
 *   "星期三 08:00-09:40 (1-16周)" / "周四 9-10节 1-8周(单)"
 *   "Mon 10:00-11:40" / 多段用 ; ； | 换行分隔
 * 依赖：CPA.util
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var P = (CPA.time = {});

  var CN_DAY = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7 };
  var EN_DAY = { mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6, sun: 7 };

  /* 默认节次时间表（上午4 + 下午4 + 晚上3，45分钟/节）*/
  var DEFAULT_PERIODS = [
    { n: 1, start: '08:00', end: '08:45' },
    { n: 2, start: '08:55', end: '09:40' },
    { n: 3, start: '10:00', end: '10:45' },
    { n: 4, start: '10:55', end: '11:40' },
    { n: 5, start: '14:00', end: '14:45' },
    { n: 6, start: '14:55', end: '15:40' },
    { n: 7, start: '16:00', end: '16:45' },
    { n: 8, start: '16:55', end: '17:40' },
    { n: 9, start: '19:00', end: '19:45' },
    { n: 10, start: '19:55', end: '20:40' },
    { n: 11, start: '20:50', end: '21:35' }
  ];

  var PRESETS = {
    classic45: {
      label: '标准 45 分钟 × 11 节',
      periods: DEFAULT_PERIODS
    },
    minute50: {
      label: '50 分钟 × 10 节',
      periods: [
        { n: 1, start: '08:00', end: '08:50' }, { n: 2, start: '09:00', end: '09:50' },
        { n: 3, start: '10:10', end: '11:00' }, { n: 4, start: '11:10', end: '12:00' },
        { n: 5, start: '14:00', end: '14:50' }, { n: 6, start: '15:00', end: '15:50' },
        { n: 7, start: '16:10', end: '17:00' }, { n: 8, start: '17:10', end: '18:00' },
        { n: 9, start: '19:00', end: '19:50' }, { n: 10, start: '20:00', end: '20:50' }
      ]
    },
    big2: {
      label: '两节连排 90 分钟 × 5 大节',
      periods: [
        { n: 1, start: '08:00', end: '08:50' }, { n: 2, start: '08:50', end: '09:40' },
        { n: 3, start: '10:00', end: '10:50' }, { n: 4, start: '10:50', end: '11:40' },
        { n: 5, start: '14:00', end: '14:50' }, { n: 6, start: '14:50', end: '15:40' },
        { n: 7, start: '16:00', end: '16:50' }, { n: 8, start: '16:50', end: '17:40' },
        { n: 9, start: '19:00', end: '19:50' }, { n: 10, start: '19:50', end: '20:40' }
      ]
    }
  };

  P.DEFAULT_PERIODS = DEFAULT_PERIODS;
  P.PRESETS = PRESETS;

  function norm(s) { return util.normalize(s); }

  /* ---------- 周次解析 ---------- */
  // 返回 { weeks:[...原始范围展开前], parity:'odd'|'even'|null, found:boolean, text:匹配到的原文 }
  P.parseWeeks = function (text) {
    var res = { ranges: [], parity: null, found: false, text: '' };
    var s = norm(text);
    if (!s) return res;

    var re = /(\d{1,2}(?:\s*[-~－—至]\s*\d{1,2})?(?:\s*[,，、]\s*\d{1,2}(?:\s*[-~－—至]\s*\d{1,2})?)*)\s*周/g;
    var m;
    var matched = '';
    while ((m = re.exec(s)) !== null) {
      matched += (matched ? ',' : '') + m[1];
      res.found = true;
    }
    if (!res.found) {
      // 没有"周"字，尝试 "第1-16" 这类写法
      var m2 = /第\s*(\d{1,2}(?:\s*[-~－—至]\s*\d{1,2})?)/.exec(s);
      if (m2) { matched = m2[1]; res.found = true; }
    }
    if (!res.found) return res;

    var parts = matched.split(/[,，、]/);
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i].replace(/\s/g, '');
      if (!seg) continue;
      var r = /^(\d{1,2})(?:\s*[-~－—至]\s*(\d{1,2}))?$/.exec(seg.replace(/\s/g, ''));
      if (!r) continue;
      var a = parseInt(r[1], 10);
      var b = r[2] ? parseInt(r[2], 10) : a;
      if (isNaN(a) || isNaN(b) || a < 1) continue;
      if (b < a) { var t = a; a = b; b = t; }
      res.ranges.push([a, Math.min(b, util.maxWeek)]);
    }

    if (/单周|奇数周|\(单\)|（单）|\[单\]/.test(s)) res.parity = 'odd';
    else if (/双周|偶数周|\(双\)|（双）|\[双\]/.test(s)) res.parity = 'even';

    res.text = matched;
    return res;
  };

  P.weekList = function (weekInfo) {
    if (!weekInfo || !weekInfo.found || !weekInfo.ranges.length) return [];
    var set = [];
    for (var i = 0; i < weekInfo.ranges.length; i++) {
      for (var w = weekInfo.ranges[i][0]; w <= weekInfo.ranges[i][1]; w++) {
        if (set.indexOf(w) === -1) set.push(w);
      }
    }
    return util.expandWeeks(set, weekInfo.parity);
  };

  /* ---------- 星期解析 ---------- */
  var DAY_ANCHOR_RE = /(?:周|星期)\s*[一二三四五六日天1-7]|mon|tue(?:s)?|wed|thu(?:r|rs)?|fri|sat(?:ur)?|sun/i;

  P.parseDay = function (chunk) {
    var s = norm(chunk);
    var m = /(?:周|星期)\s*([一二三四五六日天1-7])/.exec(s);
    if (m) return CN_DAY[m[1]] || null;
    var m2 = /\b(mon|tue(?:s)?|wed|thu(?:r|rs)?|fri|sat(?:ur)?|sun)\b/i.exec(s);
    if (m2) return EN_DAY[m2[1].toLowerCase()] || null;
    return null;
  };

  /* ---------- 节次解析 ---------- */
  P.parsePeriods = function (chunk) {
    var s = norm(chunk);
    var rangeRe = /第?\s*(\d{1,2})\s*(?:[-~－—,，、至]|\s)\s*(\d{1,2})\s*节/;
    var m = rangeRe.exec(s);
    if (m) {
      var a = parseInt(m[1], 10);
      var b = parseInt(m[2], 10);
      if (!isNaN(a) && !isNaN(b)) return { start: Math.min(a, b), end: Math.max(a, b) };
    }
    var singleRe = /第?\s*(\d{1,2})\s*节/;
    var m2 = singleRe.exec(s);
    if (m2) {
      var n = parseInt(m2[1], 10);
      if (!isNaN(n)) return { start: n, end: n };
    }
    return null;
  };

  /* ---------- 具体时刻解析 ---------- */
  P.parseClock = function (chunk) {
    var s = norm(chunk);
    var re = /(\d{1,2})\s*[:：]\s*(\d{2})\s*[-~－—至到]\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
    var m = re.exec(s);
    if (!m) return null;
    var a = util.hhmmToMinutes(m[1] + ':' + m[2]);
    var b = util.hhmmToMinutes(m[3] + ':' + m[4]);
    if (a < 0 || b < 0) return null;
    if (b < a) { var t = a; a = b; b = t; }
    return { start: a, end: b };
  };

  /* ---------- 节次 → 时刻 ---------- */
  P.periodToClock = function (periods, ps, pe) {
    if (!periods || !periods.length) return null;
    var start = null;
    var end = null;
    for (var i = 0; i < periods.length; i++) {
      if (periods[i].n === ps) start = util.hhmmToMinutes(periods[i].start);
      if (periods[i].n === pe) end = util.hhmmToMinutes(periods[i].end);
    }
    if (start < 0) start = null;
    if (end < 0) end = null;
    if (start == null || end == null) return null;
    return { start: start, end: end };
  };

  /* ---------- 切分多段 ---------- */
  function splitChunks(text) {
    var raw = norm(text);
    if (!raw) return [];
    var parts = raw.split(/[;；|｜\n\r]+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      // 若一段内出现多个"星期锚点"，按锚点再切
      var idx = [];
      var re = new RegExp(DAY_ANCHOR_RE.source, 'gi');
      var m;
      while ((m = re.exec(p)) !== null) {
        idx.push(m.index);
        if (m.index === re.lastIndex) re.lastIndex++;
      }
      if (idx.length <= 1) { out.push(p); continue; }
      for (var j = 0; j < idx.length; j++) {
        var end = (j + 1 < idx.length) ? idx[j + 1] : p.length;
        var seg = p.slice(idx[j], end).trim();
        if (seg) out.push(seg);
      }
    }
    return out;
  }

  /* ---------- 主入口 ----------
   * timeText : 含星期/节次/时刻的文本
   * weekText : 单独的"上课周次"列文本（可为空）
   * periods  : 节次时间表
   * 返回 session 数组
   */
  P.parseSessions = function (timeText, weekText, periods) {
    var chunks = splitChunks(timeText);
    if (!chunks.length) chunks = [norm(timeText)];
    var globalWeek = P.parseWeeks(weekText || '');
    var table = periods && periods.length ? periods : DEFAULT_PERIODS;
    var sessions = [];

    for (var i = 0; i < chunks.length; i++) {
      var chunk = chunks[i];
      var day = P.parseDay(chunk);
      if (day == null) {
        // 该段可能是紧邻上下文的延续，尝试继承上一段的星期
        if (sessions.length) day = sessions[sessions.length - 1].dayOfWeek;
      }

      var weekInfo = P.parseWeeks(chunk);
      var weeks;
      var parity = null;
      if (weekInfo.found && weekInfo.ranges.length) {
        weeks = P.weekList(weekInfo);
        parity = weekInfo.parity;
      } else if (globalWeek.found && globalWeek.ranges.length) {
        weeks = P.weekList(globalWeek);
        parity = globalWeek.parity;
      } else {
        weeks = []; // 未知周次
      }

      var per = P.parsePeriods(chunk);
      var clock = P.parseClock(chunk);
      if (!clock && per) clock = P.periodToClock(table, per.start, per.end);

      sessions.push({
        dayOfWeek: day || null,
        weeks: weeks,
        parity: parity,
        weeksKnown: weeks.length > 0,
        periodStart: per ? per.start : null,
        periodEnd: per ? per.end : null,
        timeStart: clock ? clock.start : null,
        timeEnd: clock ? clock.end : null,
        timeKnown: !!clock,
        raw: chunk
      });
    }
    return sessions.filter(function (s) {
      return s.dayOfWeek || s.periodStart || s.timeKnown || s.raw;
    });
  };

  /* 检测文本是否"像"上课时间 */
  P.looksLikeTime = function (text) {
    var s = norm(text);
    if (!s) return 0;
    var score = 0;
    if (DAY_ANCHOR_RE.test(s)) score += 2;
    if (/\d{1,2}\s*节/.test(s)) score += 2;
    if (/\d{1,2}\s*[:：]\s*\d{2}/.test(s)) score += 2;
    if (/\d{1,2}\s*[-~－—至]\s*\d{1,2}\s*周/.test(s)) score += 1;
    return score;
  };

  /* ---------- 自由文本 → 课程对象（用于粘贴导入 / 手动兜底） ---------- */
  var LOC_HINT = /(教|楼|馆|场|室|厅|中心|实验室|[A-Za-z]{1,3}\s*-?\s*\d{2,4})/;

  // 字段猜测：把一行文本拆成若干 token，按特征归位
  P.parseLineToCourse = function (line, periods) {
    var raw = norm(line);
    if (!raw) return null;

    // 优先按制表符/多空格/竖线分列（从 Excel 或网页表格复制）
    var cols = raw.indexOf('\t') >= 0
      ? raw.split(/\t+/)
      : (raw.indexOf('|') >= 0 ? raw.split(/\s*\|\s*/) : raw.split(/\s{2,}/));
    cols = cols.map(function (c) { return c.trim(); }).filter(Boolean);
    if (cols.length === 1) cols = raw.split(/\s+/);

    var timeCol = '';
    var weekCol = '';
    var name = '';
    var teacher = '';
    var location = '';
    var credit = '';
    var rest = [];

    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      var score = P.looksLikeTime(c);
      if (score >= 2) {
        if (/周/.test(c) && !/(?:周|星期)\s*[一二三四五六日天1-7]/i.test(c) && !/\d{1,2}\s*节/.test(c)) {
          weekCol += (weekCol ? ' ' : '') + c;
        } else {
          timeCol += (timeCol ? ';' : '') + c;
        }
        continue;
      }
      rest.push(c);
    }

    for (var j = 0; j < rest.length; j++) {
      var t = rest[j];
      if (!name && !/^[\d.]+$/.test(t) && !LOC_HINT.test(t) && t.length >= 2) {
        // 常见顺序：课程名在最前
        name = t;
        continue;
      }
      if (!location && LOC_HINT.test(t)) { location = t; continue; }
      if (!credit && /^\d(\.\d)?$/.test(t)) { credit = t; continue; }
      if (!teacher && /^[一-龥]{2,4}$/.test(t)) { teacher = t; continue; }
      if (!location) location = t;
    }

    if (!timeCol) return null;

    var sessions = P.parseSessions(timeCol, weekCol, periods || DEFAULT_PERIODS);
    if (!sessions.length) return null;

    return {
      name: name || rest[0] || '未命名课程',
      teacher: teacher,
      location: location,
      credit: credit,
      sessions: sessions,
      raw: raw
    };
  };

  /* 整段文本（可能多行）→ 课程数组 */
  P.parseBulkText = function (text, periods) {
    var lines = String(text || '').split(/[\r\n]+/);
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var l = norm(lines[i]);
      if (!l) continue;
      var c = P.parseLineToCourse(l, periods);
      if (c) out.push(c);
    }
    return out;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
