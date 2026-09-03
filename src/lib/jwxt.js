/* 教务系统课表文本提取的纯函数（可单测，不依赖 DOM）
 * 由 page / 注入脚本调用，把「星期×节次」网格或列表转成
 * T.parseBulkText 能识别的整行文本（如「高等数学A 张三 周一第1-2节 教三301 1-16周」）。
 * 依赖：无
 */
(function (root) {
  'use strict';
  var CPA = (root.CPA = root.CPA || {});
  var JW = (CPA.jwxt = {});

  var WEEKDAY = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  JW.WEEKDAY = WEEKDAY;

  // 从一段表头/标签文字识别星期（1..7），识别不到返回 0
  JW.dayIndex = function (text) {
    if (!text) return 0;
    var t = String(text).replace(/\s/g, '');
    var m = t.match(/周\s*[一二三四五六日天]/);
    if (m) return { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 }[m[0].replace('周', '')] || 0;
    m = t.match(/星期\s*[一二三四五六日天]/);
    if (m) return { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 }[m[0].replace('星期', '')] || 0;
    return 0;
  };

  // 从节次标签识别起止节次 {start,end}，识别不到返回 null
  JW.periodRange = function (text) {
    if (!text) return null;
    var t = String(text).replace(/\s/g, '');
    var m = t.match(/(\d{1,2})\s*[-~到至—]\s*(\d{1,2})\s*节/);
    if (m) return { start: parseInt(m[1], 10), end: parseInt(m[2], 10) };
    m = t.match(/第\s*(\d{1,2})\s*节/);
    if (m) return { start: parseInt(m[1], 10), end: parseInt(m[1], 10) };
    m = t.match(/(\d{1,2})\s*节/);
    if (m) return { start: parseInt(m[1], 10), end: parseInt(m[1], 10) };
    return null;
  };

  // 把结构化课程块拼成 parseBulkText 友好的整行文本
  JW.formatCourseLine = function (o) {
    var parts = [o.name];
    if (o.teacher) parts.push(o.teacher);
    if (o.day) parts.push((WEEKDAY[o.day - 1] || ('周' + o.day)) + '第' + o.start + '-' + o.end + '节');
    else if (o.start) parts.push('第' + o.start + '-' + o.end + '节');
    if (o.location) parts.push(o.location);
    if (o.weeks) parts.push(o.weeks);
    return parts.filter(Boolean).join(' ');
  };

  // 把单元格文本拆成多个课程块（有些教务表格会把多门课堆在一个格子里）
  JW.splitCellText = function (text) {
    if (!text) return [];
    var raw = String(text).replace(/\r/g, '\n').replace(/[ \t]+/g, ' ').trim();
    if (!raw) return [];
    return raw.split(/\n(?:\s*\n)+/).map(function (b) {
      return b.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    }).filter(function (b) { return b && b.length; });
  };

  // 从多行文本块中解析出一门课的结构化字段（name/teacher/location/weeks）。
  // lines: 一个课程块内的非空文本行数组，如
  //   ["中国近现代史纲要", "(0274)", "（王亚杉）", "(1-17,津南公教楼C区401)"]
  JW.parseCourseBlock = function (lines) {
    if (!lines || !lines.length) return null;
    var name = '', code = '', teacher = '', location = '', weeks = '';

    // 第一行：课程名，可能带 (code)
    var first = lines[0].trim();
    var m = first.match(/^(.+?)\s*\((\d{3,6})\)\s*(.*)$/);
    if (m) {
      name = m[1].trim();
      code = m[2];
      var tail = m[3].trim();
      if (tail && /^[（(].*[）)]$|^[^（()）]+$/.test(tail)) {
        // 形如 "数据结构(2988)（刘明铭）" 或 "数据结构(2988) 刘明铭"
        var tm = tail.match(/^[（(]\s*(.*?)\s*[）)]$/);
        if (tm) teacher = tm[1];
        else teacher = tail;
      }
    } else {
      name = first;
    }

    for (var i = 1; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;

      // 课程代码行（单独一行）
      var cm = line.match(/^\s*\(?\s*(\d{3,6})\s*\)?\s*$/);
      if (cm && !code) {
        code = cm[1];
        continue;
      }

      // 教师行：全角/半角括号包裹的短中文，或 2-4 字纯中文
      var tchM = line.match(/^[（(]\s*([^（）()]+?)\s*[）)]$/);
      var maybeTeacher = tchM ? tchM[1] : line;
      if (!teacher && /^[\u4e00-\u9fa5]{2,4}(?:[·\.][\u4e00-\u9fa5]{1,4})?$/.test(maybeTeacher) &&
          !/(课程|实验|上机|设计|实习|实训|星期|节|教学楼|楼|馆|室|区)/.test(maybeTeacher)) {
        teacher = maybeTeacher;
        continue;
      }

      // 周次+地点行，常见形式："(1-17,津南公教楼C区401)" / "1-17,津南公教楼C区401" / "津南公教楼C区401"
      var wkLoc = line.replace(/[\s\u3000]+/g, '');
      var wm = wkLoc.match(/^\(?([\d\-\u2013\u2014,，]+?)(?:周|\s)*[,，]\s*(.+?)\)?$/);
      if (wm) {
        weeks = wm[1].replace(/[，]/g, ',').replace(/[\u2013\u2014]/g, '-');
        if (!/周$/.test(weeks)) weeks += '周';
        location = wm[2].trim();
        continue;
      }

      // 只有周次
      var wm2 = wkLoc.match(/^\(?([\d\-\u2013\u2014,]+?)(?:周)?\)?$/);
      if (wm2 && !weeks) {
        weeks = wm2[1] + '周';
        continue;
      }

      // 只有地点
      if (!location && /[教图实验楼馆室场栋号院校区].*\d|\d+\s*[号楼室场]|校区|阶梯/.test(line)) {
        location = line.trim();
      }
    }

    if (!name) return null;
    return { name: name, code: code, teacher: teacher, location: location, weeks: weeks };
  };

  /* 各校解析微调钩子。通用提取已能覆盖大多数「星期×节次」网格；
   * 南开 eamis 课程块特征（样例 2026-09-02）：
   *   单元格 rowspan 跨多节，内容四行：课程名、(code)、（教师）、(周次,地点)。 */
  JW.HOST_HINTS = {
    'eamis.nankai.edu.cn': {
      note: '南开本科生教学服务；课表为「星期×节次」网格，课程块占多行多节，内容格式：课程名 (code) （教师） (周次,地点)',
      colOffset: 1
    }
  };

  JW.hostHint = function (host) {
    return (JW.HOST_HINTS && JW.HOST_HINTS[host]) || null;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
