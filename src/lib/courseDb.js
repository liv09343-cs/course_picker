/* 课程分类数据库：导入解析、与抓取课程匹配、PDF 文字提取与扫描件 OCR
 * 依赖：CPA.util, CPA.sheet（仅函数内使用，加载时不依赖 DOM / pdf.js）
 *
 * 数据库条目形状：
 *   { code:'MATH1001', num:'0003', name:'高等数学A', category:'数理基础类', note:'' }
 *
 * 两个标识符字段（互不冲突，可只填其一）：
 *   - code（课程代码）：字母+数字，如 MATH1001 / CS101；我校课程代码强制 4 个大写字母+数字
 *   - num （课程编号）：纯数字序号，如 0003；必须保留前导 0（这是字符串，切勿转成数字）
 * 匹配优先级：课程代码 → 课程编号(抓取课程的 serial) → 课程名称
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var util = CPA.util;
  var SS = CPA.sheet;
  var DB = (CPA.courseDb = {});

  /* ---------- 字段与表头识别（用于 Excel / CSV 导入的列映射） ---------- */
  DB.FIELDS = [
    { key: 'code', label: '课程代码（4个大写字母+数字，如 MATH1001）' },
    { key: 'num', label: '课程编号（纯数字序号，如 0003，保留前导0）' },
    { key: 'name', label: '课程名称' },
    { key: 'category', label: '分类（必填）' },
    { key: 'note', label: '备注' },
    { key: 'skip', label: '（不使用）' }
  ];

  // 顺序即优先级：category 必须早于 name，否则「课程类型」会被 name 规则里的「课程」抢走。
  // num（课程编号/序号）与 code（课程代码）分开：课程编号是纯数字序号，课程代码是字母+数字。
  var HEADER_RULES = [
    ['num', /课程编号|序号|课程序号|课程序号|课程号(?!\s*码)/],
    ['code', /课程代码|代码|课号|选课号|教学班号|课程编码|课程码/],
    ['category', /分类|类别|类型|课组|模块|分组|方向|系列|属[性类]|归类/],
    ['name', /课程名称|课程名|课名|科目|名称|课程/],
    ['note', /备注|说明|注释/]
  ];

  DB.fieldFromHeader = function (h) {
    h = util.normalize(h);
    if (!h) return '';
    for (var i = 0; i < HEADER_RULES.length; i++) {
      if (HEADER_RULES[i][1].test(h)) return HEADER_RULES[i][0];
    }
    return '';
  };

  // 表头 → 列字段映射（带内容兜底：代码列多为「字母+数字」，编号列为「4 位数字」，名称列为较长中文）
  DB.autoMap = function (headers, rows) {
    var map = {};
    if (headers && headers.length) {
      for (var i = 0; i < headers.length; i++) {
        var f = DB.fieldFromHeader(headers[i]);
        if (f && f !== 'skip') map[i] = f;
      }
    }
    if (!rows || !rows.length) return map;
    var n = Math.min(rows.length, 15);
    var width = rows[0] ? rows[0].length : 0;
    for (var c = 0; c < width; c++) {
      if (map[c]) continue;
      var codeHit = 0, numHit = 0, nameHit = 0;
      for (var r = 0; r < n; r++) {
        var v = rows[r] ? util.normalize(rows[r][c]) : '';
        if (!v) continue;
        if (/^[A-Za-z]{2,}-?\d{2,}$/.test(v)) codeHit++;        // 课程代码：字母+数字
        else if (/^\d{4}$/.test(v) || /^0\d{2,}$/.test(v)) numHit++; // 课程编号：4 位数字（含前导0）
        else if (/[一-龥]/.test(v) && v.length >= 3) nameHit++;
      }
      if (!map[c] && codeHit >= Math.ceil(n * 0.4)) map[c] = 'code';
      else if (!map[c] && numHit >= Math.ceil(n * 0.4)) map[c] = 'num';
      else if (!map[c] && nameHit >= Math.ceil(n * 0.4)) map[c] = 'name';
    }
    return map;
  };

  // 行（二维字符串）→ 分类库条目。category 缺失或 name/code/num 全空则跳过该行。
  DB.rowsToEntries = function (rows, mapping) {
    var out = [];
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      if (!row) continue;
      var obj = { code: '', num: '', name: '', category: '', note: '' };
      for (var c = 0; c < row.length; c++) {
        var f = mapping[c];
        if (!f || f === 'skip' || !row[c]) continue;
        obj[f] = obj[f] ? (obj[f] + ' ' + util.normalize(row[c])) : util.normalize(row[c]);
      }
      if (!obj.category) continue;            // 必须有分类列（用户需在映射里指定）
      if (!obj.name && !obj.code && !obj.num) continue;
      out.push({ code: obj.code, num: obj.num, name: obj.name, category: obj.category, note: obj.note });
    }
    return out;
  };

  /* ---------- 与抓取课程匹配 ---------- */
  // 同时建 code / num / name 三个索引。num 索引的键保留前导 0（字符串，不做数值转换）。
  function buildIndex(db) {
    var byCode = {}, byNum = {}, byName = {};
    (db.entries || []).forEach(function (e) {
      var code = util.normalize(e.code);
      var num = util.normalize(e.num);   // 保留前导 0
      var name = util.normalize(e.name);
      var cat = util.normalize(e.category);
      if (!cat) return;
      if (code && !byCode[code]) byCode[code] = cat;
      if (num && !byNum[num]) byNum[num] = cat;
      if (name && !byName[name]) byName[name] = cat;
    });
    return { byCode: byCode, byNum: byNum, byName: byName };
  }

  // 单课程匹配：课程代码 → 课程编号(抓取课程的 serial) → 课程名称
  DB.matchCategory = function (course, db) {
    if (!db || !db.entries || !db.entries.length) return '';
    var idx = buildIndex(db);
    var code = util.normalize(course.code);
    if (code && idx.byCode[code]) return idx.byCode[code];
    var num = util.normalize(course.serial || course.num || '');
    if (num && idx.byNum[num]) return idx.byNum[num];
    var name = util.normalize(course.name);
    if (name && idx.byName[name]) return idx.byName[name];
    return '';
  };

  // 批量匹配：返回 { 课程id: 分类 }
  DB.attachCategories = function (courses, db) {
    var map = {};
    if (!db || !db.entries || !db.entries.length) return map;
    var idx = buildIndex(db);
    (courses || []).forEach(function (c) {
      var cat = '';
      var code = util.normalize(c.code);
      if (code && idx.byCode[code]) cat = idx.byCode[code];
      if (!cat) {
        var num = util.normalize(c.serial || c.num || '');
        if (num && idx.byNum[num]) cat = idx.byNum[num];
      }
      if (!cat) {
        var name = util.normalize(c.name);
        if (name && idx.byName[name]) cat = idx.byName[name];
      }
      if (cat) map[c.id] = cat;
    });
    return map;
  };

  // 统计分类库里出现的分类及条目数
  DB.collectDbCategories = function (db) {
    var set = {};
    (db.entries || []).forEach(function (e) {
      var v = util.normalize(e.category);
      if (v) set[v] = (set[v] || 0) + 1;
    });
    return Object.keys(set).map(function (k) { return { category: k, count: set[k] }; })
      .sort(function (a, b) { return b.count - a.count; });
  };

  /* ---------- PDF 文字 → 分类条目（尽力解析，多模式） ----------
   * 不同学校排版差异很大，提供三种解析模式，UI 里可切换；默认 auto 先试分段目录，
   * 不足再回退字段块式：
   *   - sectioned：按「分类标题行 + 其下课程行（含代码/编号）」分段（最常见）
   *   - labeled ：按「空白行分块 + 标签：值」（部分学校把每门课拆成多行字段）
   * 解析结果会在 UI 中预览，用户可手工校正，因此此处只做尽量合理的猜测。
   */
  var MODES = ['auto', 'sectioned', 'labeled'];
  DB.PARSE_MODES = [
    { key: 'auto', label: '自动（先分段目录，不足再试字段块）' },
    { key: 'sectioned', label: '分段目录式（标题 + 课程行）' },
    { key: 'labeled', label: '字段块式（标签：值，空白行分块）' }
  ];
  DB.isParseMode = function (m) { return MODES.indexOf(m) >= 0; };

  /* 分类标题：覆盖多种编号格式
   *   （一）名称 / (一)名称        → 括号 + 中文/数字
   *   1. 名称 / 1、名称 / 五、名称  → 数字(含中文数字) + 点/顿号
   *   第一类 / 第3章 / 第（二）节    → 第…类/章/节
   *   #1 名称 / ＊2 名称           → # 或 ＊ 开头
   *   [1] 名称 / 【三】名称         → 方括号/书名号
   * 仅匹配半角点「.」，不匹配全角点「．」，以免误伤「1．某某类：包含……」说明。
   */
  var CAT_RE = /^\s*(?:[（(]\s*([0-9一二三四五六七八九十]+)\s*[)）]|([0-9]+|[一二三四五六七八九十]+)\s*[.、]|第\s*[（(]?\s*([0-9一二三四五六七八九十]+)\s*[)）]?\s*[类章节]|[#＊*]\s*([0-9一二三四五六七八九十]+)|[\[［【]\s*([0-9一二三四五六七八九十]+)\s*[\]］】])\s*(.+?)\s*$/;

  /* 课程行开头的标识符：课程代码（字母+数字）或课程编号（纯数字，含前导0）
   * 支持：行首直接写 / 括号包裹 / 「课程代码：」「课程编号：」标签 / 行尾代码。
   * 纯数字分支用 \d{3,8} 且不带小数点/连字符，并排除「1928 年」这类年份说明。 */
  var CODE_RE = /(?:[A-Za-z]{2,}[-_ ]?\d{2,})|\d{3,8}/;
  var CODE_AT_START_RE = /^\s*((?:[A-Za-z]{2,}[-_ ]?\d{2,})|\d{3,8})\b(?!\s*[年月份级])/;
  var CODE_IN_PAREN_RE = /[（(]\s*((?:[A-Za-z]{2,}[-_ ]?\d{2,})|\d{3,8})\s*[)）]/;
  var CODE_LABEL_RE = /课程(?:代码|编号)[：:]\s*((?:[A-Za-z]{2,}[-_ ]?\d{2,})|\d{3,8})/;
  var CODE_AT_END_RE = /((?:[A-Za-z]{2,}[-_ ]?\d{2,})|\d{3,8})\s*$/;

  /* 校区关键字：用于从被换行打散的合并行里切出课程名与备注 */
  var CAMPUS_RE = /(八里台校区|津南校区|其他校区|校本部|迎水道校区|泰达校区|翔安校区|紫金港校区|闵行校区|燕园校区|中关村校区)/;
  /* 院系尾缀：用于尽量切掉教师与院系，只保留课程名 */
  var DEPT_RE = /(学院|学部|中心|教务处|部)$/;
  /* 课程行噪音：列头 / 说明行 */
  var ROW_NOISE_RE = /课程名称|授课教师|开课院系|课程序号|课程代码|课程编号|序号/;

  function lastIdxWith(tokens, from, re) {
    for (var i = from; i >= 0; i--) if (re.test(tokens[i])) return i;
    return -1;
  }

  // 从「课程名 教师 院系」片段里尽量切出课程名（去掉院系，单教师情况同时去掉教师）
  function extractName(namePart) {
    var toks = String(namePart || '').trim().split(/\s+/).filter(Boolean);
    if (!toks.length) return '';
    var di = lastIdxWith(toks, toks.length - 1, DEPT_RE);
    var nameToks;
    if (di > 1) nameToks = toks.slice(0, di - 1);      // 院系前还有教师，连教师一起去掉
    else if (di === 1) nameToks = [toks[0]];           // 首词即课程名，次词即院系
    else nameToks = toks;                              // 没识别到院系，整段作课程名
    return nameToks.join(' ').trim();
  }

  // 从原始标识符串里拆出 code / num（字母→code，纯数字→num，保留前导0）
  function splitId(raw) {
    raw = util.normalize(raw).replace(/\s/g, '');
    if (/^[A-Za-z]/.test(raw)) return { code: raw, num: '' };
    return { code: '', num: raw };
  }

  // 把一个课程行片段（已含标识符）解析成 { code, num, name, note }
  function parseCourseLine(line, currentCat) {
    var code = '', num = '', note = '';
    // 优先取「课程代码：」「课程编号：」标签
    var lm = line.match(CODE_LABEL_RE);
    if (lm) { var sp = splitId(lm[1]); code = sp.code; num = sp.num; }
    // 行首标识符
    var sm = line.match(CODE_AT_START_RE);
    if (sm && !code && !num) { var sp2 = splitId(sm[1]); code = sp2.code; num = sp2.num; }
    // 括号包裹
    var pm = line.match(CODE_IN_PAREN_RE);
    if (pm && !code && !num) { var sp3 = splitId(pm[1]); code = sp3.code; num = sp3.num; }

    var rest = line;
    if (lm) rest = line.replace(CODE_LABEL_RE, ' ');
    else if (sm) rest = line.slice(sm[0].length);
    else if (pm) rest = line.replace(CODE_IN_PAREN_RE, ' ');

    // 行尾代码（课程名在前）
    if (!code && !num) {
      var em = rest.match(CODE_AT_END_RE);
      if (em) { var sp4 = splitId(em[1]); code = sp4.code; num = sp4.num; rest = rest.slice(0, em.index); }
    }

    var campusM = rest.match(CAMPUS_RE);
    var namePart;
    if (campusM) {
      namePart = rest.slice(0, campusM.index);
      note = util.normalize(rest.slice(campusM.index + campusM[0].length));
    } else {
      namePart = rest;
    }
    var name = extractName(namePart);
    if (code || num || name) return { code: code, num: num, name: name, category: currentCat, note: note };
    return null;
  }

  // 模式一：分段目录式（分类标题行 + 其下课程行）
  function parseSectioned(text) {
    var lines = String(text || '').split(/\r?\n/).map(function (l) { return util.normalize(l); });
    var entries = [];
    var currentCat = '';
    var buffer = null; // 当前正在合并的课程行（课程名/教师/备注被换行打散时）

    function flush() {
      if (!buffer) return;
      var e = parseCourseLine(buffer, currentCat);
      if (e) entries.push(e);
      buffer = null;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line) continue;
      var cm = CAT_RE.exec(line);
      if (cm) {
        flush();
        var cat = util.normalize(cm[6] || '');
        // 过滤目录「名称……页码」长串、列头标题
        if (cat && cat.length <= 30 && !ROW_NOISE_RE.test(cat)) currentCat = cat;
        continue;
      }
      if (CODE_AT_START_RE.test(line) || CODE_IN_PAREN_RE.test(line) || CODE_LABEL_RE.test(line)) {
        flush();
        buffer = line;
        continue;
      }
      if (buffer) buffer += ' ' + line; // 续行：合并到当前课程
    }
    flush();

    // 丢弃列头噪音行，并按 课程代码/编号 去重（保留首次出现）
    var seen = {};
    var out = [];
    for (var j = 0; j < entries.length; j++) {
      var e = entries[j];
      if (!e.category) continue;
      if (ROW_NOISE_RE.test(e.name)) continue;
      var key = e.code || e.num;
      if (key) { if (seen[key]) continue; seen[key] = true; }
      out.push(e);
    }
    return out;
  }

  // 模式二：字段块式（按空白行分块，块内用「标签：值」描述每门课）
  function parseLabeled(text) {
    var blocks = String(text || '').split(/\n\s*\n/);
    var entries = [];
    for (var b = 0; b < blocks.length; b++) {
      var code = '', num = '', name = '', category = '', note = '';
      var lines = blocks[b].split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var line = util.normalize(lines[i]);
        var m;
        if (m = line.match(/课程编号[：:]\s*(\d{3,8})/)) num = m[1];
        else if (m = line.match(/课程代码[：:]\s*([A-Za-z]{2,}[-_ ]?\d{2,})/)) code = m[1];
        else if (m = line.match(/(?:课程名称|名称|课名)[：:]\s*(.+)/)) name = m[1].trim();
        else if (m = line.match(/(?:课程类别|分类|类别|类型|模块|课组|通识模块)[：:]\s*(.+)/)) category = m[1].trim();
        else if (m = line.match(/(?:备注|说明|注释)[：:]\s*(.+)/)) note = m[1].trim();
      }
      if ((code || num) && name && category) {
        entries.push({ code: code, num: num, name: name, category: category, note: note });
      }
    }
    return entries;
  }

  DB.parsePdfText = function (text, mode) {
    mode = DB.isParseMode(mode) ? mode : 'auto';
    if (mode === 'labeled') return parseLabeled(text);
    if (mode === 'sectioned') return parseSectioned(text);
    // auto：先试分段目录，条目太少再回退字段块式
    var sec = parseSectioned(text);
    if (sec.length >= 5) return sec;
    var lbl = parseLabeled(text);
    return lbl.length > sec.length ? lbl : sec;
  };

  /* ---------- PDF 直接抽取 / 扫描件 OCR ---------- */
  DB.PDF_READY = function () {
    return typeof pdfjsLib !== 'undefined' && pdfjsLib.getDocument;
  };

  function ensureWorker() {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdf.worker.min.js');
      }
    } catch (e) { /* 忽略：worker 可从同域默认加载 */ }
  }

  // 文本型 PDF：抽取全部页文字（按行结构拼接），返回字符串
  DB.pdfToText = function (file) {
    if (!DB.PDF_READY()) return Promise.reject(new Error('PDF 解析库未加载（vendor/pdf.min.js 缺失）'));
    ensureWorker();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        pdfjsLib.getDocument({ data: new Uint8Array(fr.result) }).promise.then(function (pdf) {
          var texts = [];
          var chain = Promise.resolve();
          for (var pn = 1; pn <= pdf.numPages; pn++) {
            // 必须用 IIFE 捕获页码：var 无块级作用域，否则链式回调执行时 pn 已越界
            (function (pn) {
              chain = chain.then(function () {
                return pdf.getPage(pn).then(function (page) {
                  return page.getTextContent().then(function (content) {
                    var str = (content.items || []).map(function (it) {
                      return (it.str || '') + (it.hasEOL ? '\n' : '');
                    }).join('');
                    texts.push(str);
                  });
                });
              });
            })(pn);
          }
          chain.then(function () { resolve(texts.join('\n')); })
            .catch(function (e) { reject(e); });
        }).catch(function (e) { reject(e); });
      };
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  };

  // 图像预处理：转灰度 + 二值化（黑字白底），显著提升扫描件 OCR 准确率
  function binarizeCanvas(canvas) {
    try {
      var ctx = canvas.getContext('2d');
      var img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var d = img.data;
      for (var i = 0; i < d.length; i += 4) {
        var g = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        var v = g > 140 ? 255 : 0;
        d[i] = d[i + 1] = d[i + 2] = v;
      }
      ctx.putImageData(img, 0, 0);
    } catch (e) { /* 跨域/安全限制时跳过预处理，直接送原图 */ }
  }

  // 扫描件 PDF：逐页渲染为图片后调用已有 OCR（CPA.ocr）识别，返回拼接文字
  // onProgress(statusText, progress0to1)
  DB.ocrPdf = function (file, cfg, onProgress) {
    if (!DB.PDF_READY()) return Promise.reject(new Error('PDF 解析库未加载，无法分页渲染'));
    if (!cfg || (cfg.provider !== 'local' && cfg.provider !== 'cloud')) {
      return Promise.reject(new Error('请先在「设置」里启用 OCR（本地 tesseract 或云端 API）'));
    }
    ensureWorker();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () {
        pdfjsLib.getDocument({ data: new Uint8Array(fr.result) }).promise.then(function (pdf) {
          var out = [];
          var chain = Promise.resolve();
          for (var pn = 1; pn <= pdf.numPages; pn++) {
            (function (pn) {
              chain = chain.then(function () {
                if (onProgress) onProgress('渲染第 ' + pn + '/' + pdf.numPages + ' 页', (pn - 1) / pdf.numPages);
                return pdf.getPage(pn).then(function (page) {
                  var vp = page.getViewport({ scale: 3 });
                  var canvas = document.createElement('canvas');
                  canvas.width = Math.ceil(vp.width);
                  canvas.height = Math.ceil(vp.height);
                  var ctx = canvas.getContext('2d');
                  return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                    binarizeCanvas(canvas);
                    return new Promise(function (res) {
                      canvas.toBlob(function (blob) {
                        if (!blob) { out.push(''); res(); return; }
                        var f = new File([blob], 'page' + pn + '.png', { type: 'image/png' });
                        CPA.ocr.recognize(f, cfg, function (st) {
                          if (onProgress) onProgress('OCR 第 ' + pn + ' 页：' + st, (pn - 0.5) / pdf.numPages);
                        }).then(function (r) {
                          out.push(r.text || '');
                          res();
                        }).catch(function () { out.push(''); res(); }); // 单页失败不中断
                      }, 'image/png');
                    });
                  });
                });
              });
            })(pn);
          }
          chain.then(function () { resolve(out.join('\n')); }).catch(reject);
        }).catch(reject);
      };
      fr.onerror = function () { reject(new Error('文件读取失败')); };
      fr.readAsArrayBuffer(file);
    });
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
