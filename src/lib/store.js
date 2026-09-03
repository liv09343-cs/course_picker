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
    pendingJwxt: 'cpa_pendingJwxt',
    settings: 'cpa_settings',
    mappings: 'cpa_mappings',
    courseDb: 'cpa_courseDb'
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

  /* ---------- 我的课表（多份可切换） ----------
   * 存储结构 v2：{ activeId: string, schedules: [ { id, name, courses: [...] } ] }
   * 兼容 v1：若读到的仍是扁平数组（旧数据），自动迁移为单份「我的课表」。
   */
  function defaultSchedules() {
    return { activeId: 'sch_default', schedules: [{ id: 'sch_default', name: '我的课表', courses: [] }] };
  }
  function findSchedule(s, id) {
    for (var i = 0; i < s.schedules.length; i++) if (s.schedules[i].id === id) return s.schedules[i];
    return null;
  }
  function activeSchedule(s) { return findSchedule(s, s.activeId) || s.schedules[0]; }

  Store.getSchedules = function () {
    return read(KEYS.mySchedule, null).then(function (v) {
      if (!v) return defaultSchedules();
      if (Array.isArray(v)) {
        // v1 迁移：旧扁平数组 → 单份课表
        return { activeId: 'sch_default', schedules: [{ id: 'sch_default', name: '我的课表', courses: v }] };
      }
      return v;
    });
  };
  Store.setSchedules = function (obj) { return write(KEYS.mySchedule, obj); };

  // 兼容旧调用：返回当前激活课表的课程数组
  Store.getMySchedule = function () {
    return Store.getSchedules().then(function (s) { return activeSchedule(s).courses; });
  };
  Store.setMySchedule = function (list) {
    return Store.getSchedules().then(function (s) {
      activeSchedule(s).courses = list || [];
      return Store.setSchedules(s);
    });
  };

  Store.addMyCourses = function (courses) {
    return Store.getSchedules().then(function (s) {
      var act = activeSchedule(s);
      // 仅对「完全相同」的课程去重（名称+代码+序号+地点+时间 一致才算同一节课），
      // 避免把同名但时间不同的另一节课（如相邻节次的不同教学班）误判为已存在而丢弃。
      var seen = {};
      act.courses.forEach(function (c) { seen[courseFingerprint(c)] = true; });
      var added = 0;
      (courses || []).forEach(function (c) {
        var fp = courseFingerprint(c);
        if (seen[fp]) return;
        seen[fp] = true;
        act.courses.push(c);
        added++;
      });
      return Store.setSchedules(s).then(function () {
        return { list: act.courses, added: added, total: act.courses.length };
      });
    });
  };
  Store.removeMyCourse = function (id) {
    return Store.getSchedules().then(function (s) {
      var act = activeSchedule(s);
      act.courses = act.courses.filter(function (c) { return c.id !== id; });
      return Store.setSchedules(s).then(function () { return act.courses; });
    });
  };
  Store.clearMySchedule = function () {
    return Store.getSchedules().then(function (s) {
      activeSchedule(s).courses = [];
      return Store.setSchedules(s);
    });
  };

  /* 多份课表管理 */
  Store.createSchedule = function (name) {
    return Store.getSchedules().then(function (s) {
      var id = 'sch_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      s.schedules.push({ id: id, name: name || ('课表' + (s.schedules.length + 1)), courses: [] });
      return Store.setSchedules(s).then(function () { return { id: id, schedules: s.schedules }; });
    });
  };
  Store.renameSchedule = function (id, name) {
    return Store.getSchedules().then(function (s) {
      var sch = findSchedule(s, id);
      if (sch && name) sch.name = name;
      return Store.setSchedules(s);
    });
  };
  Store.deleteSchedule = function (id) {
    return Store.getSchedules().then(function (s) {
      if (s.schedules.length <= 1) return Promise.reject(new Error('至少保留一份课表'));
      s.schedules = s.schedules.filter(function (x) { return x.id !== id; });
      if (s.activeId === id) s.activeId = s.schedules[0].id;
      return Store.setSchedules(s);
    });
  };
  Store.switchSchedule = function (id) {
    return Store.getSchedules().then(function (s) {
      if (findSchedule(s, id)) s.activeId = id;
      return Store.setSchedules(s);
    });
  };
  Store.getActiveMeta = function () {
    return Store.getSchedules().then(function (s) {
      var a = activeSchedule(s);
      return { id: a.id, name: a.name };
    });
  };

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

  /* ---------- 选课单（多份可切换，与 mySchedule 同构） ----------
   * 存储结构：{ activeId, carts: [ { id, name, courses: [...] } ] }
   * 兼容 v1：若读到的仍是扁平数组（旧数据），自动迁移为单份「选课单」。
   */
  function defaultCarts() {
    return { activeId: 'cart_default', carts: [{ id: 'cart_default', name: '选课单', courses: [] }] };
  }
  function findCart(c, id) {
    for (var i = 0; i < c.carts.length; i++) if (c.carts[i].id === id) return c.carts[i];
    return null;
  }
  function activeCart(c) { return findCart(c, c.activeId) || c.carts[0]; }
  function activeCartCourses(c) {
    var a = activeCart(c);
    return a ? (a.courses || []) : [];
  }

  Store.getCarts = function () {
    return read(KEYS.cart, null).then(function (v) {
      if (!v) return defaultCarts();
      if (Array.isArray(v)) {
        // v1 迁移：旧扁平数组 → 单份选课单
        return { activeId: 'cart_default', carts: [{ id: 'cart_default', name: '选课单', courses: v }] };
      }
      return v;
    });
  };
  Store.setCarts = function (obj) { return write(KEYS.cart, obj); };

  // 兼容旧调用：返回当前激活选课单的课程数组（供 popup 统计、inCart 判断等）
  Store.getCart = function () {
    return Store.getCarts().then(function (c) { return activeCartCourses(c); });
  };
  Store.setCart = function (list) {
    return Store.getCarts().then(function (c) { activeCart(c).courses = list || []; return Store.setCarts(c); });
  };

  Store.getActiveCart = function () {
    return Store.getCarts().then(function (c) { var a = activeCart(c); return { id: a.id, name: a.name }; });
  };

  Store.addToCart = function (course) {
    return Store.getCarts().then(function (c) {
      var act = activeCart(c);
      if (!act.courses) act.courses = [];
      var exists = act.courses.some(function (x) { return x.id === course.id; });
      if (!exists) act.courses.push(course);
      return Store.setCarts(c).then(function () { return act.courses; });
    });
  };
  Store.removeFromCart = function (id) {
    return Store.getCarts().then(function (c) {
      var act = activeCart(c);
      if (!act.courses) act.courses = [];
      act.courses = act.courses.filter(function (x) { return x.id !== id; });
      return Store.setCarts(c).then(function () { return act.courses; });
    });
  };
  Store.clearCart = function () {
    return Store.getCarts().then(function (c) { activeCart(c).courses = []; return Store.setCarts(c); });
  };

  /* 多份管理 */
  Store.createCart = function (name) {
    return Store.getCarts().then(function (c) {
      var id = 'cart_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      c.carts.push({ id: id, name: name || ('选课单' + (c.carts.length + 1)), courses: [] });
      return Store.setCarts(c).then(function () { return { id: id, carts: c.carts }; });
    });
  };
  Store.renameCart = function (id, name) {
    return Store.getCarts().then(function (c) {
      var x = findCart(c, id);
      if (x && name) x.name = name;
      return Store.setCarts(c);
    });
  };
  Store.deleteCart = function (id) {
    return Store.getCarts().then(function (c) {
      if (c.carts.length <= 1) return Promise.reject(new Error('至少保留一份选课单'));
      c.carts = c.carts.filter(function (x) { return x.id !== id; });
      if (c.activeId === id) c.activeId = c.carts[0].id;
      return Store.setCarts(c);
    });
  };
  Store.switchCart = function (id) {
    return Store.getCarts().then(function (c) {
      if (findCart(c, id)) c.activeId = id;
      return Store.setCarts(c);
    });
  };
  Store.getActiveCartMeta = function () {
    return Store.getCarts().then(function (c) { var a = activeCart(c); return { id: a.id, name: a.name }; });
  };

  /* ---------- 教务系统抓取暂存（popup → page 传递） ---------- */
  Store.getPendingJwxt = function () { return read(KEYS.pendingJwxt, null); };
  Store.setPendingJwxt = function (v) { return write(KEYS.pendingJwxt, v); };
  Store.clearPendingJwxt = function () { return write(KEYS.pendingJwxt, null); };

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

  /* ---------- 课程分类库（多份命名） ----------
   * 存储结构：{ activeId, databases:[ { id, name, source, importedAt, entries:[{code,name,category}] } ] }
   * 兼容旧格式：若读到的仍是单份对象（含 entries 数组），自动迁移为单份「分类库」。
   */
  function defaultCourseDb() {
    return { activeId: 'db_default', databases: [{ id: 'db_default', name: '分类库', source: '', importedAt: '', entries: [] }] };
  }
  function findDb(s, id) {
    for (var i = 0; i < s.databases.length; i++) if (s.databases[i].id === id) return s.databases[i];
    return null;
  }
  function activeDb(s) { return findDb(s, s.activeId) || s.databases[0]; }

  Store.getCourseDb = function () {
    return read(KEYS.courseDb, null).then(function (v) {
      if (!v) return defaultCourseDb();
      if (Array.isArray(v.databases)) return v;
      // 旧格式：单份对象 {entries,source,importedAt}，或直接是条目数组 → 迁移为一份「分类库」
      var entries = Array.isArray(v) ? v : (v.entries || []);
      return {
        activeId: 'db_default',
        databases: [{ id: 'db_default', name: '分类库', source: v.source || '', importedAt: v.importedAt || '', entries: entries }]
      };
    });
  };
  Store.setCourseDb = function (obj) { return write(KEYS.courseDb, obj); };

  Store.getActiveDb = function () { return Store.getCourseDb().then(activeDb); };

  // 新建一份空的分类库，返回其 id
  Store.createDb = function (name) {
    return Store.getCourseDb().then(function (s) {
      var id = 'db_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      s.databases.push({ id: id, name: name || ('分类库' + (s.databases.length + 1)), source: '', importedAt: '', entries: [] });
      return Store.setCourseDb(s).then(function () { return id; });
    });
  };

  // 写入/替换某份库的条目（覆盖式）
  Store.saveDbEntries = function (id, entries, source) {
    return Store.getCourseDb().then(function (s) {
      var db = findDb(s, id);
      if (!db) return Promise.reject(new Error('找不到该分类库'));
      db.entries = entries || [];
      db.source = source || db.source || '';
      db.importedAt = new Date().toISOString();
      return Store.setCourseDb(s).then(function () { return db; });
    });
  };

  Store.renameDb = function (id, name) {
    return Store.getCourseDb().then(function (s) {
      var db = findDb(s, id);
      if (db && name) db.name = name;
      return Store.setCourseDb(s);
    });
  };

  Store.deleteDb = function (id) {
    return Store.getCourseDb().then(function (s) {
      if (s.databases.length <= 1) return Promise.reject(new Error('至少保留一份分类库'));
      s.databases = s.databases.filter(function (x) { return x.id !== id; });
      if (s.activeId === id) s.activeId = s.databases[0].id;
      return Store.setCourseDb(s);
    });
  };

  Store.switchDb = function (id) {
    return Store.getCourseDb().then(function (s) {
      if (findDb(s, id)) s.activeId = id;
      return Store.setCourseDb(s);
    });
  };

  Store.clearActiveDb = function () {
    return Store.getCourseDb().then(function (s) {
      activeDb(s).entries = [];
      return Store.setCourseDb(s);
    });
  };

  Store.exportAll = function () {
    return Promise.all([
      Store.getSchedules(),
      Store.getScraped(),
      Store.getCarts(),
      Store.getSettings(),
      Store.getMappings(),
      Store.getCourseDb()
    ]).then(function (r) {
      return {
        version: 1,
        exportedAt: new Date().toISOString(),
        mySchedule: r[0],
        scraped: r[1],
        cart: r[2],
        settings: r[3],
        mappings: r[4],
        courseDb: r[5]
      };
    });
  };

  Store.importAll = function (data) {
    if (!data) return Promise.reject(new Error('数据为空'));
    return Promise.all([
      write(KEYS.mySchedule, data.mySchedule || []),
      write(KEYS.scraped, data.scraped || []),
      write(KEYS.cart, data.cart || []),
      write(KEYS.mappings, data.mappings || {}),
      write(KEYS.courseDb, data.courseDb || defaultCourseDb())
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
