/* 主界面逻辑：课表导入（手动/粘贴/Excel/图片/ICS）、课表网格、抓取结果精细筛选与冲突对照、选课单、设置 */
(function () {
  'use strict';
  var util = CPA.util;
  var T = CPA.time;
  var S = CPA.schedule;
  var Store = CPA.store;
  var ICS = CPA.ics;
  var SS = CPA.sheet;
  var OCR = CPA.ocr;
  var D = CPA.detect;

  var state = {
    settings: null,
    my: [],
    schedules: [],
    activeId: '',
    scraped: [],
    cart: [],
    carts: [],
    cartId: '',
    levelFilter: 'all',
    search: '',
    hideConflict: false,
    hideWarn: false,
    focusId: null,
    filter: null,
    hideUnmatched: true,
    excel: { sheets: [], rows: [], headers: [] },
    img: { file: null, url: '', items: [], sel: null },
    courseDb: { activeId: 'db_default', databases: [{ id: 'db_default', name: '分类库', source: '', importedAt: '', entries: [] }] },
    dbImport: [],
    dbImportSource: 'excel',
    dbExcel: { sheets: [] }
  };

  var view = { scale: 1, x: 0, y: 0 };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return util.escapeHtml(s); }

  // 轻量提示：每次导入/保存后给出「已保存」反馈
  function toast(msg) {
    var t = document.getElementById('cpaToast');
    if (!t) { t = document.createElement('div'); t.id = 'cpaToast'; document.body.appendChild(t); }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  // 页面内样式化确认弹窗（返回 Promise<boolean>），用于清空等危险操作
  function confirmModal(title, msg) {
    return new Promise(function (resolve) {
      var mask = $('cpaConfirmMask');
      $('cpaConfirmTitle').textContent = title || '请确认';
      $('cpaConfirmMsg').textContent = msg || '';
      var done = false;
      function finish(ok) {
        if (done) return;
        done = true;
        mask.style.display = 'none';
        okBtn.removeEventListener('click', onOk);
        cancelBtn.removeEventListener('click', onCancel);
        mask.removeEventListener('click', onMask);
        resolve(ok);
      }
      function onOk() { finish(true); }
      function onCancel() { finish(false); }
      function onMask(e) { if (e.target === mask) finish(false); }
      var okBtn = $('cpaConfirmOk'), cancelBtn = $('cpaConfirmCancel');
      okBtn.addEventListener('click', onOk);
      cancelBtn.addEventListener('click', onCancel);
      mask.addEventListener('click', onMask);
      mask.style.display = 'flex';
    });
  }

  /* ================= 初始化 ================= */
  function init() {
    state.filter = S.emptyFilter();
    return Store.getSettings().then(function (s) {
      state.settings = s;
      state.hideUnmatched = s.hideUnmatched !== false;
      state.hideConflict = s.hideConflict === true;
      state.hideWarn = s.hideWarn === true;
      bind();
      applySettingsToForm();
      return loadAll();
    }).then(function () {
      var m = /[?&]tab=([a-z]+)/.exec(location.search);
      switchTab(m ? m[1] : 'my');
      var imp = /[?&]imp=([a-z]+)/.exec(location.search);
      if (imp) switchImpTab(imp[1]);
      consumePendingJwxt();
    });
  }

  function loadAll() {
    return Promise.all([Store.getSchedules(), Store.getScraped(), Store.getCarts(), Store.getCourseDb()])
      .then(function (r) {
        var s = r[0];
        state.schedules = s.schedules;
        state.activeId = s.activeId;
        state.my = activeSchCourses(s);
        state.scraped = r[1] || [];
        var c = r[2];
        state.carts = c.carts;
        state.cartId = c.activeId;
        state.cart = activeCartCourses(c);
        state.courseDb = r[3];
        renderAll();
      });
  }

  // 取当前激活课表的课程数组（state 刷新用）
  function activeSchCourses(s) {
    for (var i = 0; i < s.schedules.length; i++) {
      if (s.schedules[i].id === s.activeId) return s.schedules[i].courses;
    }
    return s.schedules[0] ? s.schedules[0].courses : [];
  }
  // 取当前激活选课单的课程数组（state 刷新用）
  function activeCartCourses(s) {
    for (var i = 0; i < s.carts.length; i++) {
      if (s.carts[i].id === s.activeId) return s.carts[i].courses || [];
    }
    return s.carts[0] ? (s.carts[0].courses || []) : [];
  }
  function activeSchName() {
    for (var i = 0; i < state.schedules.length; i++) {
      if (state.schedules[i].id === state.activeId) return state.schedules[i].name;
    }
    return state.schedules[0] ? state.schedules[0].name : '我的课表';
  }

  function renderAll() {
    renderCounts();
    renderScheduleSwitch();
    renderCartSwitch();
    renderMyList();
    renderMyGrid();
    renderFilterPanel();
    renderScraped();
    renderCart();
    renderCourseDb();
  }

  function activeDbObj() {
    var dbs = state.courseDb.databases || [];
    for (var i = 0; i < dbs.length; i++) if (dbs[i].id === state.courseDb.activeId) return dbs[i];
    return dbs[0];
  }

  function renderCounts() {
    $('cntMy').textContent = state.my.length ? '(' + state.my.length + ')' : '';
    $('cntScraped').textContent = state.scraped.length ? '(' + state.scraped.length + ')' : '';
    $('cntCart').textContent = state.cart.length ? '(' + state.cart.length + ')' : '';
  }

  function switchTab(name) {
    var tabs = document.querySelectorAll('.tabs button');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('on', tabs[i].dataset.tab === name);
    var secs = document.querySelectorAll('section.tab');
    for (var j = 0; j < secs.length; j++) secs[j].classList.toggle('on', secs[j].id === 'tab-' + name);
  }

  // 切换「我的课表」内的导入子面板（手动/粘贴/Excel/图片/PDF/ICS）
  function switchImpTab(name) {
    var btns = document.querySelectorAll('.imp-tabs button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.imp === name);
    var panes = document.querySelectorAll('.imp-pane');
    for (var j = 0; j < panes.length; j++) panes[j].classList.toggle('on', panes[j].id === 'imp-' + name);
  }

  // 消费 popup 从教务系统抓来的课表：灌入粘贴框并自动解析预览
  function consumePendingJwxt() {
    Store.getPendingJwxt().then(function (p) {
      if (!p || !p.text) return;
      Store.clearPendingJwxt();
      var ta = $('pText');
      if (ta) ta.value = p.text;
      switchImpTab('paste');
      try { parsePaste(); } catch (e) { /* 忽略解析异常，用户可手动点解析 */ }
      toast('已从教务系统抓取到课表，请核对后导入');
    });
  }

  /* ================= 事件绑定 ================= */
  function bind() {
    var tabs = document.querySelectorAll('.tabs button');
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () { switchTab(this.dataset.tab); });
    }

    var impBtns = document.querySelectorAll('.imp-tabs button');
    for (var j = 0; j < impBtns.length; j++) {
      impBtns[j].addEventListener('click', function () {
        for (var k = 0; k < impBtns.length; k++) impBtns[k].classList.toggle('on', impBtns[k] === this);
        var panes = document.querySelectorAll('.imp-pane');
        for (var p = 0; p < panes.length; p++) panes[p].classList.toggle('on', panes[p].id === 'imp-' + this.dataset.imp);
      });
    }

    $('schSelect').addEventListener('change', function () { switchToSchedule(this.value); });
    $('schNew').addEventListener('click', newSchedule);
    $('schRename').addEventListener('click', renameSchedule);
    $('schDelete').addEventListener('click', deleteSchedule);

    $('cartSelect').addEventListener('change', function () { switchToCart(this.value); });
    $('cartNew').addEventListener('click', newCart);
    $('cartRename').addEventListener('click', renameCart);
    $('cartDelete').addEventListener('click', deleteCart);

    $('mAdd').addEventListener('click', addManual);
    $('pParse').addEventListener('click', parsePaste);
    $('pDemo').addEventListener('click', fillDemo);
    $('pClear').addEventListener('click', function () { $('pText').value = ''; $('pPreview').style.display = 'none'; $('pMsg').textContent = ''; });
    $('iParse').addEventListener('click', parseIcs);

    bindExcel();
    bindImage();
    bindPdfImport();
    bindFilter();

    var chips = document.querySelectorAll('.chip[data-f]');
    for (var c = 0; c < chips.length; c++) {
      chips[c].addEventListener('click', function () {
        for (var d = 0; d < chips.length; d++) chips[d].classList.toggle('on', chips[d] === this);
        state.levelFilter = this.dataset.f;
        renderScraped();
      });
    }
    $('scSearch').addEventListener('input', function () {
      state.search = util.normalize(this.value).toLowerCase();
      renderScraped();
    });
    $('fHideConflict').addEventListener('change', function () {
      state.hideConflict = this.checked;
      state.settings.hideConflict = this.checked;
      Store.setSettings(state.settings).then(renderScraped);
    });
    $('fHideWarn').addEventListener('change', function () {
      state.hideWarn = this.checked;
      state.settings.hideWarn = this.checked;
      Store.setSettings(state.settings).then(renderScraped);
    });

    $('btnClearScraped').addEventListener('click', function () {
      if (!state.scraped.length) { toast('当前没有抓取结果'); return; }
      confirmModal('清空抓取结果', '将删除已抓取的全部 ' + state.scraped.length + ' 门课程，此操作不可撤销。确定继续吗？')
        .then(function (ok) { if (ok) Store.clearScraped().then(loadAll); });
    });
    $('btnExportScraped').addEventListener('click', function () {
      util.downloadFile('scraped-courses.json', JSON.stringify(state.scraped, null, 2));
    });
    $('btnReimport').addEventListener('click', function () {
      $('scrapeGuide').style.display = 'block';
      $('scrapeGuide').scrollIntoView({ behavior: 'smooth', block: 'center' });
    });

    $('btnExportCart').addEventListener('click', function () {
      var nm = '';
      for (var i = 0; i < state.carts.length; i++) if (state.carts[i].id === state.cartId) nm = state.carts[i].name;
      util.downloadFile((nm || '选课单') + '.json', JSON.stringify(state.cart, null, 2));
    });
    $('btnCopyCart').addEventListener('click', copyCartText);
    $('btnClearCart').addEventListener('click', function () {
      if (!confirm('确定清空选课单吗？')) return;
      Store.clearCart().then(loadAll);
    });

    bindCourseDb();
    bindDbExcel();
    bindDbPdf();
    bindDbManual();

    bindSettings();
    buildPresetOptions();
  }

  function fillDemo() {
    $('pText').value = [
      '课程名\t教师\t上课时间\t地点\t周次',
      '高等数学A\t张三\t周一 1-2节\t教三301\t1-16周',
      '大学英语\t李四\t周三 3-4节\t外语楼205\t1-16周',
      '大学物理\t王五\t周五 6-7节\t实验楼A102\t1-16周',
      '线性代数\t赵六\t周二 1-2节\t教四402\t1-8周',
      '体育（篮球）\t孙七\t周四 3-4节\t体育馆\t1-16周'
    ].join('\n');
  }

  /* ================= 手动录入 ================= */
  function addManual() {
    var name = util.normalize($('mName').value);
    if (!name) { alert('请填写课程名称'); return; }
    var table = state.settings.periodTable;
    var p1 = parseInt($('mP1').value, 10);
    var p2 = parseInt($('mP2').value, 10);
    if (isNaN(p1) || isNaN(p2)) { alert('请先保存有效的节次时间表'); return; }
    var ps = Math.min(p1, p2);
    var pe = Math.max(p1, p2);

    var clock = T.parseClock($('mClock').value) || T.periodToClock(table, ps, pe);
    var weeks = buildWeeks($('mWeeks').value, $('mParity').value);

    var course = S.normalizeCourse({
      name: name,
      teacher: $('mTeacher').value,
      location: $('mLoc').value,
      code: $('mCode').value,
      serial: $('mSerial').value,
      sessions: [makeSession(parseInt($('mDay').value, 10), ps, pe, clock, weeks, $('mParity').value)]
    }, { source: 'manual' });

    Store.addMyCourses([course]).then(function (res) {
      $('mName').value = ''; $('mTeacher').value = ''; $('mLoc').value = '';
      $('mCode').value = ''; $('mSerial').value = '';
      $('mWeeks').value = ''; $('mClock').value = '';
      toast('已保存 1 门到「' + activeSchName() + '」（共 ' + (res && res.total != null ? res.total : '?') + ' 门）');
      return loadAll();
    });
  }

  function makeSession(day, ps, pe, clock, weeks, parity) {
    return {
      dayOfWeek: day,
      weeks: weeks,
      weeksKnown: true,
      parity: parity || null,
      periodStart: ps,
      periodEnd: pe,
      timeStart: clock ? clock.start : null,
      timeEnd: clock ? clock.end : null,
      timeKnown: !!clock,
      raw: ''
    };
  }

  function buildWeeks(weekText, parity) {
    var wi = T.parseWeeks(weekText);
    var weeks = T.weekList(wi);
    if (!weeks.length) {
      var n = state.settings.weekCount || 20;
      weeks = [];
      for (var w = 1; w <= n; w++) weeks.push(w);
    }
    if (parity) weeks = util.expandWeeks(weeks, parity);
    return weeks;
  }

  /* ================= 粘贴导入 ================= */
  function parsePaste() {
    var text = $('pText').value;
    if (!text.trim()) { alert('请先粘贴课表内容'); return; }
    var parsed = T.parseBulkText(text, state.settings.periodTable);
    if (!parsed.length) {
      $('pMsg').textContent = '没有解析出任何课程，请检查格式。';
      $('pPreview').style.display = 'none';
      return;
    }
    var list = parsed.map(function (p) { return S.normalizeCourse(p, { source: 'paste' }); });
    $('pMsg').textContent = '解析到 ' + parsed.length + ' 门课程';
    renderPreviewTable('pPreview', list, doImportCourses, '');
  }

  function doImportCourses(list) {
    return Store.addMyCourses(list).then(function (res) {
      var added = (res && res.added != null) ? res.added : list.length;
      var total = (res && res.total != null) ? res.total : '?';
      toast('已保存 ' + added + ' 门到「' + activeSchName() + '」（共 ' + total + ' 门）');
      return loadAll();
    });
  }

  /* ================= Excel / CSV 导入 ================= */
  function bindExcel() {
    if (!SS.XLSX_READY()) {
      $('xLib').style.display = 'block';
      $('xLib').textContent = '表格解析库未加载（vendor/xlsx.full.min.js 缺失），目前只能导入 .csv / .tsv / .txt。';
    }
    $('xParse').addEventListener('click', function () {
      var f = $('xFile').files && $('xFile').files[0];
      if (!f) { alert('请选择表格文件'); return; }
      $('xMsg').textContent = '读取中…';
      SS.parseFile(f).then(function (res) {
        state.excel.sheets = res.sheets || [];
        $('xSheet').innerHTML = state.excel.sheets.map(function (s, i) {
          return '<option value="' + i + '">' + esc(s.name) + '（' + s.rows.length + ' 行）</option>';
        }).join('');
        $('xMsg').textContent = '共 ' + state.excel.sheets.length + ' 个工作表，' +
          (state.excel.sheets[0] ? state.excel.sheets[0].rows.length + ' 行' : '0 行');
        loadExcelSheet();
      }).catch(function (e) {
        $('xMsg').textContent = '读取失败：' + (e && e.message ? e.message : e);
      });
    });
    $('xSheet').addEventListener('change', loadExcelSheet);
    $('xHeaderRow').addEventListener('change', loadExcelSheet);
  }

  function loadExcelSheet() {
    var idx = parseInt($('xSheet').value || '0', 10);
    var sheet = state.excel.sheets[idx];
    if (!sheet) return;
    var hRow = parseInt($('xHeaderRow').value || '0', 10);
    var headers = [];
    var rows = sheet.rows.slice();
    if (hRow >= 0 && rows.length > hRow) {
      headers = rows[hRow].slice();
      rows = rows.slice(hRow + 1);
    } else {
      headers = SS.detectHeader(rows, D.fieldFromHeader);
      if (headers.length) rows = rows.slice(1);
    }
    state.excel.headers = headers;
    state.excel.rows = rows;
    $('xMsg').textContent = '已载入 ' + rows.length + ' 行数据' + (headers.length ? '（已识别表头）' : '（无表头）');
    renderColumnMapping('xPreview', rows, headers, doImportCourses);
  }

  /* 通用列映射界面（Excel / 未来其他表格源复用） */
  function renderColumnMapping(containerId, rows, headers, onImport) {
    var box = $(containerId);
    if (!rows || !rows.length) { box.style.display = 'none'; return; }
    var width = 0;
    rows.forEach(function (r) { if (r.length > width) width = r.length; });
    if (headers && headers.length > width) width = headers.length;

    var mapping = D.autoMap(headers, rows);

    var html = '<div style="font-weight:600;margin:0 0 6px;font-size:12px;color:#374151">列字段映射</div>';
    html += '<table><thead><tr><th style="width:40px">列</th><th>示例内容</th><th style="width:150px">字段</th></tr></thead><tbody>';
    for (var c = 0; c < width; c++) {
      var sample = '';
      for (var r = 0; r < rows.length && !sample; r++) sample = rows[r] ? rows[r][c] : '';
      html += '<tr><td class="muted">' + (c + 1) + '</td>'
        + '<td>' + esc((headers && headers[c] ? '【' + headers[c] + '】' : '') + (sample || '（空）')) + '</td>'
        + '<td><select class="cm" data-c="' + c + '">'
        + D.FIELDS.map(function (f) {
          return '<option value="' + f.key + '"' + (mapping[c] === f.key ? ' selected' : '') + '>' + esc(f.label) + '</option>';
        }).join('')
        + '</select></td></tr>';
    }
    html += '</tbody></table>';
    html += '<div id="cmPrev" style="margin-top:10px"></div>';
    html += '<div class="form-row" style="margin-top:10px">'
      + '<button class="p" id="cmImport">导入解析出的课程</button>'
      + '<span class="muted" id="cmMsg"></span></div>';
    box.innerHTML = html;
    box.style.display = 'block';

    var sels = box.querySelectorAll('.cm');
    function currentMapping() {
      var m = {};
      for (var i = 0; i < sels.length; i++) m[+sels[i].dataset.c] = sels[i].value;
      return m;
    }
    function refresh() {
      var m = currentMapping();
      var courses = D.rowsToCourses(rows, m, state.settings, { url: 'excel' });
      var prev = box.querySelector('#cmPrev');
      if (!courses.length) {
        prev.innerHTML = '<div class="empty">尚未解析出课程，请确认「上课时间」列已正确指定</div>';
      } else {
        prev.innerHTML = '<div class="muted" style="margin-bottom:5px">预览（前 6 门，共 ' + courses.length + ' 门）</div>'
          + '<table><thead><tr><th>课程</th><th>教师</th><th>时间</th><th>地点</th><th>类型</th></tr></thead><tbody>'
          + courses.slice(0, 6).map(function (cs) {
            return '<tr><td>' + esc(cs.name) + '</td><td>' + esc(cs.teacher || '-') + '</td><td>'
              + esc(cs.sessions.map(S.sessionLabel).join('；')) + '</td><td>' + esc(cs.location || '-')
              + '</td><td>' + esc(cs.category || '-') + '</td></tr>';
          }).join('')
          + '</tbody></table>';
      }
      $('cmMsg').textContent = courses.length ? '' : '';
      return courses;
    }
    for (var i = 0; i < sels.length; i++) sels[i].addEventListener('change', refresh);
    refresh();

    box.querySelector('#cmImport').addEventListener('click', function () {
      var courses = D.rowsToCourses(rows, currentMapping(), state.settings, { url: 'excel' });
      if (!courses.length) { alert('没有解析出课程，请检查「上课时间」列'); return; }
      var list = courses.map(function (c) { return S.normalizeCourse(c, { source: 'excel' }); });
      onImport(list).then(function () {
        box.style.display = 'none';
        alert('已导入 ' + list.length + ' 门课程到「我的课表」。');
      });
    });
  }

  /* ================= 图片导入 ================= */
  function bindImage() {
    $('imgFile').addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      state.img.file = f;
      if (state.img.url) URL.revokeObjectURL(state.img.url);
      state.img.url = URL.createObjectURL(f);
      var img = $('vImg');
      img.onload = fitImage;
      img.src = state.img.url;
      $('imgWork').style.display = 'grid';
      $('imgMsg').textContent = '已载入图片：' + f.name + '。可直接在下方网格对照录入，或用 OCR 识别。';
      renderPickPeriodSelects();
      renderPickGrid();
      renderPickList();
      setTimeout(fitImage, 80);
    });

    $('imgGrid').addEventListener('click', function () {
      if (!state.img.file) { alert('请先选择课表截图'); return; }
      $('imgWork').style.display = 'grid';
      renderPickPeriodSelects();
      renderPickGrid();
      renderPickList();
      setTimeout(fitImage, 80);
    });

    $('imgOcr').addEventListener('click', runOcr);
    $('ocrParse').addEventListener('click', function () {
      var text = $('ocrText').value;
      if (!text.trim()) { alert('没有可解析的文字'); return; }
      var parsed = T.parseBulkText(text, state.settings.periodTable);
      if (!parsed.length) { alert('未能从识别文字中解析出课程，请手动修改后重试，或改用对照录入。'); return; }
      var list = parsed.map(function (p) { return S.normalizeCourse(p, { source: 'ocr' }); });
      renderPreviewTable('imgPreview', list, doImportCourses, 'OCR 识别可能存在误差，导入前请核对。');
    });
    $('ocrToPaste').addEventListener('click', function () {
      $('pText').value = $('ocrText').value;
      switchImpTab('paste');
    });

    // 查看器缩放 / 拖动
    $('vZoomIn').addEventListener('click', function () { setScale(view.scale * 1.2); });
    $('vZoomOut').addEventListener('click', function () { setScale(view.scale / 1.2); });
    $('vFit').addEventListener('click', fitImage);
    $('vReset').addEventListener('click', function () { view.x = 0; view.y = 0; setScale(1); });
    $('vStage').addEventListener('wheel', function (e) {
      e.preventDefault();
      setScale(view.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    });
    var dragging = false;
    var last = null;
    $('vStage').addEventListener('mousedown', function (e) {
      dragging = true; last = { x: e.clientX, y: e.clientY }; this.classList.add('drag');
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging || !last) return;
      view.x += e.clientX - last.x;
      view.y += e.clientY - last.y;
      last = { x: e.clientX, y: e.clientY };
      applyTransform();
    });
    document.addEventListener('mouseup', function () {
      dragging = false; last = null;
      var st = $('vStage'); if (st) st.classList.remove('drag');
    });

    $('pkAdd').addEventListener('click', addPickItem);
  }

  function setScale(s) {
    view.scale = Math.max(0.2, Math.min(8, s));
    $('vZoom').textContent = Math.round(view.scale * 100) + '%';
    applyTransform();
  }
  function applyTransform() {
    $('vImg').style.transform = 'translate(' + view.x + 'px,' + view.y + 'px) scale(' + view.scale + ')';
  }
  function fitImage() {
    var img = $('vImg');
    var stage = $('vStage');
    if (!img || !stage || !img.naturalWidth) return;
    var sw = stage.clientWidth;
    var sh = stage.clientHeight;
    view.scale = Math.min(sw / img.naturalWidth, sh / img.naturalHeight, 1);
    view.x = 0; view.y = 0;
    $('vZoom').textContent = Math.round(view.scale * 100) + '%';
    applyTransform();
  }

  function renderPickPeriodSelects() {
    var opts = state.settings.periodTable.map(function (p) {
      return '<option value="' + p.n + '">' + p.n + '（' + p.start + '-' + p.end + '）</option>';
    }).join('');
    $('pkP1').innerHTML = opts;
    $('pkP2').innerHTML = opts;
  }

  function pickDays() {
    return state.settings.showWeekend === false ? 5 : 7;
  }

  function renderPickGrid() {
    var box = $('pickGrid');
    if (!box) return;
    var table = state.settings.periodTable;
    var days = pickDays();
    var html = '<div class="pickgrid" style="grid-template-columns:44px repeat(' + days + ',minmax(0,1fr))">';
    html += '<div class="pgh"></div>';
    for (var d = 1; d <= days; d++) html += '<div class="pgh">' + util.WEEKDAY_NAMES[d] + '</div>';
    for (var p = 1; p <= table.length; p++) {
      html += '<div class="pgt">' + p + '</div>';
      for (var dd = 1; dd <= days; dd++) {
        var sel = state.img.sel && state.img.sel.day === dd && p >= state.img.sel.p1 && p <= state.img.sel.p2;
        var items = state.img.items.filter(function (it) {
          return it.day === dd && p >= it.p1 && p <= it.p2;
        });
        var inner = items.map(function (it) {
          return '<span class="pn" title="' + esc(it.name) + '">' + esc(it.name) + '</span>';
        }).join('');
        html += '<div class="pgc' + (sel ? ' sel' : '') + '" data-d="' + dd + '" data-p="' + p + '">' + inner + '</div>';
      }
    }
    html += '</div>';
    box.innerHTML = html;

    var cells = box.querySelectorAll('.pgc');
    for (var i = 0; i < cells.length; i++) {
      cells[i].addEventListener('click', function () {
        var d = +this.dataset.d;
        var p = +this.dataset.p;
        var s = state.img.sel;
        if (s && s.day === d) {
          s.p1 = Math.min(s.p1, p);
          s.p2 = Math.max(s.p2, p);
        } else {
          state.img.sel = { day: d, p1: p, p2: p };
        }
        syncPickForm();
        renderPickGrid();
      });
    }
  }

  function syncPickForm() {
    var s = state.img.sel;
    if (!s) { $('pickInfo').textContent = '尚未选择格子'; return; }
    $('pickInfo').textContent = '已选择：' + util.WEEKDAY_NAMES[s.day] + ' 第 ' + s.p1 + '-' + s.p2 + ' 节';
    $('pkP1').value = String(s.p1);
    $('pkP2').value = String(s.p2);
  }

  function addPickItem() {
    var s = state.img.sel;
    if (!s) { alert('请先在网格中点选一个格子'); return; }
    var name = util.normalize($('pkName').value);
    if (!name) { alert('请填写课程名称'); return; }
    var p1 = parseInt($('pkP1').value, 10);
    var p2 = parseInt($('pkP2').value, 10);
    var ps = Math.min(p1, p2);
    var pe = Math.max(p1, p2);
    var it = {
      id: util.uid('pk'),
      name: name,
      teacher: util.normalize($('pkTeacher').value),
      location: util.normalize($('pkLoc').value),
      day: s.day,
      p1: ps,
      p2: pe,
      weeksText: util.normalize($('pkWeeks').value)
    };
    state.img.items.push(it);
    $('pkName').value = ''; $('pkTeacher').value = ''; $('pkLoc').value = ''; $('pkWeeks').value = '';
    renderPickGrid();
    renderPickList();
  }

  function renderPickList() {
    var box = $('pkList');
    if (!state.img.items.length) {
      box.innerHTML = '<div class="empty">还没有添加任何课程</div>';
      return;
    }
    var html = state.img.items.map(function (it) {
      return '<div class="item"><div class="it-main">'
        + '<div class="it-h"><b>' + esc(it.name) + '</b>'
        + (it.teacher ? '<span class="tagx">' + esc(it.teacher) + '</span>' : '')
        + (it.location ? '<span class="tagx">' + esc(it.location) + '</span>' : '')
        + '</div>'
        + '<div class="it-t">' + esc(util.WEEKDAY_NAMES[it.day] + ' 第' + it.p1 + (it.p2 !== it.p1 ? '-' + it.p2 : '') + '节'
          + (it.weeksText ? ' · ' + it.weeksText + '周' : ' · 全学期')) + '</div>'
        + '</div><div class="it-a"><button class="d sm" data-pk="' + esc(it.id) + '">删除</button></div></div>';
    }).join('');
    html += '<div class="form-row"><button class="p" id="pkImport">导入这 ' + state.img.items.length + ' 门课程</button></div>';
    box.innerHTML = html;

    var dels = box.querySelectorAll('[data-pk]');
    for (var i = 0; i < dels.length; i++) {
      dels[i].addEventListener('click', function () {
        var id = this.dataset.pk;
        state.img.items = state.img.items.filter(function (x) { return x.id !== id; });
        renderPickGrid();
        renderPickList();
      });
    }
    var imp = box.querySelector('#pkImport');
    if (imp) {
      imp.addEventListener('click', function () {
        var table = state.settings.periodTable;
        var list = state.img.items.map(function (it) {
          var clock = T.periodToClock(table, it.p1, it.p2);
          return S.normalizeCourse({
            name: it.name,
            teacher: it.teacher,
            location: it.location,
            sessions: [makeSession(it.day, it.p1, it.p2, clock, buildWeeks(it.weeksText, ''), '')]
          }, { source: 'image' });
        });
        Store.addMyCourses(list).then(function (res) {
          state.img.items = [];
          renderPickGrid();
          renderPickList();
          var added = (res && res.added != null) ? res.added : list.length;
          var total = (res && res.total != null) ? res.total : '?';
          toast('已保存 ' + added + ' 门到「' + activeSchName() + '」（共 ' + total + ' 门）');
          return loadAll();
        }).then(function () { alert('已导入 ' + list.length + ' 门课程'); });
      });
    }
  }

  function runOcr() {
    if (!state.img.file) { alert('请先选择课表截图'); return; }
    var provider = (state.settings.ocr && state.settings.ocr.provider) || 'none';
    if (provider === 'none') {
      alert('当前未启用 OCR。\n\n请到「设置 → 图片 OCR 识别」选择识别方式：\n· 本地 OCR：需自行放置 tesseract.js 与中文模型\n· 云端 OCR：需填写接口地址\n\n也可以直接点击「用对照网格录入」手动录入。');
      return;
    }
    $('imgMsg').textContent = 'OCR 识别中（' + provider + '）…这可能需要十几秒。';
    OCR.recognize(state.img.file, state.settings.ocr, function (status, progress) {
      $('imgMsg').textContent = 'OCR：' + status + (progress ? ' ' + Math.round(progress * 100) + '%' : '');
    }).then(function (res) {
      $('imgMsg').textContent = '识别完成，共 ' + res.text.length + ' 个字符。请核对后解析。';
      $('ocrBox').style.display = 'block';
      $('ocrText').value = res.text;
      $('ocrBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }).catch(function (e) {
      $('imgMsg').textContent = 'OCR 失败：' + (e && e.message ? e.message : e);
    });
  }

  /* ================= PDF 导入（课程表） ================= */
  function bindPdfImport() {
    $('pdfParseMy').addEventListener('click', parseMyPdf);
    $('pdfParseTextMy').addEventListener('click', parseMyPdfText);
  }

  function parseMyPdf() {
    var f = $('pdfFileMy').files && $('pdfFileMy').files[0];
    if (!f) { alert('请选择 PDF 文件'); return; }
    var mode = $('pdfModeMy').value || 'auto';
    $('pdfMsgMy').textContent = '处理中…';
    doMyPdf(f, mode).then(function (text) {
      $('pdfTextMy').value = text || '';
      var n = (text || '').replace(/\s+/g, '').length;
      $('pdfMsgMy').textContent = '已获取文字（' + n + ' 字）。可在上方修改后点「解析文字为课程」，或先核对。';
    }).catch(function (e) {
      $('pdfMsgMy').textContent = '失败：' + (e && e.message ? e.message : e);
    });
  }

  function doMyPdf(file, mode) {
    if (mode === 'ocr') {
      if (!state.settings.ocr || (state.settings.ocr.provider !== 'local' && state.settings.ocr.provider !== 'cloud')) {
        return Promise.reject(new Error('请先在「设置 → 图片 OCR 识别」启用 OCR（本地 tesseract 或云端 API）'));
      }
      return CPA.courseDb.ocrPdf(file, state.settings.ocr, function (st) { $('pdfMsgMy').textContent = 'OCR：' + st; });
    }
    if (CPA.courseDb.PDF_READY()) {
      return CPA.courseDb.pdfToText(file).catch(function (e) {
        if (mode === 'text') throw e;
        throw new Error('文本抽取失败（可能是扫描件）：' + (e && e.message ? e.message : e)
          + '。请在「识别方式」选「扫描件（逐页 OCR）」并先在设置启用 OCR。');
      });
    }
    return Promise.reject(new Error('PDF 解析库未加载（vendor/pdf.min.js 缺失），请用「粘贴文本导入」解析。'));
  }

  function parseMyPdfText() {
    var text = $('pdfTextMy').value;
    if (!text.trim()) { alert('没有可解析的文字，请先解析 PDF 或手动粘贴'); return; }
    var parsed = T.parseBulkText(text, state.settings.periodTable);
    if (!parsed.length) {
      $('pdfPreviewMsgMy').textContent = '未能从文字中解析出课程（可能文字排版与课表格式不符）。请手动修改后重试，或改用「图片导入 → 对照网格录入」。';
      $('pdfPreviewMy').style.display = 'none';
      return;
    }
    var list = parsed.map(function (p) { return S.normalizeCourse(p, { source: 'pdf' }); });
    $('pdfPreviewMsgMy').textContent = '解析到 ' + list.length + ' 门课程';
    renderPreviewTable('pdfPreviewMy', list, doImportCourses, 'PDF 文字提取 / OCR 可能存在误差，导入前请核对时间与地点。');
  }

  /* ================= ICS 导入 ================= */
  function parseIcs() {
    var f = $('iFile').files && $('iFile').files[0];
    if (!f) { alert('请选择 .ics 文件'); return; }
    if ($('iStart').value) {
      state.settings.semesterStart = $('iStart').value;
      Store.setSettings(state.settings);
    }
    var reader = new FileReader();
    reader.onload = function () {
      var res = ICS.parse(String(reader.result), { semesterStart: state.settings.semesterStart });
      if (!res.courses.length) {
        alert('没有解析出课程事件（跳过 ' + res.skipped + ' 条）。请确认文件为标准 .ics 日历。');
        return;
      }
      var list = res.courses.map(function (c) { return S.normalizeCourse(c, { source: 'ics' }); });
      renderPreviewTable('iPreview', list, doImportCourses, '（跳过 ' + res.skipped + ' 条无法解析的事件）');
    };
    reader.readAsText(f, 'utf-8');
  }

  function renderPreviewTable(containerId, list, onImport, extraNote) {
    var box = $(containerId);
    var html = '<table><thead><tr><th style="width:32px"><input type="checkbox" checked id="ckAll_' + containerId + '"></th>'
      + '<th>课程名称</th><th>教师</th><th>上课时间</th><th>地点</th></tr></thead><tbody>';
    list.forEach(function (c, i) {
      html += '<tr>'
        + '<td><input type="checkbox" class="ck" checked data-i="' + i + '"></td>'
        + '<td>' + esc(c.name) + '</td>'
        + '<td>' + esc(c.teacher || '-') + '</td>'
        + '<td>' + esc(c.sessions.map(S.sessionLabel).join('；')) + '</td>'
        + '<td>' + esc(c.location || '-') + '</td></tr>';
    });
    html += '</tbody></table>';
    html += '<div class="form-row" style="margin-top:10px"><button class="p" id="doImport_' + containerId + '">导入选中课程</button>'
      + '<span class="muted">' + (extraNote || '已按课程名去重，重复导入不会新增。') + '</span></div>';
    box.innerHTML = html;
    box.style.display = 'block';

    box.querySelector('#ckAll_' + containerId).addEventListener('change', function () {
      var cks = box.querySelectorAll('.ck');
      for (var i = 0; i < cks.length; i++) cks[i].checked = this.checked;
    });
    box.querySelector('#doImport_' + containerId).addEventListener('click', function () {
      var picked = [];
      var cks = box.querySelectorAll('.ck');
      for (var i = 0; i < cks.length; i++) if (cks[i].checked) picked.push(list[+cks[i].dataset.i]);
      if (!picked.length) { alert('请至少勾选一门课程'); return; }
      onImport(picked).then(function () {
        box.style.display = 'none';
        alert('已导入 ' + picked.length + ' 门课程到「我的课表」。');
      });
    });
  }

  /* ================= 多份课表切换 ================= */
  function renderScheduleSwitch() {
    var sel = $('schSelect');
    if (!sel) return;
    sel.innerHTML = state.schedules.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === state.activeId ? ' selected' : '') + '>' + esc(s.name) + '</option>';
    }).join('');
    // 仅剩一份时禁用「删除」
    var del = $('schDelete');
    if (del) del.disabled = state.schedules.length <= 1;
  }

  function switchToSchedule(id) {
    Store.switchSchedule(id).then(loadAll);
  }
  function newSchedule() {
    var name = window.prompt('给新的一份课表起个名字（如「2026春」或「方案B」）：', '课表' + (state.schedules.length + 1));
    if (name === null) return;
    Store.createSchedule(name.trim() || ('课表' + (state.schedules.length + 1))).then(function (res) {
      return Store.switchSchedule(res.id);
    }).then(loadAll);
  }
  function renameSchedule() {
    var cur = activeSchName();
    var name = window.prompt('重命名当前课表：', cur);
    if (name === null) return;
    Store.renameSchedule(state.activeId, name.trim() || cur).then(loadAll);
  }
  function deleteSchedule() {
    if (state.schedules.length <= 1) { toast('至少保留一份课表'); return; }
    confirmModal('删除课表', '将删除「' + activeSchName() + '」这一份及其全部 ' + state.my.length + ' 门课程，其它课表不受影响。此操作不可撤销，确定继续吗？')
      .then(function (ok) {
        if (!ok) return;
        Store.deleteSchedule(state.activeId).then(loadAll).catch(function (e) { toast(e.message || '删除失败'); });
      });
  }

  /* ================= 多选课单切换 ================= */
  function renderCartSwitch() {
    var sel = $('cartSelect');
    if (!sel) return;
    sel.innerHTML = state.carts.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === state.cartId ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    var del = $('cartDelete');
    if (del) del.disabled = state.carts.length <= 1;
  }
  function switchToCart(id) {
    Store.switchCart(id).then(loadAll);
  }
  function newCart() {
    var name = window.prompt('给新的一份选课单起个名字（如「保底方案」「冲刺方案」）：', '选课单' + (state.carts.length + 1));
    if (name === null) return;
    Store.createCart(name.trim() || ('选课单' + (state.carts.length + 1))).then(function (res) {
      return Store.switchCart(res.id);
    }).then(loadAll);
  }
  function renameCart() {
    var cur = '';
    for (var i = 0; i < state.carts.length; i++) if (state.carts[i].id === state.cartId) cur = state.carts[i].name;
    var name = window.prompt('重命名当前选课单：', cur);
    if (name === null) return;
    Store.renameCart(state.cartId, name.trim() || cur).then(loadAll);
  }
  function deleteCart() {
    if (state.carts.length <= 1) { toast('至少保留一份选课单'); return; }
    var cur = '';
    for (var i = 0; i < state.carts.length; i++) if (state.carts[i].id === state.cartId) cur = state.carts[i].name;
    confirmModal('删除选课单', '将删除「' + cur + '」及其全部 ' + state.cart.length + ' 门课程，其它选课单不受影响。此操作不可撤销，确定继续吗？')
      .then(function (ok) {
        if (!ok) return;
        Store.deleteCart(state.cartId).then(loadAll).catch(function (e) { toast(e.message || '删除失败'); });
      });
  }

  /* ================= 我的课表 ================= */
  function renderMyList() {
    var box = $('myList');
    if (!state.my.length) {
      box.innerHTML = '<div class="empty">还没有导入课程。选一种方式把你的已有课表导入进来吧。</div>';
      $('myCount').textContent = '';
      return;
    }
    $('myCount').textContent = '共 ' + state.my.length + ' 门';
    var srcLabel = { manual: '手动', paste: '粘贴', ics: 'ICS', excel: 'Excel', image: '图片', ocr: 'OCR', scrape: '抓取' };
    var html = state.my.map(function (c) {
      return '<div class="item">'
        + '<div class="it-main">'
        + '<div class="it-h"><b>' + esc(c.name) + '</b>'
        + (c.teacher ? '<span class="tagx">' + esc(c.teacher) + '</span>' : '')
        + (c.location ? '<span class="tagx">' + esc(c.location) + '</span>' : '')
        + '<span class="tagx">' + esc(srcLabel[c.source] || c.source || '手动') + '</span>'
        + '</div>'
        + '<div class="it-t">' + esc(S.courseTimeSummary(c)) + '</div>'
        + '</div>'
        + '<div class="it-a"><button class="d sm" data-del="' + esc(c.id) + '">删除</button></div>'
        + '</div>';
    }).join('');
    box.innerHTML = html;
    var btns = box.querySelectorAll('[data-del]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () { Store.removeMyCourse(this.dataset.del).then(loadAll); });
    }
  }

  function renderMyGrid() { renderGrid($('myGrid'), state.my, {}); }

  /* ================= 课表网格 ================= */
  function renderGrid(container, courses, opts) {
    opts = opts || {};
    if (!courses.length) { container.innerHTML = '<div class="empty">没有可显示的课程</div>'; return; }
    // 纯逻辑渲染交给 schedule.renderGridHtml，确保每节课次（含跨节中间节次）都有色块覆盖
    container.innerHTML = S.renderGridHtml(courses, {
      periodTable: state.settings.periodTable,
      showWeekend: state.settings.showWeekend !== false,
      overlaySet: opts.overlaySet,
      conflictSessions: opts.conflictSessions
    });
  }

  /* ================= 精细筛选 ================= */
  function bindFilter() {
    $('btnApplyFilter').addEventListener('click', function () {
      state.filter.categories = selectedIn('fCats', 'cat');
      state.filter.dbCategories = selectedIn('fDbCats', 'dbcat');
      state.filter.locations = selectedIn('fLocs', 'loc');
      state.filter.locationKeyword = $('fLocKw').value;
      state.filter.capacityMin = numOrNull($('fCapMin').value);
      state.filter.capacityMax = numOrNull($('fCapMax').value);
      state.filter.quotaMin = numOrNull($('fQuotaMin').value);
      state.filter.quotaMax = numOrNull($('fQuotaMax').value);
      state.filter.creditMin = numOrNull($('fCreMin').value);
      state.filter.creditMax = numOrNull($('fCreMax').value);
      state.hideUnmatched = $('fHide').checked;
      renderScraped();
    });
    $('btnResetFilter').addEventListener('click', function () {
      state.filter = S.emptyFilter();
      $('fLocKw').value = '';
      $('fCapMin').value = ''; $('fCapMax').value = '';
      $('fQuotaMin').value = ''; $('fQuotaMax').value = '';
      $('fCreMin').value = ''; $('fCreMax').value = '';
      renderFilterPanel();
      renderScraped();
    });
    $('fHide').addEventListener('change', function () {
      state.hideUnmatched = this.checked;
      renderScraped();
    });
  }

  function numOrNull(v) {
    var s = String(v == null ? '' : v).trim();
    if (!s) return null;
    var n = parseFloat(s);
    return isNaN(n) ? null : n;
  }

  function selectedIn(containerId, attr) {
    var out = [];
    var nodes = $(containerId).querySelectorAll('.ck2.on');
    for (var i = 0; i < nodes.length; i++) out.push(nodes[i].dataset[attr]);
    return out;
  }

  function renderFilterPanel() {
    // 课程类型：只列出抓取数据里真实出现过的
    var catCount = {};
    state.scraped.forEach(function (c) {
      var v = util.normalize(c.category);
      if (v) catCount[v] = (catCount[v] || 0) + 1;
    });
    var cats = Object.keys(catCount).sort(function (a, b) { return catCount[b] - catCount[a]; });
    $('fCats').innerHTML = cats.length
      ? cats.map(function (c) {
        var on = state.filter.categories.indexOf(c) !== -1;
        return '<span class="ck2' + (on ? ' on' : '') + '" data-cat="' + esc(c) + '">' + esc(c) + ' · ' + catCount[c] + '</span>';
      }).join('')
      : '<span class="muted">当前抓取数据里没有课程类型字段</span>';

    var locCount = {};
    state.scraped.forEach(function (c) {
      var v = util.normalize(c.location);
      if (v) locCount[v] = (locCount[v] || 0) + 1;
    });
    var locs = Object.keys(locCount).sort(function (a, b) { return locCount[b] - locCount[a]; });
    $('fLocs').innerHTML = locs.length
      ? locs.map(function (l) {
        var on = state.filter.locations.indexOf(l) !== -1;
        return '<span class="ck2' + (on ? ' on' : '') + '" data-loc="' + esc(l) + '">' + esc(l) + ' · ' + locCount[l] + '</span>';
      }).join('')
      : '<span class="muted">当前抓取数据里没有授课地点字段</span>';

    // 分类库分类：来自当前激活分类库
    var dbCats = CPA.courseDb.collectDbCategories(activeDbObj());
    $('fDbCats').innerHTML = dbCats.length
      ? dbCats.map(function (x) {
        var on = state.filter.dbCategories.indexOf(x.category) !== -1;
        return '<span class="ck2' + (on ? ' on' : '') + '" data-dbcat="' + esc(x.category) + '">' + esc(x.category) + ' · ' + x.count + '</span>';
      }).join('')
      : '<span class="muted">导入分类库后此处才会出现可选分类</span>';

    bindChips('fCats');
    bindChips('fLocs');
    bindChips('fDbCats');
  }

  function bindChips(containerId) {
    var nodes = $(containerId).querySelectorAll('.ck2');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].addEventListener('click', function () { this.classList.toggle('on'); });
    }
  }

  /* ================= 抓取结果 ================= */
  function renderScraped() {
    var box = $('scList');
    $('scrapeGuide').style.display = state.scraped.length ? 'none' : 'block';

    // 计算分类库匹配，挂到每门课（供筛选与徽章使用）
    var dbMatch = CPA.courseDb.attachCategories(state.scraped, activeDbObj());
    state.scraped.forEach(function (c) { c.dbCategory = dbMatch[c.id] || ''; });

    var matched = 0;
    var rows = state.scraped.map(function (c) {
      var chk = S.checkAgainstMySchedule(c, state.my);
      var ok = S.matchFilter(c, state.filter);
      if (ok) matched++;
      return { c: c, r: chk, ok: ok };
    });

    var shown = rows.filter(function (x) {
      if (state.levelFilter !== 'all' && x.r.level !== state.levelFilter) return false;
      if (state.hideConflict && x.r.level === 'conflict') return false;
      if (state.hideWarn && x.r.level === 'warn') return false;
      if (state.search) {
        var hay = (x.c.name + ' ' + (x.c.teacher || '') + ' ' + (x.c.location || '') + ' ' + (x.c.code || '') + ' ' + (x.c.serial || '')).toLowerCase();
        if (hay.indexOf(state.search) === -1) return false;
      }
      if (state.hideUnmatched && !x.ok) return false;
      return true;
    });

    var order = { conflict: 0, warn: 1, unknown: 2, ok: 3 };
    shown.sort(function (a, b) {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      return (order[a.r.level] || 9) - (order[b.r.level] || 9);
    });

    var counts = { ok: 0, warn: 0, conflict: 0, unknown: 0 };
    state.scraped.forEach(function (c) { counts[S.checkAgainstMySchedule(c, state.my).level]++; });

    var active = S.isFilterActive(state.filter);
    $('scCount').textContent = '共 ' + state.scraped.length + ' 门 · 冲突 ' + counts.conflict
      + ' / 可能 ' + counts.warn + ' / 无冲突 ' + counts.ok + ' / 未解析 ' + counts.unknown;
    $('fStat').textContent = active
      ? ('符合条件 ' + matched + ' / ' + state.scraped.length + ' 门' + (state.hideUnmatched ? '（不匹配已隐藏）' : '（不匹配已置底）'))
      : '未启用条件筛选';

    if (!state.scraped.length) {
      box.innerHTML = '<div class="empty">还没有抓取到课程</div>';
      renderGrid($('ovGrid'), [], {});
      $('ovTitle').textContent = '';
      return;
    }
    if (!shown.length) {
      box.innerHTML = '<div class="empty">没有符合当前筛选条件的课程，试试放宽条件或关闭「隐藏不符合条件的条目」。</div>';
      return;
    }

    box.innerHTML = shown.map(function (x) { return itemHtml(x.c, x.r, x.ok); }).join('');
    bindScrapedActions(box);
    renderOverlay();
  }

  function metaTags(c) {
    var out = [];
    function push(label, v) {
      if (v === '' || v == null) return;
      out.push('<span class="tagx">' + esc(label) + ' <b>' + esc(v) + '</b></span>');
    }
    push('类型', c.category);
    push('代码', c.code);
    push('序号', c.serial);
    push('地点', c.location);
    push('容量', c.capacity);
    push('放课名额', c.quota);
    push('剩余', c.remaining);
    push('已选', c.selectedCount);
    return out.join('');
  }

  function itemHtml(c, r, ok) {
    var inCart = state.cart.some(function (k) { return k.id === c.id; });
    var hard = r.items.filter(function (i) { return i.level === 'conflict'; });
    var warnItems = r.items.filter(function (i) { return i.level === 'warn'; });

    var html = '<div class="item lv-' + r.level + (ok ? '' : ' dim') + (state.focusId === c.id ? ' focus' : '') + '" data-id="' + esc(c.id) + '">'
      + '<div class="it-main">'
      + '<div class="it-h">'
      + '<span class="badge ' + r.level + '">' + S.LEVEL_ICON[r.level] + ' ' + S.LEVEL_TEXT[r.level] + '</span>'
      + '<b>' + esc(c.name) + '</b>'
      + (c.teacher ? '<span class="tagx">' + esc(c.teacher) + '</span>' : '')
      + (c.credit ? '<span class="tagx">' + esc(c.credit) + ' 学分</span>' : '')
      + (c.dbCategory ? '<span class="tagx dbtag">' + esc(c.dbCategory) + '</span>' : '')
      + (ok ? '' : '<span class="tagx">不符合筛选</span>')
      + '</div>'
      + '<div class="it-t">' + esc(S.courseTimeSummary(c)) + '</div>'
      + '<div class="meta-row">' + metaTags(c) + '</div>';

    if (hard.length) {
      html += '<div class="it-x">与已有课程冲突：' + esc(hard.map(function (i) {
        return (i.myCourse ? i.myCourse.name : '') + '（' + (i.day ? util.WEEKDAY_NAMES[i.day] : '') + ' ' + i.timeText
          + (i.weeks && i.weeks.length ? '，第' + util.formatWeeks(i.weeks) + '周' : '') + '）';
      }).join('；')) + '</div>';
    }
    if (warnItems.length) {
      html += '<div class="it-x w">可能冲突（周次或时间有不确定项）：' + esc(warnItems.map(function (i) {
        return (i.myCourse ? i.myCourse.name : '') + '（' + (i.day ? util.WEEKDAY_NAMES[i.day] : '') + ' ' + i.timeText + '）';
      }).join('；')) + '</div>';
    }

    html += '</div><div class="it-a">'
      + '<button class="' + (inCart ? 'd' : 'p') + ' sm" data-cart="' + esc(c.id) + '">' + (inCart ? '移出选课单' : '加入选课单') + '</button>'
      + '<button class="g sm" data-view="' + esc(c.id) + '">在课表中查看</button>'
      + '<button class="d sm" data-del-sc="' + esc(c.id) + '">删除</button>'
      + '</div></div>';
    return html;
  }

  function bindScrapedActions(box) {
    var cartBtns = box.querySelectorAll('[data-cart]');
    for (var i = 0; i < cartBtns.length; i++) {
      cartBtns[i].addEventListener('click', function () {
        var id = this.dataset.cart;
        var inCart = state.cart.some(function (k) { return k.id === id; });
        var p = inCart ? Store.removeFromCart(id) : Store.addToCart(state.scraped.filter(function (c) { return c.id === id; })[0]);
        p.then(loadAll);
      });
    }
    var viewBtns = box.querySelectorAll('[data-view]');
    for (var j = 0; j < viewBtns.length; j++) {
      viewBtns[j].addEventListener('click', function () {
        state.focusId = this.dataset.view;
        renderScraped();
        var g = $('ovGrid');
        if (g) g.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }
    var delBtns = box.querySelectorAll('[data-del-sc]');
    for (var di = 0; di < delBtns.length; di++) {
      delBtns[di].addEventListener('click', function () {
        var id = this.dataset.delSc;
        var target = state.scraped.filter(function (c) { return c.id === id; })[0];
        var name = target ? target.name : '该课程';
        Store.removeScraped(id).then(loadAll).then(function () {
          toast('已删除抓取记录：' + name);
        });
      });
    }
    var items = box.querySelectorAll('.item[data-id]');
    for (var k = 0; k < items.length; k++) {
      items[k].addEventListener('click', function (e) {
        if (e.target.tagName === 'BUTTON') return;
        state.focusId = this.dataset.id;
        renderScraped();
      });
    }
  }

  function renderOverlay() {
    var course = null;
    for (var i = 0; i < state.scraped.length; i++) if (state.scraped[i].id === state.focusId) course = state.scraped[i];
    if (!course) { course = state.scraped[0]; if (course) state.focusId = course.id; }
    if (!course) {
      renderGrid($('ovGrid'), [], {});
      $('ovTitle').textContent = '';
      return;
    }
    var r = S.checkAgainstMySchedule(course, state.my);
    var conflictSessions = r.items.map(function (i) { return i.session; })
      .concat(r.items.map(function (i) { return i.mySession; })).filter(Boolean);
    var overlaySet = {};
    overlaySet[course.id] = true;

    $('ovTitle').textContent = '当前查看：' + course.name + '（' + S.LEVEL_TEXT[r.level] + '）';
    renderGrid($('ovGrid'), state.my.concat([course]), {
      overlaySet: overlaySet,
      conflictSessions: r.level === 'ok' ? [] : conflictSessions
    });
  }

  /* ================= 选课单 ================= */
  function cartLegend() {
    return '<div class="legend" style="margin-top:10px">'
      + '<span class="lg"><i style="background:#3b82f6"></i>选课单课程</span>'
      + '<span class="lg"><i style="background:#e2e8f0;border:1px dashed #94a3b8"></i>已有课表（固定时间）</span>'
      + '</div>';
  }

  function renderCart() {
    var box = $('cartList');
    $('cartCount').textContent = state.cart.length ? '共 ' + state.cart.length + ' 门' : '';

    var credit = 0;
    state.cart.forEach(function (c) {
      var v = S.numOf(c.credit);
      if (v != null) credit += v;
    });

    // 把当前激活「我的课表」课程作为固定底图叠加进选课单课表
    var myGrid = (state.my || []).map(function (c) {
      var o = {}; for (var k in c) if (Object.prototype.hasOwnProperty.call(c, k)) o[k] = c[k];
      o._my = true; return o;
    });

    if (!state.cart.length) {
      box.innerHTML = '<div class="empty">选课单是空的。到「抓取结果」里把想选的课加进来。</div>';
      $('cartSelf').innerHTML = cartLegend();
      renderGrid($('cartGrid'), myGrid, {});
      return;
    }

    var conflicts = S.checkCartSelf(state.cart);
    var hard = conflicts.filter(function (x) { return x.level === 'conflict'; });
    var soft = conflicts.filter(function (x) { return x.level === 'warn'; });

    var self = '';
    if (hard.length || soft.length) {
      self += '<div class="' + (hard.length ? 'it-x' : 'it-x w') + '" style="margin-top:12px">';
      self += '<b>选课单内部冲突：' + hard.length + ' 处确定冲突，' + soft.length + ' 处可能冲突</b><br>';
      self += esc(hard.concat(soft).map(function (x) {
        return (x.courseA ? x.courseA.name : '') + ' ↔ ' + (x.courseB ? x.courseB.name : '')
          + '（' + (x.day ? util.WEEKDAY_NAMES[x.day] : '') + ' ' + x.timeText
          + (x.weeks && x.weeks.length ? '，第' + util.formatWeeks(x.weeks) + '周' : '') + '）';
      }).join('；'));
      self += '</div>';
    } else {
      self = '<div class="info-box" style="margin-top:12px">✅ 选课单内部没有时间冲突。</div>';
    }
    if (credit > 0) self += '<p class="muted" style="margin-top:8px">合计学分：' + credit + '</p>';
    $('cartSelf').innerHTML = self + cartLegend();

    box.innerHTML = state.cart.map(function (c) {
      var r = S.checkAgainstMySchedule(c, state.my);
      return '<div class="item lv-' + r.level + '">'
        + '<div class="it-main">'
        + '<div class="it-h"><span class="badge ' + r.level + '">' + S.LEVEL_ICON[r.level] + ' ' + S.LEVEL_TEXT[r.level] + '</span><b>' + esc(c.name) + '</b>'
        + (c.teacher ? '<span class="tagx">' + esc(c.teacher) + '</span>' : '')
        + (c.credit ? '<span class="tagx">' + esc(c.credit) + ' 学分</span>' : '')
        + '</div>'
        + '<div class="it-t">' + esc(S.courseTimeSummary(c)) + '</div>'
        + '<div class="meta-row">' + metaTags(c) + '</div>'
        + '</div>'
        + '<div class="it-a"><button class="d sm" data-rm="' + esc(c.id) + '">移出</button></div>'
        + '</div>';
    }).join('');

    var rms = box.querySelectorAll('[data-rm]');
    for (var i = 0; i < rms.length; i++) {
      rms[i].addEventListener('click', function () { Store.removeFromCart(this.dataset.rm).then(loadAll); });
    }

    var cartSessions = [];
    hard.concat(soft).forEach(function (x) {
      if (x.a) cartSessions.push(x.a);
      if (x.b) cartSessions.push(x.b);
    });
    renderGrid($('cartGrid'), state.cart.concat(myGrid), { conflictSessions: cartSessions });
  }

  function copyCartText() {
    if (!state.cart.length) { alert('选课单是空的'); return; }
    var lines = state.cart.map(function (c, i) {
      return (i + 1) + '. ' + c.name + (c.teacher ? '（' + c.teacher + '）' : '')
        + ' | ' + S.courseTimeSummary(c)
        + (c.location ? ' | ' + c.location : '')
        + (c.category ? ' | ' + c.category : '')
        + (c.credit ? ' | ' + c.credit + ' 学分' : '');
    });
    var text = lines.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { alert('已复制到剪贴板'); },
        function () { window.prompt('复制以下内容：', text); });
    } else {
      window.prompt('复制以下内容：', text);
    }
  }

  /* ================= 课程分类库 ================= */
  function setDbImport(entries, source, msg) {
    state.dbImport = entries || [];
    state.dbImportSource = source || 'excel';
    $('dbImportMsg').textContent = (msg ? msg + ' · ' : '') +
      (state.dbImport.length ? ('已解析 ' + state.dbImport.length + ' 条，可保存到下方选择的目标库')
        : '没有可导入的条目（请确认有「分类」列）');
  }

  function bindCourseDb() {
    var dbImpBtns = document.querySelectorAll('.imp-tabs button[data-dbimp]');
    for (var i = 0; i < dbImpBtns.length; i++) {
      dbImpBtns[i].addEventListener('click', function () {
        for (var k = 0; k < dbImpBtns.length; k++) dbImpBtns[k].classList.toggle('on', dbImpBtns[k] === this);
        var panes = document.querySelectorAll('.imp-pane[id^="dbp-"]');
        for (var p = 0; p < panes.length; p++) panes[p].classList.toggle('on', panes[p].id === 'dbp-' + this.dataset.dbimp);
      });
    }

    $('dbSelect').addEventListener('change', function () { Store.switchDb(this.value).then(loadAll); });
    $('dbNew').addEventListener('click', function () {
      var name = window.prompt('给新的分类库起个名字（如「2026春通识分类」「我校选修分类表」）：', '分类库' + (state.courseDb.databases.length + 1));
      if (name === null) return;
      Store.createDb(name.trim() || ('分类库' + (state.courseDb.databases.length + 1)))
        .then(function (id) { return Store.switchDb(id); }).then(loadAll);
    });
    $('dbRename').addEventListener('click', function () {
      var cur = activeDbObj().name;
      var name = window.prompt('重命名当前分类库：', cur);
      if (name === null) return;
      Store.renameDb(state.courseDb.activeId, name.trim() || cur).then(loadAll);
    });
    $('dbDelete').addEventListener('click', function () {
      if (state.courseDb.databases.length <= 1) { toast('至少保留一份分类库'); return; }
      confirmModal('删除分类库', '将删除「' + activeDbObj().name + '」及其全部 ' + (activeDbObj().entries || []).length + ' 条分类数据，其它分类库不受影响。确定继续吗？')
        .then(function (ok) {
          if (!ok) return;
          Store.deleteDb(state.courseDb.activeId).then(loadAll).catch(function (e) { toast(e.message || '删除失败'); });
        });
    });
    $('dbClear').addEventListener('click', function () {
      if (!(activeDbObj().entries || []).length) { toast('当前分类库为空'); return; }
      confirmModal('清空条目', '将删除「' + activeDbObj().name + '」中的全部 ' + (activeDbObj().entries || []).length + ' 条分类数据，确定继续吗？')
        .then(function (ok) { if (ok) Store.clearActiveDb().then(loadAll); });
    });

    $('dbImportConfirm').addEventListener('click', function () {
      var entries = state.dbImport || [];
      if (!entries.length) { alert('当前没有可导入的条目，请先解析 Excel / PDF 或手动录入。'); return; }
      var target = $('dbTarget').value;
      var p;
      if (target === '__new__') {
        var name = window.prompt('给新的分类库起个名字：', '分类库' + (state.courseDb.databases.length + 1));
        if (name === null) return;
        p = Store.createDb(name.trim() || ('分类库' + (state.courseDb.databases.length + 1)))
          .then(function (id) { return Store.saveDbEntries(id, entries, state.dbImportSource); });
      } else if (target === '__active__') {
        p = Store.saveDbEntries(state.courseDb.activeId, entries, state.dbImportSource);
      } else {
        p = Store.saveDbEntries(target, entries, state.dbImportSource);
      }
      p.then(function () {
        toast('已保存 ' + entries.length + ' 条到分类库');
        setDbImport([], state.dbImportSource, '已保存');
        return loadAll();
      }).catch(function (e) { alert('保存失败：' + (e && e.message ? e.message : e)); });
    });
  }

  function renderCourseDb() {
    var dbs = state.courseDb.databases || [];
    if ($('dbSelect')) {
      $('dbSelect').innerHTML = dbs.map(function (d) {
        return '<option value="' + esc(d.id) + '"' + (d.id === state.courseDb.activeId ? ' selected' : '') + '>' + esc(d.name) + '（' + ((d.entries || []).length) + '）</option>';
      }).join('');
    }
    var adb = activeDbObj();
    var entries = adb.entries || [];
    var cats = CPA.courseDb.collectDbCategories(adb);
    if ($('dbStats')) {
      $('dbStats').innerHTML = '共 ' + dbs.length + ' 份分类库 · 当前「' + esc(adb.name) + '」含 <b>' + entries.length
        + '</b> 条 · 分类 <b>' + cats.length + '</b> 个'
        + (cats.length ? '：' + cats.map(function (c) { return esc(c.category) + '(' + c.count + ')'; }).join('、') : '');
    }
    if ($('dbEntryCount')) $('dbEntryCount').textContent = entries.length ? '(' + entries.length + ' 条)' : '';
    if ($('dbEntryList')) {
      $('dbEntryList').innerHTML = entries.length ? entries.slice().sort(function (a, b) {
        return util.normalize(a.category) < util.normalize(b.category) ? -1 : 1;
      }).map(function (e) {
        return '<div class="item"><div class="it-main"><div class="it-h"><b>' + esc(e.name || '（无名称）') + '</b>'
          + (e.code ? '<span class="tagx">' + esc(e.code) + '</span>' : '')
          + (e.num ? '<span class="tagx num">' + esc(e.num) + '</span>' : '')
          + '<span class="tagx dbtag">' + esc(e.category) + '</span></div>'
          + (e.note ? '<div class="it-t">' + esc(e.note) + '</div>' : '')
          + '</div></div>';
      }).join('') : '<div class="empty">当前分类库还没有条目，导入或手动添加一些吧。</div>';
    }
    if ($('dbTarget')) {
      $('dbTarget').innerHTML = '<option value="__active__">当前：「' + esc(adb.name) + '」（覆盖）</option>'
        + dbs.map(function (d) { return '<option value="' + esc(d.id) + '">现有：「' + esc(d.name) + '」（覆盖）</option>'; }).join('')
        + '<option value="__new__">＋ 新建一份分类库</option>';
    }
    if ($('dbDelete')) $('dbDelete').disabled = dbs.length <= 1;
  }

  /* ---------- Excel / CSV 导入分类库 ---------- */
  function bindDbExcel() {
    if (!SS.XLSX_READY()) {
      $('dbLib').style.display = 'block';
      $('dbLib').textContent = '表格解析库未加载（vendor/xlsx.full.min.js 缺失），目前只能导入 .csv / .tsv / .txt。';
    }
    $('dbParse').addEventListener('click', function () {
      var f = $('dbFile').files && $('dbFile').files[0];
      if (!f) { alert('请选择表格文件'); return; }
      $('dbMsg').textContent = '读取中…';
      SS.parseFile(f).then(function (res) {
        state.dbExcel.sheets = res.sheets || [];
        $('dbSheet').innerHTML = state.dbExcel.sheets.map(function (s, i) {
          return '<option value="' + i + '">' + esc(s.name) + '（' + (s.rows ? s.rows.length : 0) + ' 行）</option>';
        }).join('');
        $('dbMsg').textContent = '共 ' + state.dbExcel.sheets.length + ' 个工作表'
          + (state.dbExcel.sheets[0] ? '，' + state.dbExcel.sheets[0].rows.length + ' 行' : '');
        loadDbExcelSheet();
      }).catch(function (e) {
        $('dbMsg').textContent = '读取失败：' + (e && e.message ? e.message : e);
      });
    });
    $('dbSheet').addEventListener('change', loadDbExcelSheet);
    $('dbHeaderRow').addEventListener('change', loadDbExcelSheet);
  }

  function loadDbExcelSheet() {
    var idx = parseInt($('dbSheet').value || '0', 10);
    var sheet = state.dbExcel.sheets[idx];
    if (!sheet) return;
    var hRow = parseInt($('dbHeaderRow').value || '0', 10);
    var headers = [];
    var rows = sheet.rows.slice();
    if (hRow >= 0 && rows.length > hRow) {
      headers = rows[hRow].slice();
      rows = rows.slice(hRow + 1);
    } else {
      headers = SS.detectHeader(rows, CPA.courseDb.fieldFromHeader);
      if (headers.length) rows = rows.slice(1);
    }
    renderDbMapping('dbPreview', rows, headers);
  }

  // 列字段映射 + 实时预览（与课程导入的 renderColumnMapping 同思路，但产出分类库条目）
  function renderDbMapping(containerId, rows, headers) {
    var box = $(containerId);
    if (!rows || !rows.length) { box.style.display = 'none'; return; }
    var width = 0;
    rows.forEach(function (r) { if (r.length > width) width = r.length; });
    if (headers && headers.length > width) width = headers.length;

    var mapping = CPA.courseDb.autoMap(headers, rows);
    var html = '<div style="font-weight:600;margin:0 0 6px;font-size:12px;color:#374151">列字段映射（请确认「分类」列已正确指定）</div>';
    html += '<table><thead><tr><th style="width:40px">列</th><th>示例内容</th><th style="width:180px">字段</th></tr></thead><tbody>';
    for (var c = 0; c < width; c++) {
      var sample = '';
      for (var r = 0; r < rows.length && !sample; r++) sample = rows[r] ? rows[r][c] : '';
      html += '<tr><td class="muted">' + (c + 1) + '</td>'
        + '<td>' + esc((headers && headers[c] ? '【' + headers[c] + '】' : '') + (sample || '（空）')) + '</td>'
        + '<td><select class="cm" data-c="' + c + '">'
        + CPA.courseDb.FIELDS.map(function (f) {
          return '<option value="' + f.key + '"' + (mapping[c] === f.key ? ' selected' : '') + '>' + esc(f.label) + '</option>';
        }).join('')
        + '</select></td></tr>';
    }
    html += '</tbody></table>';
    html += '<div id="dbmPrev" style="margin-top:10px"></div>';
    box.innerHTML = html;
    box.style.display = 'block';

    var sels = box.querySelectorAll('.cm');
    function currentMapping() {
      var m = {};
      for (var i = 0; i < sels.length; i++) m[+sels[i].dataset.c] = sels[i].value;
      return m;
    }
    function refresh() {
      var entries = CPA.courseDb.rowsToEntries(rows, currentMapping());
      state.dbImport = entries;
      var prev = box.querySelector('#dbmPrev');
      if (!entries.length) {
        prev.innerHTML = '<div class="empty">尚未解析出条目，请确认「分类」列已正确指定（每行需有分类，且代码/名称至少其一）。</div>';
      } else {
        renderDbEntriesEditable(prev, entries, 'excel');
      }
      setDbImport(entries, 'excel', '');
    }
    for (var i = 0; i < sels.length; i++) sels[i].addEventListener('change', refresh);
    refresh();
  }

  /* ---------- PDF 导入分类库 ---------- */
  function bindDbPdf() {
    $('pdfParse').addEventListener('click', function () {
      var f = $('pdfFile').files && $('pdfFile').files[0];
      if (!f) { alert('请选择 PDF 文件'); return; }
      var mode = $('pdfMode').value;
      var analyze = ($('pdfAnalyzeMode') && $('pdfAnalyzeMode').value) || 'auto';
      $('pdfMsg').textContent = '处理中…';
      doPdf(f, mode).then(function (text) {
        var entries = CPA.courseDb.parsePdfText(text, analyze);
        setDbImport(entries, 'pdf', '');
        renderPdfPreview(entries);
        $('pdfMsg').textContent = entries.length
          ? ('解析出 ' + entries.length + ' 条分类条目')
          : '未从文字中解析出分类条目，可改用「解析粘贴的文字」、切换「解析模式」，或确认 PDF 是否为扫描件（需 OCR）。';
      }).catch(function (e) {
        $('pdfMsg').textContent = '失败：' + (e && e.message ? e.message : e);
      });
    });
    $('pdfParseText').addEventListener('click', function () {
      var text = $('pdfText').value;
      if (!text.trim()) { alert('请先粘贴 PDF 文字'); return; }
      var analyze = ($('pdfAnalyzeMode') && $('pdfAnalyzeMode').value) || 'auto';
      var entries = CPA.courseDb.parsePdfText(text, analyze);
      setDbImport(entries, 'pdf', '');
      renderPdfPreview(entries);
      $('pdfMsg').textContent = entries.length
        ? ('解析出 ' + entries.length + ' 条分类条目')
        : '未解析出分类条目，请尝试切换「解析模式」，或确认文字中包含「分类标题 + 课程」结构。';
    });
  }

  function doPdf(file, mode) {
    if (mode === 'ocr') {
      if (!state.settings.ocr || (state.settings.ocr.provider !== 'local' && state.settings.ocr.provider !== 'cloud')) {
        return Promise.reject(new Error('请先在「设置」页启用 OCR（本地 tesseract 或云端 API）'));
      }
      return CPA.courseDb.ocrPdf(file, state.settings.ocr, function (st) { $('pdfMsg').textContent = 'OCR：' + st; });
    }
    if (CPA.courseDb.PDF_READY()) {
      return CPA.courseDb.pdfToText(file).catch(function (e) {
        if (mode === 'text') throw e;
        throw new Error('文本抽取失败（可能是扫描件）：' + (e && e.message ? e.message : e)
          + '。请在「识别方式」选「扫描件（逐页 OCR）」并先在设置启用 OCR。');
      });
    }
    return Promise.reject(new Error('PDF 解析库未加载（vendor/pdf.min.js 缺失），请用「粘贴文字」方式解析。'));
  }

  function renderPdfPreview(entries) {
    var box = $('pdfPreview');
    renderDbEntriesEditable(box, entries, 'pdf');
  }

  // 可编辑的分类库条目预览：就地修改代码/编号/名称/分类，实时同步到 state.dbImport
  function renderDbEntriesEditable(box, entries, source) {
    if (!entries || !entries.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
    box.style.display = 'block';
    function collect() {
      var rows = box.querySelectorAll('tbody tr');
      var out = [];
      for (var i = 0; i < rows.length; i++) {
        var ins = rows[i].querySelectorAll('input');
        var code = util.normalize(ins[0].value), num = util.normalize(ins[1].value),
          name = util.normalize(ins[2].value), cat = util.normalize(ins[3].value);
        if (!cat) continue;
        if (!name && !code && !num) continue;
        out.push({ code: code, num: num, name: name, category: cat, note: '' });
      }
      return out;
    }
    function apply() {
      var es = collect();
      setDbImport(es, source, '');
      var cnt = box.querySelector('.db-edt-cnt'); if (cnt) cnt.textContent = es.length;
    }
    function bindRow(tr) {
      var ins = tr.querySelectorAll('input');
      for (var i = 0; i < ins.length; i++) ins[i].addEventListener('input', apply);
      tr.querySelector('.edt-del').addEventListener('click', function () { tr.remove(); apply(); });
    }
    function addRow(p) {
      var tr = document.createElement('tr');
      tr.innerHTML = '<td><input type="text" value="' + esc((p && p.code) || '') + '"></td>'
        + '<td><input type="text" value="' + esc((p && p.num) || '') + '"></td>'
        + '<td><input type="text" value="' + esc((p && p.name) || '') + '"></td>'
        + '<td><input type="text" value="' + esc((p && p.category) || '') + '"></td>'
        + '<td class="act"><button type="button" class="d sm edt-del" title="删除此行">✕</button></td>';
      box.querySelector('tbody').appendChild(tr);
      bindRow(tr);
      tr.querySelector('input').focus();
    }
    var html = '<div class="muted" style="margin-bottom:5px">预览（可直接修改，共 <span class="db-edt-cnt">' + entries.length + '</span> 条；分类为空的行不会导入）</div>';
    html += '<table class="db-edt"><thead><tr><th>课程代码</th><th>课程编号</th><th>课程名称</th><th>分类（必填）</th><th></th></tr></thead><tbody>';
    entries.forEach(function (e) {
      html += '<tr>'
        + '<td><input type="text" value="' + esc(e.code || '') + '"></td>'
        + '<td><input type="text" value="' + esc(e.num || '') + '"></td>'
        + '<td><input type="text" value="' + esc(e.name || '') + '"></td>'
        + '<td><input type="text" value="' + esc(e.category || '') + '"></td>'
        + '<td class="act"><button type="button" class="d sm edt-del" title="删除此行">✕</button></td>'
        + '</tr>';
    });
    html += '</tbody></table>';
    html += '<button type="button" class="g sm db-edt-add" style="margin-top:6px">＋ 添加一行</button>';
    box.innerHTML = html;
    var rows = box.querySelectorAll('tbody tr');
    for (var i = 0; i < rows.length; i++) bindRow(rows[i]);
    box.querySelector('.db-edt-add').addEventListener('click', function () { addRow(); apply(); });
  }

  /* ---------- 手动录入分类库 ---------- */
  function bindDbManual() {
    $('dbManualAdd').addEventListener('click', function () { addManualDbRow(); });
    renderManualRows();
  }

  function renderManualRows() {
    $('dbManualRows').innerHTML = '';
    addManualDbRow();
  }

  function addManualDbRow(code, num, name, cat) {
    var row = document.createElement('div');
    row.className = 'dbtr';
    row.innerHTML = '<input type="text" placeholder="课程代码 MATH1001" value="' + esc(code || '') + '">'
      + '<input type="text" placeholder="课程编号 0003" value="' + esc(num || '') + '">'
      + '<input type="text" placeholder="如 高等数学A" value="' + esc(name || '') + '">'
      + '<input type="text" placeholder="如 数理基础类" value="' + esc(cat || '') + '">'
      + '<button class="d sm" type="button">删除</button>';
    row.querySelector('button').addEventListener('click', function () { row.remove(); refreshManual(); });
    var ins = row.querySelectorAll('input');
    for (var i = 0; i < ins.length; i++) ins[i].addEventListener('input', refreshManual);
    $('dbManualRows').appendChild(row);
    refreshManual();
  }

  function refreshManual() {
    var rows = $('dbManualRows').children;
    var entries = [];
    for (var i = 0; i < rows.length; i++) {
      var ins = rows[i].querySelectorAll('input');
      var code = util.normalize(ins[0].value), num = util.normalize(ins[1].value),
        name = util.normalize(ins[2].value), cat = util.normalize(ins[3].value);
      if (!cat) continue;
      if (!name && !code && !num) continue;
      entries.push({ code: code, num: num, name: name, category: cat, note: '' });
    }
    setDbImport(entries, 'manual', '');
  }

  /* ================= 设置 ================= */
  function buildPresetOptions() {
    var sel = $('presetSel');
    var html = '';
    for (var key in T.PRESETS) {
      if (Object.prototype.hasOwnProperty.call(T.PRESETS, key)) html += '<option value="' + key + '">' + esc(T.PRESETS[key].label) + '</option>';
    }
    sel.innerHTML = html;
    sel.value = state.settings.periodPreset || 'classic45';
    renderPeriodTable();
  }

  function renderPeriodTable() {
    $('periodTable').innerHTML = state.settings.periodTable.map(function (p, i) {
      return '<tr><td><span class="n">第' + (i + 1) + '节</span></td>'
        + '<td><input type="text" class="pstart" data-i="' + i + '" value="' + esc(p.start) + '"></td>'
        + '<td><input type="text" class="pend" data-i="' + i + '" value="' + esc(p.end) + '"></td></tr>';
    }).join('');
    renderPeriodSelects();
  }

  // 把节次表里用户尚未保存的输入值同步回内存状态（增加/删除节次前调用，避免覆盖已填内容）
  function syncPeriodTableFromDom() {
    var starts = document.querySelectorAll('#periodTable .pstart');
    var ends = document.querySelectorAll('#periodTable .pend');
    if (!starts.length) return;
    var next = [];
    for (var i = 0; i < starts.length; i++) {
      next.push({ n: i + 1, start: util.normalize(starts[i].value), end: util.normalize(ends[i].value) });
    }
    state.settings.periodTable = next;
  }

  function renderPeriodSelects() {
    // 记录当前选择，重绘后尽量还原，避免误清空用户已选的节次
    var prev = {};
    ['mP1', 'mP2', 'pkP1', 'pkP2'].forEach(function (id) { var el = $(id); if (el) prev[id] = el.value; });
    var opts = state.settings.periodTable.map(function (p) {
      return '<option value="' + p.n + '">' + p.n + '（' + p.start + '-' + p.end + '）</option>';
    }).join('');
    ['mP1', 'mP2', 'pkP1', 'pkP2'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.innerHTML = opts;
      if (prev[id] && el.querySelector('option[value="' + prev[id] + '"]')) el.value = prev[id];
    });
  }

  function bindSettings() {
    $('btnApplyPreset').addEventListener('click', function () {
      var preset = T.PRESETS[$('presetSel').value];
      if (!preset) return;
      state.settings.periodPreset = $('presetSel').value;
      state.settings.periodTable = preset.periods.map(function (p) { return { n: p.n, start: p.start, end: p.end }; });
      renderPeriodTable();
      $('periodMsg').textContent = '已套用，记得点「保存时间表」';
    });

    $('btnAddPeriod').addEventListener('click', function () {
      syncPeriodTableFromDom();            // 先读回未保存的编辑，避免被覆盖
      var t = state.settings.periodTable;
      var last = t[t.length - 1];
      var end = last ? util.hhmmToMinutes(last.end) : 510;
      var ns = (end < 0 ? 510 : end) + 10;
      t.push({ n: t.length + 1, start: util.minutesToHhmm(ns), end: util.minutesToHhmm(ns + 45) });
      renderPeriodTable();
      $('periodMsg').textContent = '已增加一节，记得点「保存时间表」';
    });

    $('btnDelPeriod').addEventListener('click', function () {
      if (state.settings.periodTable.length <= 1) return;
      syncPeriodTableFromDom();            // 先读回未保存的编辑，避免被覆盖
      state.settings.periodTable.pop();
      renderPeriodTable();
      $('periodMsg').textContent = '已减少一节，记得点「保存时间表」';
    });

    $('btnSavePeriod').addEventListener('click', function () {
      var starts = document.querySelectorAll('#periodTable .pstart');
      var ends = document.querySelectorAll('#periodTable .pend');
      var t = [];
      var bad = false;
      for (var i = 0; i < starts.length; i++) {
        var sv = util.normalize(starts[i].value);
        var ev = util.normalize(ends[i].value);
        if (util.hhmmToMinutes(sv) < 0 || util.hhmmToMinutes(ev) < 0) bad = true;
        t.push({ n: i + 1, start: sv, end: ev });
      }
      if (bad) { alert('时间格式应为 HH:MM，例如 08:00'); return; }
      state.settings.periodTable = t;
      Store.setSettings(state.settings).then(function () {
        $('periodMsg').textContent = '已保存';
        setTimeout(function () { $('periodMsg').textContent = ''; }, 2000);
        return loadAll();
      });
    });

    $('setStart').addEventListener('change', function () {
      state.settings.semesterStart = this.value;
      Store.setSettings(state.settings);
    });
    $('setWeekend').addEventListener('change', function () {
      state.settings.showWeekend = this.checked;
      Store.setSettings(state.settings).then(function () { renderMyGrid(); renderOverlay(); renderPickGrid(); });
    });
    $('setHide').addEventListener('change', function () {
      state.settings.hideUnmatched = this.checked;
      state.hideUnmatched = this.checked;
      $('fHide').checked = this.checked;
      Store.setSettings(state.settings).then(function () { renderScraped(); });
    });

    // OCR 设置
    $('ocrProvider').innerHTML = OCR.PROVIDERS.map(function (p) {
      return '<option value="' + p.key + '">' + esc(p.label) + '</option>';
    }).join('');
    $('ocrProvider').value = (state.settings.ocr && state.settings.ocr.provider) || 'none';
    $('ocrEndpoint').value = (state.settings.ocr && state.settings.ocr.endpoint) || '';
    $('ocrKey').value = (state.settings.ocr && state.settings.ocr.apiKey) || '';
    $('ocrHeaders').value = (state.settings.ocr && state.settings.ocr.extraHeaders) || '';
    $('ocrLocalHint').textContent = OCR.LOCAL_HINT;
    syncOcrPanels();
    $('ocrProvider').addEventListener('change', syncOcrPanels);

    $('btnOcrCheck').addEventListener('click', function () {
      $('ocrMsg').textContent = '检测中…';
      OCR.checkLocal().then(function (r) {
        var lines = r.files.map(function (f) {
          return (f.ok ? '✓ ' : '✗ ') + f.path + '（' + f.desc + '）' + (f.required ? '' : '，可选');
        });
        $('ocrLocalHint').textContent = (r.ready ? '本地 OCR 已就绪。\n\n' : '本地 OCR 尚不可用，缺少以下文件：\n\n')
          + lines.join('\n') + '\n\n' + OCR.LOCAL_HINT;
        $('ocrMsg').textContent = r.ready ? '本地模型已就绪' : '缺少 ' + r.missing.length + ' 个必需文件';
      });
    });

    $('btnOcrSave').addEventListener('click', function () {
      state.settings.ocr = {
        provider: $('ocrProvider').value,
        endpoint: $('ocrEndpoint').value.trim(),
        apiKey: $('ocrKey').value.trim(),
        extraHeaders: $('ocrHeaders').value
      };
      Store.setSettings(state.settings).then(function () {
        $('ocrMsg').textContent = '已保存';
        setTimeout(function () { $('ocrMsg').textContent = ''; }, 2000);
      });
    });

    $('btnExportAll').addEventListener('click', function () {
      Store.exportAll().then(function (data) {
        util.downloadFile('course-picker-backup.json', JSON.stringify(data, null, 2));
      });
    });
    $('btnImportAll').addEventListener('click', function () { $('fileImport').click(); });
    $('fileImport').addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var data = JSON.parse(String(reader.result));
          Store.importAll(data).then(Store.getSettings).then(function (s) {
            state.settings = s;
            state.hideUnmatched = s.hideUnmatched !== false;
            state.hideConflict = s.hideConflict === true;
            state.hideWarn = s.hideWarn === true;
            applySettingsToForm();
            return loadAll();
          }).then(function () { alert('导入成功'); });
        } catch (e) {
          alert('文件解析失败：' + e.message);
        }
      };
      reader.readAsText(f, 'utf-8');
      this.value = '';
    });

    $('btnClearMy').addEventListener('click', function () {
      if (!state.my.length) { toast('「' + activeSchName() + '」为空'); return; }
      confirmModal('清空课表', '将删除「' + activeSchName() + '」中已保存的全部 ' + state.my.length + ' 门课程，其它课表不受影响。此操作不可撤销。确定继续吗？')
        .then(function (ok) { if (ok) Store.clearMySchedule().then(loadAll); });
    });
    $('btnClearMap').addEventListener('click', function () {
      confirmModal('清空列映射规则', '将删除所有站点保存的列映射规则，下次抓取需重新点选列。确定继续吗？')
        .then(function (ok) {
          if (ok) chrome.storage.local.set({ cpa_mappings: {} }, function () { toast('已清空列映射规则'); });
        });
    });
  }

  function syncOcrPanels() {
    var v = $('ocrProvider').value;
    $('ocrCloudCfg').style.display = v === 'cloud' ? 'block' : 'none';
    $('ocrLocalCfg').style.display = v === 'local' ? 'block' : 'none';
  }

  function applySettingsToForm() {
    $('setStart').value = state.settings.semesterStart || '';
    $('setWeekend').checked = state.settings.showWeekend !== false;
    $('setHide').checked = state.settings.hideUnmatched !== false;
    $('fHide').checked = state.hideUnmatched;
    $('fHideConflict').checked = state.hideConflict;
    $('fHideWarn').checked = state.hideWarn;
    $('iStart').value = state.settings.semesterStart || '';
  }

  document.addEventListener('DOMContentLoaded', init);
})();
