/* OCR 接入层
 * 提供三种模式：
 *   none  —— 不使用 OCR，走「图片对照录入」
 *   local —— 本地 tesseract.js（需用户自行把识别引擎放进 vendor 目录）
 *   cloud —— 云端 OCR API（用户在设置里配置 endpoint / Key）
 * 依赖：CPA.util
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var O = (CPA.ocr = {});

  O.PROVIDERS = [
    { key: 'none', label: '不使用 OCR（图片对照录入）' },
    { key: 'local', label: '本地 OCR（tesseract.js）' },
    { key: 'cloud', label: '云端 OCR API' }
  ];

  // 本地 OCR 需要的文件（相对于扩展根目录）
  var LOCAL_FILES = [
    { path: 'vendor/tesseract/tesseract.min.js', required: true, desc: 'OCR 引擎主脚本' },
    { path: 'vendor/tesseract/worker.min.js', required: true, desc: 'Worker 脚本' },
    { path: 'vendor/tessdata/chi_sim.traineddata.gz', required: true, desc: '简体中文识别模型（约 25MB）' },
    { path: 'vendor/tessdata/eng.traineddata.gz', required: false, desc: '英文识别模型（可选）' }
  ];
  O.LOCAL_FILES = LOCAL_FILES;

  O.LOCAL_HINT = [
    '本地 OCR（tesseract.js，完全离线、不上传任何数据）需要以下资源，可由脚本一键拉取：',
    '  在仓库根目录执行： python tools/fetch_ocr_assets.py',
    '该脚本会把这些文件下载到插件目录（约 25MB，仅首次需要）：',
    '  vendor/tesseract/tesseract.min.js、worker.min.js、tesseract-core.wasm(.js)',
    '  vendor/tessdata/chi_sim.traineddata.gz（简体中文模型，必选）、eng.traineddata.gz（英文，可选）',
    '放置完成后回到 edge://extensions/ 重新加载插件，并在「设置」里把 OCR 方式选为「本地 OCR」即可。',
    '说明：本地 OCR 对扫描件中文的识别率一般，复杂排版建议先转文字 PDF（pdf.js 可直接抽取）或用云端 OCR。'
  ].join('\n');

  function extUrl(path) {
    return (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
      ? chrome.runtime.getURL(path) : path;
  }

  function head(path) {
    return fetch(extUrl(path), { method: 'GET', headers: { Range: 'bytes=0-0' } })
      .then(function (r) { return r.ok || r.status === 206; })
      .catch(function () { return false; });
  }

  O.checkLocal = function () {
    var checks = LOCAL_FILES.map(function (f) {
      return head(f.path).then(function (ok) {
        return { path: f.path, desc: f.desc, required: f.required, ok: ok };
      });
    });
    return Promise.all(checks).then(function (list) {
      var missing = list.filter(function (x) { return x.required && !x.ok; });
      return {
        ready: missing.length === 0,
        missing: missing,
        files: list,
        hint: O.LOCAL_HINT
      };
    });
  };

  function loadScript(url) {
    return new Promise(function (resolve, reject) {
      if (typeof Tesseract !== 'undefined') { resolve(); return; }
      var s = document.createElement('script');
      s.src = url;
      s.onload = function () { resolve(); };
      s.onerror = function () { reject(new Error('脚本加载失败：' + url)); };
      (document.head || document.documentElement).appendChild(s);
    });
  }

  function fileToDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result)); };
      fr.onerror = function () { reject(new Error('图片读取失败')); };
      fr.readAsDataURL(file);
    });
  }

  function base64Of(dataUrl) {
    var i = dataUrl.indexOf(',');
    return i >= 0 ? dataUrl.slice(i + 1) : dataUrl;
  }

  /* ---------- 本地 OCR ---------- */
  function recognizeLocal(file, onProgress) {
    return loadScript(extUrl('vendor/tesseract/tesseract.min.js')).then(function () {
      if (typeof Tesseract === 'undefined') {
        throw new Error('tesseract.js 未正确加载：请先运行 tools/fetch_ocr_assets.py 拉取本地 OCR 资源到 vendor/');
      }
      var base = extUrl('vendor/tesseract/');
      var langs = 'chi_sim+eng';
      return Tesseract.recognize(file, langs, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'tesseract-core.wasm.js',
        langPath: extUrl('vendor/tessdata'),
        gzip: true,
        logger: function (m) {
          if (onProgress && m && m.status) onProgress(m.status, m.progress || 0);
        }
      }).catch(function (e) {
        var msg = String((e && e.message) || e);
        if (msg.indexOf('chi_sim') !== -1 || msg.indexOf('traineddata') !== -1) {
          throw new Error('中文识别模型缺失：请运行 tools/fetch_ocr_assets.py 下载 vendor/tessdata/chi_sim.traineddata.gz');
        }
        throw e;
      }).then(function (res) {
        return { text: (res && res.data && res.data.text) || '', raw: res };
      });
    });
  }

  /* ---------- 云端 OCR ---------- */
  function parseExtraHeaders(text) {
    var out = {};
    String(text || '').split(/\r?\n/).forEach(function (line) {
      var i = line.indexOf(':');
      if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    });
    return out;
  }

  function extractText(json) {
    if (!json) return '';
    if (typeof json === 'string') return json;
    if (Array.isArray(json)) {
      return json.map(function (x) {
        return (x && (x.words || x.text || x.DetectedText)) || '';
      }).filter(Boolean).join('\n');
    }
    if (json.words_result) {
      return (json.words_result || []).map(function (w) { return w.words || ''; }).filter(Boolean).join('\n');
    }
    if (json.TextDetections) {
      return (json.TextDetections || []).map(function (w) { return w.DetectedText || ''; }).filter(Boolean).join('\n');
    }
    if (json.Response) return extractText(json.Response);
    if (json.result) return extractText(json.result);
    if (json.data) return extractText(json.data);
    if (typeof json.text === 'string') return json.text;
    return '';
  }
  O.extractText = extractText;

  function recognizeCloud(file, cfg) {
    if (!cfg || !cfg.endpoint) throw new Error('还没配置云端 OCR 接口地址，请到「设置」页填写');
    return fileToDataUrl(file).then(function (dataUrl) {
      var headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers['Authorization'] = cfg.apiKey;
      var extra = parseExtraHeaders(cfg.extraHeaders);
      for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) headers[k] = extra[k];

      return fetch(cfg.endpoint, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({ image: base64Of(dataUrl), base64: base64Of(dataUrl) })
      }).then(function (r) {
        if (!r.ok) throw new Error('OCR 接口返回 ' + r.status);
        return r.text();
      }).then(function (body) {
        var json = null;
        try { json = JSON.parse(body); } catch (e) { json = null; }
        var text = json ? extractText(json) : body;
        if (!text) throw new Error('未能从接口返回的文本中解析出内容：' + body.slice(0, 200));
        return { text: text, raw: json || body };
      });
    });
  }

  /*
   * file: File 对象
   * cfg : settings.ocr
   * onProgress(status, progress)
   */
  O.recognize = function (file, cfg, onProgress) {
    var provider = (cfg && cfg.provider) || 'none';
    if (provider === 'local') return recognizeLocal(file, onProgress);
    if (provider === 'cloud') return recognizeCloud(file, cfg);
    return Promise.reject(new Error('当前未启用 OCR，请到「设置」页选择识别方式，或直接用图片对照录入'));
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
