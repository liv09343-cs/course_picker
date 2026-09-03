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

  /* 各校解析微调钩子。通用提取已能覆盖大多数「星期×节次」网格；
   * 南开 eamis 待用户提供样例后在此细化（如特定表头/列偏移/周次写法）。 */
  JW.HOST_HINTS = {
    'eamis.nankai.edu.cn': { note: '南开本科生教学服务；通用网格提取，待样例校准', colOffset: 1 }
  };

  JW.hostHint = function (host) {
    return (JW.HOST_HINTS && JW.HOST_HINTS[host]) || null;
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
