/* ICS 日历文件解析 → 课程对象
 * 依赖：CPA.util
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var I = (CPA.ics = {});

  var BYDAY_MAP = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };

  function unfold(text) {
    // RFC5545 折行：以空格或制表符开头的行续接上一行
    var lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    var out = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (/^[ \t]/.test(l) && out.length) out[out.length - 1] += l.slice(1);
      else out.push(l);
    }
    return out;
  }

  function unescapeValue(v) {
    return String(v || '')
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  }

  function splitProp(line) {
    var idx = line.indexOf(':');
    if (idx < 0) return null;
    var left = line.slice(0, idx);
    var value = line.slice(idx + 1);
    var semi = left.indexOf(';');
    var name = (semi < 0 ? left : left.slice(0, semi)).trim().toUpperCase();
    var params = {};
    if (semi >= 0) {
      var ps = left.slice(semi + 1).split(';');
      for (var i = 0; i < ps.length; i++) {
        var kv = ps[i].split('=');
        if (kv.length >= 2) params[kv[0].trim().toUpperCase()] = kv.slice(1).join('=').trim();
      }
    }
    return { name: name, params: params, value: value };
  }

  // "20260907T080000" / "20260907T080000Z" / "20260907"
  function parseDate(v) {
    if (!v) return null;
    var m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(v.trim().toUpperCase());
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var h = m[4] ? +m[4] : 0, mi = m[5] ? +m[5] : 0, s = m[6] ? +m[6] : 0;
    var utc = !!m[7];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    var dt = utc ? new Date(Date.UTC(y, mo - 1, d, h, mi, s)) : new Date(y, mo - 1, d, h, mi, s);
    return { date: dt, utc: utc, hasTime: !!m[4] };
  }

  function dateKey(dt, utc) {
    return utc
      ? dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate()
      : dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate();
  }

  function timeKey(dt, utc) {
    return utc
      ? dt.getUTCHours() * 100 + dt.getUTCMinutes()
      : dt.getHours() * 100 + dt.getMinutes();
  }

  // 周一=1 ... 周日=7
  function weekdayOf(dt, utc) {
    var g = utc ? dt.getUTCDay() : dt.getDay();
    return g === 0 ? 7 : g;
  }

  function addDays(dt, n) {
    var d = new Date(dt.getTime());
    d.setDate(d.getDate() + n);
    return d;
  }

  function parseRRule(v) {
    var r = { freq: '', interval: 1, count: 0, until: null, byday: [] };
    var parts = String(v || '').split(';');
    for (var i = 0; i < parts.length; i++) {
      var kv = parts[i].split('=');
      if (kv.length < 2) continue;
      var k = kv[0].trim().toUpperCase();
      var val = kv.slice(1).join('=').trim();
      if (k === 'FREQ') r.freq = val.toUpperCase();
      else if (k === 'INTERVAL') r.interval = Math.max(1, parseInt(val, 10) || 1);
      else if (k === 'COUNT') r.count = Math.max(0, parseInt(val, 10) || 0);
      else if (k === 'UNTIL') r.until = parseDate(val);
      else if (k === 'BYDAY') {
        val.split(',').forEach(function (b) {
          var t = b.trim().toUpperCase();
          if (BYDAY_MAP[t]) r.byday.push(BYDAY_MAP[t]);
        });
      }
    }
    return r;
  }

  /* ---------- 主入口 ----------
   * text: ICS 文本
   * opts: { semesterStart: 'YYYY-MM-DD'（可选，用于换算教学周）, maxOccurrences: 60 }
   * 返回 { courses:[], skipped: number }
   */
  I.parse = function (text, opts) {
    opts = opts || {};
    var lines = unfold(text);
    var events = [];
    var cur = null;
    var i;

    for (i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.toUpperCase() === 'BEGIN:VEVENT') { cur = { props: [] }; continue; }
      if (line.toUpperCase() === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
      if (!cur) continue;
      var p = splitProp(line);
      if (p) cur.props.push(p);
    }

    var semesterStart = null;
    if (opts.semesterStart) {
      var sm = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(opts.semesterStart);
      if (sm) semesterStart = new Date(+sm[1], +sm[2] - 1, +sm[3], 0, 0, 0);
    }

    var courses = [];
    var skipped = 0;
    var maxOcc = opts.maxOccurrences || 60;

    for (i = 0; i < events.length; i++) {
      var ev = events[i];
      var get = function (name) {
        for (var k = 0; k < ev.props.length; k++) if (ev.props[k].name === name) return ev.props[k];
        return null;
      };
      var dtProp = get('DTSTART');
      var dtEndProp = get('DTEND');
      if (!dtProp) { skipped++; continue; }

      var start = parseDate(dtProp.value);
      if (!start) { skipped++; continue; }
      var end = dtEndProp ? parseDate(dtEndProp.value) : null;
      var rrule = get('RRULE') ? parseRRule(get('RRULE').value) : null;

      // 排除日期
      var exdates = {};
      for (var e = 0; e < ev.props.length; e++) {
        if (ev.props[e].name === 'EXDATE') {
          ev.props[e].value.split(',').forEach(function (x) {
            var d = parseDate(x);
            if (d) exdates[dateKey(d.date, d.utc)] = true;
          });
        }
      }

      // 收集每次出现的 (星期, 起始时刻, 结束时刻, 日期)
      var occ = [];
      var byday = (rrule && rrule.byday.length) ? rrule.byday : [weekdayOf(start.date, start.utc)];
      var interval = rrule ? rrule.interval : 1;
      var count = rrule && rrule.count ? rrule.count : 1;
      var untilKey = rrule && rrule.until ? dateKey(rrule.until.date, rrule.until.utc) : null;
      var step = (rrule && rrule.freq === 'DAILY') ? 1 : 7 * interval;

      var baseDate = start.date;
      var startDateKey = dateKey(start.date, start.utc);
      var guard = 0;
      var collected = 0;
      while (collected < count && guard < maxOcc) {
        // 从 baseDate 所在周起，逐周推进，展开该周内所有 byday
        var weekStart = addDays(baseDate, -((weekdayOf(baseDate, start.utc) - 1)));
        for (var b = 0; b < byday.length; b++) {
          if (collected >= count) break;
          var od = addDays(weekStart, byday[b] - 1);
          var ok = dateKey(od, start.utc);
          if (ok < startDateKey) continue; // 早于首次上课日，跳过
          if (untilKey && ok > untilKey) { guard = maxOcc; break; }
          if (exdates[ok]) continue;
          var h = start.hasTime ? timeKey(start.date, start.utc) : 0;
          var h2 = end ? timeKey(end.date, end.utc) : 0;
          occ.push({
            day: byday[b],
            startMin: start.hasTime ? Math.floor(h / 100) * 60 + (h % 100) : null,
            endMin: (end && end.hasTime) ? Math.floor(h2 / 100) * 60 + (h2 % 100) : null,
            date: od
          });
          collected++;
        }
        guard++;
        baseDate = addDays(baseDate, step);
      }

      if (!occ.length) { skipped++; continue; }

      // 按 (星期, 起止时刻) 归并成一个 session
      var groups = {};
      occ.forEach(function (o) {
        var key = o.day + '|' + o.startMin + '|' + o.endMin;
        if (!groups[key]) groups[key] = { day: o.day, startMin: o.startMin, endMin: o.endMin, dates: [] };
        groups[key].dates.push(o.date);
      });

      var sessions = [];
      var weekKnownAll = !!semesterStart;
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        var weeks = [];
        if (semesterStart) {
          g.dates.forEach(function (dt) {
            var diff = Math.floor((dt.getTime() - semesterStart.getTime()) / 86400000);
            var w = Math.floor(diff / 7) + 1;
            if (w >= 1 && w <= util.maxWeek && weeks.indexOf(w) === -1) weeks.push(w);
          });
          weeks.sort(function (a, b) { return a - b; });
        }
        var hasClock = g.startMin != null && g.endMin != null;
        sessions.push({
          dayOfWeek: g.day,
          weeks: weeks,
          weeksKnown: weeks.length > 0,
          parity: null,
          periodStart: null,
          periodEnd: null,
          timeStart: hasClock ? g.startMin : null,
          timeEnd: hasClock ? g.endMin : null,
          timeKnown: hasClock,
          raw: util.WEEKDAY_NAMES[g.day] + ' ' +
            (hasClock ? util.minutesToHhmm(g.startMin) + '-' + util.minutesToHhmm(g.endMin) : '') +
            (weeks.length ? ' 第' + util.formatWeeks(weeks) + '周' : '')
        });
      }
      if (!sessions.length) { skipped++; continue; }

      var summary = get('SUMMARY');
      var loc = get('LOCATION');
      var desc = get('DESCRIPTION');
      var name = unescapeValue(summary ? summary.value : '').split('\n')[0].trim();
      var descText = unescapeValue(desc ? desc.value : '');
      var teacher = '';
      var tm = /(?:教师|老师|任课教师)\s*[:：]?\s*([一-龥]{2,4})/.exec(descText);
      if (tm) teacher = tm[1];

      courses.push({
        name: name || '未命名课程',
        teacher: teacher,
        location: unescapeValue(loc ? loc.value : '').split('\n')[0].trim(),
        credit: '',
        sessions: sessions,
        source: 'ics',
        note: descText ? descText.slice(0, 120) : '',
        weekKnownAll: weekKnownAll
      });
    }

    return { courses: courses, skipped: skipped };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
