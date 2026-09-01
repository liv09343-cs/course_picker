/* 课程数据模型 + 冲突检测 + 课表网格
 * 依赖：CPA.util, CPA.time
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var T = CPA.time;
  var S = (CPA.schedule = {});

  var COLOR_POOL = [
    '#3b82f6', '#8b5cf6', '#ec4899', '#f97316',
    '#10b981', '#06b6d4', '#f59e0b', '#ef4444',
    '#6366f1', '#14b8a6'
  ];
  S.COLOR_POOL = COLOR_POOL;

  // 常见课程类型（抓取结果为其他值时会自动并入候选列表）
  S.CATEGORY_PRESETS = [
    '通识必修课', '通识选修课', '通识教育课',
    '专业必修课', '专业选修课', '专业核心课',
    '公共必修课', '公共选修课',
    '学科基础课', '实践环节', '体育课', '外语课', '思政课',
    '跨学科选修课', '创新创业课', '任选课', '限选课', '必修课', '选修课'
  ];

  // 提取去重后的课程类型（已有值排前面，预设补齐）
  S.collectCategories = function (courses) {
    var set = [];
    (courses || []).forEach(function (c) {
      var v = util.normalize(c.category);
      if (v && set.indexOf(v) === -1) set.push(v);
    });
    S.CATEGORY_PRESETS.forEach(function (p) {
      if (set.indexOf(p) === -1) set.push(p);
    });
    return set;
  };

  // 提取去重后的授课地点
  S.collectLocations = function (courses) {
    var set = [];
    (courses || []).forEach(function (c) {
      var v = util.normalize(c.location);
      if (v && set.indexOf(v) === -1) set.push(v);
    });
    return set.sort();
  };

  /* ---------- 归一化 ---------- */
  S.emptyCourse = function (extra) {
    var c = {
      id: util.uid('c'),
      name: '',
      teacher: '',
      location: '',
      credit: '',
      capacity: '',
      quota: '',
      remaining: '',
      selectedCount: '',
      category: '',
      note: '',
      code: '',
      serial: '',
      sessions: [],
      source: 'manual',
      color: COLOR_POOL[Math.floor(Math.random() * COLOR_POOL.length)],
      url: '',
      createdAt: Date.now()
    };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) c[k] = extra[k];
    return c;
  };

  // 字段里可能带"30/120"这类复合值，取第一个数字
  function num(v) {
    if (v == null) return null;
    var m = /-?\d+(\.\d+)?/.exec(String(v).replace(/,/g, ''));
    if (!m) return null;
    var n = parseFloat(m[0]);
    return isNaN(n) ? null : n;
  }
  S.numOf = num;

  // 把任意抓取/解析结果规整成标准课程对象
  S.normalizeCourse = function (raw, extra) {
    var c = S.emptyCourse(extra);
    if (!raw) return c;
    c.name = util.normalize(raw.name) || '未命名课程';
    c.teacher = util.normalize(raw.teacher || '');
    c.location = util.normalize(raw.location || '');
    c.credit = util.normalize(raw.credit || '');
    c.capacity = util.normalize(raw.capacity || '');
    c.quota = util.normalize(raw.quota || '');
    c.remaining = util.normalize(raw.remaining || '');
    c.selectedCount = util.normalize(raw.selectedCount || '');
    c.category = util.normalize(raw.category || '');
    c.note = util.normalize(raw.note || '');
    c.code = util.normalize(raw.code || '');
    c.serial = util.normalize(raw.serial || '');
    c.sessions = (raw.sessions || []).filter(function (s) {
      return s && (s.dayOfWeek || s.timeKnown || s.periodStart);
    }).map(function (s) {
      return {
        dayOfWeek: s.dayOfWeek || null,
        weeks: s.weeks || [],
        parity: s.parity || null,
        weeksKnown: !!s.weeksKnown,
        periodStart: s.periodStart == null ? null : s.periodStart,
        periodEnd: s.periodEnd == null ? null : s.periodEnd,
        timeStart: s.timeStart == null ? null : s.timeStart,
        timeEnd: s.timeEnd == null ? null : s.timeEnd,
        timeKnown: !!s.timeKnown,
        raw: s.raw || ''
      };
    });
    if (raw.source) c.source = raw.source;
    return c;
  };

  /* ---------- 展示用文本 ---------- */
  S.sessionLabel = function (s) {
    var d = s.dayOfWeek ? util.WEEKDAY_NAMES[s.dayOfWeek] : '待定';
    var t = '';
    if (s.timeKnown) t = util.minutesToHhmm(s.timeStart) + '-' + util.minutesToHhmm(s.timeEnd);
    else if (s.periodStart) t = s.periodStart === s.periodEnd ? ('第' + s.periodStart + '节') : ('第' + s.periodStart + '-' + s.periodEnd + '节');
    var w = s.weeksKnown ? util.formatWeeks(s.weeks) + '周' : '周次待定';
    if (s.parity === 'odd') w += '(单)';
    if (s.parity === 'even') w += '(双)';
    return d + ' ' + (t || '时间待定') + ' · ' + w;
  };

  S.courseTimeSummary = function (c) {
    if (!c.sessions || !c.sessions.length) return '未解析到上课时间';
    return c.sessions.map(S.sessionLabel).join('；');
  };

  /* ---------- 两个时间段的冲突判定 ---------- */
  // 返回 null（不冲突）或 { level:'conflict'|'warn', weeks:[...]|null, day, timeText }
  function compareSessions(a, b) {
    if (!a || !b) return null;

    // 1) 星期
    if (a.dayOfWeek && b.dayOfWeek && a.dayOfWeek !== b.dayOfWeek) return null;
    var dayUnknown = !a.dayOfWeek || !b.dayOfWeek;

    // 2) 时间重叠
    var timeOverlap = null;
    if (a.timeKnown && b.timeKnown) {
      timeOverlap = a.timeStart < b.timeEnd && b.timeStart < a.timeEnd;
    } else if (a.periodStart && b.periodStart) {
      timeOverlap = a.periodStart <= b.periodEnd && b.periodStart <= a.periodEnd;
    }
    if (timeOverlap === false) return null;
    var timeUnknown = timeOverlap === null;

    // 3) 周次交集
    var weeks = null;
    var weekUnknown = false;
    if (a.weeksKnown && b.weeksKnown) {
      weeks = util.intersect(a.weeks, b.weeks);
      if (!weeks.length) return null; // 上课周次完全错开
    } else {
      weekUnknown = true;
    }

    var timeText = (function () {
      var ta = a.timeKnown ? util.minutesToHhmm(a.timeStart) + '-' + util.minutesToHhmm(a.timeEnd)
        : (a.periodStart ? ('第' + a.periodStart + (a.periodEnd !== a.periodStart ? '-' + a.periodEnd : '') + '节') : '时间待定');
      var tb = b.timeKnown ? util.minutesToHhmm(b.timeStart) + '-' + util.minutesToHhmm(b.timeEnd)
        : (b.periodStart ? ('第' + b.periodStart + (b.periodEnd !== b.periodStart ? '-' + b.periodEnd : '') + '节') : '时间待定');
      return ta + ' ↔ ' + tb;
    })();

    var level = (timeUnknown || weekUnknown || dayUnknown) ? 'warn' : 'conflict';
    return {
      level: level,
      weeks: weeks,
      weekUnknown: weekUnknown,
      timeUnknown: timeUnknown,
      dayUnknown: dayUnknown,
      day: a.dayOfWeek || b.dayOfWeek || null,
      timeText: timeText,
      a: a,
      b: b
    };
  }
  S.compareSessions = compareSessions;

  /* ---------- 课程 vs 我的课表 ---------- */
  // 返回 { level, items:[ {myCourse, session, mySession, ...} ] }
  S.checkAgainstMySchedule = function (course, myCourses) {
    var result = { level: 'ok', items: [] };
    if (!course.sessions || !course.sessions.length) {
      result.level = 'unknown';
      return result;
    }
    var list = myCourses || [];
    for (var i = 0; i < list.length; i++) {
      var mine = list[i];
      for (var j = 0; j < (mine.sessions || []).length; j++) {
        for (var k = 0; k < course.sessions.length; k++) {
          var r = compareSessions(course.sessions[k], mine.sessions[j]);
          if (r) {
            r.myCourse = mine;
            r.session = course.sessions[k];
            r.mySession = mine.sessions[j];
            result.items.push(r);
          }
        }
      }
    }
    if (result.items.some(function (x) { return x.level === 'conflict'; })) result.level = 'conflict';
    else if (result.items.some(function (x) { return x.level === 'warn'; })) result.level = 'warn';
    else if (!result.items.length) result.level = 'ok';
    return result;
  };

  /* ---------- 多条件筛选 ---------- */
  /*
   * filter = {
   *   categories: [],       // 课程类型白名单，空数组 = 不限
   *   locations: [],        // 授课地点白名单（精确匹配），空 = 不限
   *   locationKeyword: '',  // 地点关键词，逗号/空格分隔，包含匹配
   *   capacityMin: null, capacityMax: null,
   *   quotaMin: null, quotaMax: null,
   *   creditMin: null, creditMax: null
   * }
   */
  S.emptyFilter = function () {
    return {
      categories: [],
      dbCategories: [],
      locations: [],
      locationKeyword: '',
      capacityMin: null, capacityMax: null,
      quotaMin: null, quotaMax: null,
      creditMin: null, creditMax: null
    };
  };

  S.isFilterActive = function (f) {
    if (!f) return false;
    return !!(f.categories && f.categories.length) ||
      !!(f.dbCategories && f.dbCategories.length) ||
      !!(f.locations && f.locations.length) ||
      !!util.normalize(f.locationKeyword) ||
      f.capacityMin != null || f.capacityMax != null ||
      f.quotaMin != null || f.quotaMax != null ||
      f.creditMin != null || f.creditMax != null;
  };

  function inRange(value, min, max) {
    var n = num(value);
    if (min != null && (n == null || n < min)) return false;
    if (max != null && (n == null || n > max)) return false;
    return true;
  }

  S.matchFilter = function (course, f) {
    if (!f || !S.isFilterActive(f)) return true;

    if (f.categories && f.categories.length) {
      var cat = util.normalize(course.category);
      if (!cat || f.categories.indexOf(cat) === -1) return false;
    }

    if (f.dbCategories && f.dbCategories.length) {
      var dbc = util.normalize(course.dbCategory);
      if (!dbc || f.dbCategories.indexOf(dbc) === -1) return false;
    }

    if (f.locations && f.locations.length) {
      var loc = util.normalize(course.location);
      if (!loc || f.locations.indexOf(loc) === -1) return false;
    }

    var kw = util.normalize(f.locationKeyword);
    if (kw) {
      var parts = kw.split(/[,，\s]+/).filter(Boolean);
      var locText = util.normalize(course.location || '');
      var hit = parts.some(function (p) { return locText.indexOf(p) !== -1; });
      if (!hit) return false;
    }

    if (!inRange(course.capacity, f.capacityMin, f.capacityMax)) return false;
    if (!inRange(course.quota, f.quotaMin, f.quotaMax)) return false;
    if (!inRange(course.credit, f.creditMin, f.creditMax)) return false;

    return true;
  };

  /* ---------- 选课单内部自冲突 ---------- */
  S.checkCartSelf = function (courses) {
    var out = [];
    for (var i = 0; i < courses.length; i++) {
      for (var j = i + 1; j < courses.length; j++) {
        var A = courses[i];
        var B = courses[j];
        for (var x = 0; x < (A.sessions || []).length; x++) {
          for (var y = 0; y < (B.sessions || []).length; y++) {
            var r = compareSessions(A.sessions[x], B.sessions[y]);
            if (r) {
              r.courseA = A;
              r.courseB = B;
              out.push(r);
            }
          }
        }
      }
    }
    return out;
  };

  S.LEVEL_TEXT = {
    ok: '无冲突',
    warn: '可能冲突',
    conflict: '时间冲突',
    unknown: '时间未解析'
  };

  S.LEVEL_ICON = { ok: '✅', warn: '⚠️', conflict: '❌', unknown: '❔' };

  /* ---------- 周课表网格 ---------- */
  // 返回 { periods:[1..n], rows:[ { period, days:{1:[items],...} } ] }
  S.buildGrid = function (courses, periodTable) {
    var table = periodTable && periodTable.length ? periodTable : T.DEFAULT_PERIODS;
    var maxP = 0;
    table.forEach(function (p) { if (p.n > maxP) maxP = p.n; });
    var usedPeriods = {};
    var rows = [];
    var i, d;

    // 归位规则：以"实际上课时刻"为准（时钟优先），其次回退到节次号。
    // 原因：抓取/解析得到的节次号可能来自与用户当前节次表不一致的编号体系
    // （例如当时用了一份较短/不同的节次表把 19:00-20:40 映射成了 7-8 节），
    // 若直接沿用节次号就会错位。改为用时钟时刻在"用户当前节次表"里重新定位，
    // 才能保证课程落在正确时间对应的行；仅当时钟无法落位时才回退到节次号。
    var slots = {};
    (courses || []).forEach(function (c) {
      (c.sessions || []).forEach(function (s) {
        var span = null;
        if (s.timeKnown) {
          span = locatePeriodByClock(table, s.timeStart, s.timeEnd);
        }
        if (!span && s.periodStart && s.periodEnd) {
          span = [s.periodStart, s.periodEnd];
        }
        if (!span) return;
        for (i = span[0]; i <= span[1]; i++) {
          if (!slots[i]) slots[i] = {};
          d = s.dayOfWeek || 0;
          if (!slots[i][d]) slots[i][d] = [];
          slots[i][d].push({ course: c, session: s, isHead: i === span[0], span: span });
          if (i > maxP) maxP = i;
        }
      });
    });

    for (i = 1; i <= maxP; i++) {
      var row = { period: i, time: '', days: {} };
      var tp = null;
      for (var t = 0; t < table.length; t++) if (table[t].n === i) tp = table[t];
      row.time = tp ? (tp.start + ' - ' + tp.end) : '';
      for (d = 1; d <= 7; d++) row.days[d] = slots[i] && slots[i][d] ? slots[i][d] : [];
      rows.push(row);
    }
    return { maxPeriod: maxP, rows: rows };
  };

  /* ---------- 课表网格 HTML ----------
   * 关键保证：一门课占据的每一个节次（含跨多节的中间节次）都必须渲染出该课程的色块，
   * 不能只在起始节次出现、后续节次留空。因此对每个 item（无论是否 head）都输出一个 .gb。
   * 这样冲突对照视图里「有课的时间」就一定都被对应课程的色块覆盖。
   */
  S.renderGridHtml = function (courses, opts) {
    opts = opts || {};
    var table = (opts.periodTable && opts.periodTable.length) ? opts.periodTable : T.DEFAULT_PERIODS;
    var g = S.buildGrid(courses, table);
    var showWeekend = opts.showWeekend !== false;
    var days = showWeekend ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5];
    var conflictSessions = opts.conflictSessions || [];
    var overlaySet = opts.overlaySet || {};

    // 关键：列数必须与下面实际渲染的「节次列 + 星期列」数量一致，
    // 否则 CSS Grid 会按固定 8 列自动排布，导致周末隐藏时每门课都错位到错误的列。
    var html = '<div class="grid" style="grid-template-columns:74px repeat(' + days.length
      + ',minmax(96px,1fr));min-width:' + (74 + days.length * 100) + 'px">';
    html += '<div class="gh">节次</div>';
    days.forEach(function (d) { html += '<div class="gh">' + util.escapeHtml(util.WEEKDAY_NAMES[d]) + '</div>'; });

    g.rows.forEach(function (row) {
      html += '<div class="gt"><b>' + row.period + '</b><span>' + row.time.replace(' - ', '<br>') + '</span></div>';
      days.forEach(function (d) {
        var items = row.days[d] || [];
        html += '<div class="gc' + (d >= 6 ? ' we' : '') + '">';
        items.forEach(function (it) {
          var c = it.course;
          var isConf = conflictSessions.indexOf(it.session) !== -1;
          var isOv = !!overlaySet[c.id];
          var isCont = !it.isHead;
          var isMy = !!c._my;
          var title = c.name + ' ' + S.sessionLabel(it.session) + (c.location ? ' @' + c.location : '');
          var inner;
          if (isCont) {
            // 跨多节的中间节次：保持同色覆盖，仅显示课程名以表明延续
            inner = '<span class="gn">' + util.escapeHtml(c.name) + '</span>';
          } else {
            var sub = c.location || (it.session.timeKnown
              ? util.minutesToHhmm(it.session.timeStart)
              : '第' + it.span[0] + '-' + it.span[1] + '节');
            inner = '<span class="gn">' + util.escapeHtml(c.name) + '</span>'
              + '<span class="gl">' + util.escapeHtml(sub) + '</span>';
          }
          html += '<div class="gb' + (isConf ? ' conf' : '') + (isOv ? ' ov' : '') + (isCont ? ' cont' : '') + (isMy ? ' myc' : '') + '"'
            + ' style="background:' + (isMy ? '#e2e8f0' : util.escapeHtml(c.color || '#3b82f6')) + '" title="' + util.escapeHtml(title) + '">'
            + inner + '</div>';
        });
        html += '</div>';
      });
    });
    html += '</div>';
    return html;
  };

  function locatePeriodByClock(table, start, end) {
    var s = null;
    var e = null;
    for (var i = 0; i < table.length; i++) {
      var a = util.hhmmToMinutes(table[i].start);
      var b = util.hhmmToMinutes(table[i].end);
      if (a < 0 || b < 0) continue;
      if (start < b && a < end) {
        if (s == null) s = table[i].n;
        e = table[i].n;
      }
    }
    return s == null ? null : [s, e];
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
