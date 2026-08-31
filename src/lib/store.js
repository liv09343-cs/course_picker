/* 统一存储层（chrome.storage.local 的 Promise 封装）
 * 依赖：CPA.util, CPA.time
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var T = CPA.time;
  var Store = (CPA.store = {});

  var KEYS = {
    mySchedule: 'cpa_mySchedule',
    scraped: 'cpa_scraped',
    cart: 'cpa_cart',
    settings: 'cpa_settings',
    mappings: 'cpa_mappings'
  };
  Store.KEYS = KEYS;

  var hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  function read(key, fallback) {
    if (!hasChrome) return Promise.resolve(fallback);
    return new Promise(function (resolve) {
      chrome.storage.local.get([key], function (obj) {
        var v = obj && obj[key];
        resolve(v === undefined || v === null ? fallback : v);
      });
    });
  }

  function write(key, value) {
    if (!hasChrome) return Promise.resolve();
    var payload = {};
    payload[key] = value;
    return new Promise(function (resolve) {
      chrome.storage.local.set(payload, function () { resolve(); });
    });
  }

  Store.defaultSettings = function () {
    return {
      periodPreset: 'classic45',
      periodTable: T.PRESETS.classic45.periods.map(function (p) { return { n: p.n, start: p.start, end: p.end }; }),
      semesterStart: '',
      weekCount: 20,
      autoDetectOnLoad: false,
      showWeekend: true,
      hideUnmatched: true,
      hideConflict: false,
      hideWarn: false,
      ocr: {
        provider: 'none',   // none | local | cloud
        endpoint: '',
        apiKey: '',
        extraHeaders: ''
      }
    };
  };

  /* ---------- 设置 ---------- */
  Store.getSettings = function () {
    return read(KEYS.settings, null).then(function (s) {
      if (!s) return Store.defaultSettings();
      var d = Store.defaultSettings();
      for (var k in d) if (!Object.prototype.hasOwnProperty.call(s, k)) s[k] = d[k];
      if (!s.periodTable || !s.periodTable.length) s.periodTable = d.periodTable;
      return s;
    });
  };
  Store.setSettings = function (s) { return write(KEYS.settings, s); };

  /* ---------- 我的课表 ---------- */
  Store.getMySchedule = function () { return read(KEYS.mySchedule, []); };
  Store.setMySchedule = function (list) { return write(KEYS.mySchedule, list || []); };
  Store.addMyCourses = function (courses) {
    return Store.getMySchedule().then(function (list) {
      // 仅对「完全相同」的课程去重（名称+代码+序号+地点+时间 一致才算同一节课），
      // 避免把同名但时间不同的另一节课（如相邻节次的不同教学班）误判为已存在而丢弃。
      var seen = {};
      list.forEach(function (c) { seen[courseFingerprint(c)] = true; });
      var added = 0;
      (courses || []).forEach(function (c) {
        var fp = courseFingerprint(c);
        if (seen[fp]) return;
        seen[fp] = true;
        list.push(c);
        added++;
      });
      return Store.setMySchedule(list).then(function () {
        return { list: list, added: added, total: list.length };
      });
    });
  };
  Store.removeMyCourse = function (id) {
    return Store.getMySchedule().then(function (list) {
      var next = list.filter(function (c) { return c.id !== id; });
      return Store.setMySchedule(next).then(function () { return next; });
    });
  };
  Store.clearMySchedule = function () { return write(KEYS.mySchedule, []); };

  /* ---------- 抓取结果 ---------- */
  Store.getScraped = function () { return read(KEYS.scraped, []); };
  Store.setScraped = function (list) { return write(KEYS.scraped, list || []); };
  Store.removeScraped = function (id) {
    return Store.getScraped().then(function (list) {
      var next = (list || []).filter(function (c) { return c.id !== id; });
      return Store.setScraped(next).then(function () { return next; });
    });
  };
  Store.clearScraped = function () { return write(KEYS.scraped, []); };

  // 计算课程指纹，用于跨页抓取去重（同课程只保留一条）
  function courseFingerprint(c) {
    var sess = (c.sessions || []).slice().sort(function (a, b) {
      return (a.dayOfWeek || 0) - (b.dayOfWeek || 0) ||
        (a.periodStart || a.timeStart || 0) - (b.periodStart || b.timeStart || 0);
    }).map(function (s) {
      return [s.dayOfWeek || '?', s.periodStart || '?', s.periodEnd || '?',
        s.timeStart || '?', s.timeEnd || '?', util.formatWeeks(s.weeks || []),
        s.parity || ''].join('|');
    }).join(';');
    return [util.normalize(c.name), util.normalize(c.code), util.normalize(c.serial),
      util.normalize(c.location), util.normalize(c.teacher), sess].join('##');
  }
  Store.courseFingerprint = courseFingerprint;

  // 累加式保存：把新抓取结果合并进已有列表，按指纹去重，避免重复
  // 返回 { added, total, existing } —— existing 为本次被判定为重复而跳过的条数
  Store.addScraped = function (newList) {
    return Store.getScraped().then(function (list) {
      var seen = {};
      (list || []).forEach(function (c) { seen[courseFingerprint(c)] = true; });
      var added = 0, existing = 0;
      (newList || []).forEach(function (c) {
        var fp = courseFingerprint(c);
        if (seen[fp]) { existing++; return; }
        seen[fp] = true;
        list.push(c);
        added++;
      });
      return write(KEYS.scraped, list).then(function () {
        return { added: added, existing: existing, total: list.length };
      });
    });
  };

  /* ---------- 选课单 ---------- */
  Store.getCart = function () { return read(KEYS.cart, []); };
  Store.setCart = function (list) { return write(KEYS.cart, list || []); };
  Store.addToCart = function (course) {
    return Store.getCart().then(function (list) {
      var exists = list.some(function (c) { return c.id === course.id; });
      if (!exists) list.push(course);
      return Store.setCart(list).then(function () { return list; });
    });
  };
  Store.removeFromCart = function (id) {
    return Store.getCart().then(function (list) {
      return Store.setCart(list.filter(function (c) { return c.id !== id; })).then(function () { return list; });
    });
  };
  Store.clearCart = function () { return write(KEYS.cart, []); };

  /* ---------- 列映射规则 ---------- */
  Store.getMappings = function () { return read(KEYS.mappings, {}); };
  Store.saveMapping = function (hostKey, mapping) {
    return Store.getMappings().then(function (m) {
      m[hostKey] = mapping;
      return write(KEYS.mappings, m);
    });
  };
  Store.removeMapping = function (hostKey) {
    return Store.getMappings().then(function (m) {
      delete m[hostKey];
      return write(KEYS.mappings, m);
    });
  };

  Store.exportAll = function () {
    return Promise.all([
      Store.getMySchedule(),
      Store.getScraped(),
      Store.getCart(),
      Store.getSettings(),
      Store.getMappings()
    ]).then(function (r) {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        mySchedule: r[0],
        scraped: r[1],
        cart: r[2],
        settings: r[3],
        mappings: r[4]
      };
    });
  };

  Store.importAll = function (data) {
    if (!data) return Promise.reject(new Error('数据为空'));
    return Promise.all([
      write(KEYS.mySchedule, data.mySchedule || []),
      write(KEYS.scraped, data.scraped || []),
      write(KEYS.cart, data.cart || []),
      write(KEYS.mappings, data.mappings || {})
    ]).then(function () {
      if (data.settings) return write(KEYS.settings, data.settings);
    });
  };

  Store.hostKey = function (url) {
    try {
      var u = new URL(url);
      return u.host + u.pathname.replace(/\/\d+\/?$/, '/');
    } catch (e) {
      return String(url || 'unknown');
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
