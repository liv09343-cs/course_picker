#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""JS 语法检查 + 核心逻辑单元测试（通过 dukpy 在 Duktape JS 引擎中运行）"""
import json
import os
import sys
import esprima
import dukpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

LIB_FILES = [
    'src/lib/util.js',
    'src/lib/time-parser.js',
    'src/lib/schedule.js',
    'src/lib/ics.js',
    'src/lib/store.js',
    'src/lib/spreadsheet.js',
    'src/lib/ocr.js',
    'src/lib/courseDb.js',
    'src/content/detector.js',
    'src/lib/jwxt.js',
]
ALL_FILES = LIB_FILES + [
    'src/content/panel.js',
    'src/content/injected.js',
    'src/content/extract-jwxt.js',
    'src/background/sw.js',
    'src/popup/popup.js',
    'src/page/page.js',
]


def check_syntax(path):
    full = os.path.join(ROOT, path)
    try:
        with open(full, 'r', encoding='utf-8') as f:
            code = f.read()
        esprima.parseScript(code)
        return None
    except Exception as e:
        return str(e)


def check_resources():
    """静态检查：依赖文件是否齐全、页面是否引用、版本号是否已升级（防止打包漏文件）"""
    problems = []
    for p in ['vendor/xlsx.full.min.js', 'vendor/pdf.min.js', 'vendor/pdf.worker.min.js',
              'src/lib/courseDb.js', 'src/lib/jwxt.js', 'src/content/extract-jwxt.js',
              'src/page/timetable.html']:
        full = os.path.join(ROOT, p)
        if not os.path.exists(full):
            problems.append('缺少文件: ' + p)
        elif os.path.getsize(full) == 0:
            problems.append('文件为空: ' + p)

    html_path = os.path.join(ROOT, 'src/page/timetable.html')
    if os.path.exists(html_path):
        with open(html_path, 'r', encoding='utf-8') as f:
            html = f.read()
        for frag, desc in [('../lib/courseDb.js', '分类库脚本'),
                           ('pdf.min.js', 'pdf.js'),
                           ('id="tab-courseDb"', '分类库面板'),
                           ('id="fDbCats"', '分类筛选组'),
                           ('data-tab="courseDb"', '分类库入口按钮'),
                           ('id="cartSelect"', '选课单切换下拉'),
                           ('id="cartNew"', '选课单新建按钮')]:
            if frag not in html:
                problems.append('timetable.html 缺少%s引用: %s' % (desc, frag))

    mpath = os.path.join(ROOT, 'manifest.json')
    if os.path.exists(mpath):
        with open(mpath, 'r', encoding='utf-8') as f:
            mani = json.load(f)
        ver = mani.get('version', '')
        if not ver.startswith('2.'):
            problems.append('manifest 版本未升到 2.x: ' + (ver or '(空)'))
    return problems


def load_libs():
    code = []
    # 注入内存版 chrome.storage，使 Store 的读写能在测试引擎中持久化
    stub = """
var __cpa_store = {};
var chrome = { storage: { local: {
  get: function(keys, cb){ var o={}; (keys||[]).forEach(function(k){ if(__cpa_store[k]!==undefined) o[k]=__cpa_store[k]; }); cb(o); },
  set: function(o, cb){ for(var k in o){ __cpa_store[k]=o[k]; } if(cb) cb(); },
  remove: function(k, cb){ (Array.isArray(k)?k:[k]).forEach(function(x){ delete __cpa_store[x]; }); if(cb) cb(); }
} } };
"""
    code.append(stub)
    for p in LIB_FILES:
        with open(os.path.join(ROOT, p), 'r', encoding='utf-8') as f:
            code.append(f.read())
    return '\n'.join(code)


def run_logic_tests(ctx):
    tests = []
    def t(name, expr, want_key=None, want_val=None):
        tests.append((name, expr, want_key, want_val))

    t('parse single', "(function(){var s=CPA.time.parseSessions('周一第1,2节{第1-16周}','',null)[0]; return [s.dayOfWeek, s.periodStart, s.periodEnd, s.weeks.length, s.timeKnown];})()",
      None, [1, 1, 2, 16, True])
    t('parse with separate weeks', "(function(){var s=CPA.time.parseSessions('周三 3-4节 教三301','1-16周',null)[0]; return [s.dayOfWeek, s.periodStart, s.periodEnd, s.weeks.length];})()",
      None, [3, 3, 4, 16])
    t('parse clock', "(function(){var s=CPA.time.parseSessions('星期三 08:00-09:40 (1-16周)','',null)[0]; return [s.dayOfWeek, s.timeStart, s.timeEnd, s.timeKnown];})()",
      None, [3, 480, 580, True])
    t('parse odd weeks', "(function(){var s=CPA.time.parseSessions('周四 9-10节 1-8周(单)','',null)[0]; return [s.dayOfWeek, s.weeks.join(','), s.parity];})()",
      None, [4, '1,3,5,7', 'odd'])
    t('parse multi day', "CPA.time.parseSessions('周一 1-2节;周三 3-4节','1-16周',null).length", None, 2)
    paste_sample = '高等数学A\t张三\t周一 1-2节\t教三301\t1-16周\n体育\t李四\t周三 5-6节\t体育馆\t1-8周'
    t('paste lines', "CPA.time.parseBulkText(%r,'',null).length" % paste_sample, None, 2)
    t('format weeks', "CPA.util.formatWeeks([1,2,3,5,8,10,11])", None, '1-3,5,8,10-11')
    t('minutes', "CPA.util.hhmmToMinutes('08:40')", None, 520)

    # conflict detection
    conflict_expr = """
(function(){
  var c1 = {name:'A', sessions:[{dayOfWeek:1, weeks:[1,2,3,4], periodStart:1, periodEnd:2, timeStart:480, timeEnd:580, timeKnown:true, weeksKnown:true}]};
  var c2 = {name:'B', sessions:[{dayOfWeek:1, weeks:[3,4,5], periodStart:2, periodEnd:3, timeStart:575, timeEnd:670, timeKnown:true, weeksKnown:true}]};
  return CPA.schedule.checkAgainstMySchedule(c2, [c1]).level;
})()
"""
    t('conflict detect', conflict_expr, None, 'conflict')

    # ICS parse
    ics_sample = """BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VEVENT
SUMMARY:高等数学
DTSTART:20260907T080000
DTEND:20260907T094000
RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=16
LOCATION:教三301
DESCRIPTION:张三
END:VEVENT
END:VCALENDAR"""
    t('ics parse', "CPA.ics.parse(%r, {semesterStart:'2026-09-07'}).courses.length" % ics_sample, None, 1)

    # ---- 新增：字段识别 ----
    t('field: 放课名额', "CPA.detect.fieldFromHeader('放课名额')", None, 'quota')
    t('field: 课程类型', "CPA.detect.fieldFromHeader('课程类型')", None, 'category')
    t('field: 授课地点', "CPA.detect.fieldFromHeader('授课地点')", None, 'location')
    t('field: 课程代码', "CPA.detect.fieldFromHeader('课程代码')", None, 'code')
    t('field: 课程序号', "CPA.detect.fieldFromHeader('课程序号')", None, 'serial')
    t('field: 序号', "CPA.detect.fieldFromHeader('序号')", None, 'serial')
    t('guess serial (pure digits)', "CPA.detect.guessByContent('20231045')", None, 'serial')
    t('guess code (letters+digits)', "CPA.detect.guessByContent('MATH1001')", None, 'code')
    t('normalize serial', "CPA.schedule.normalizeCourse({name:'x', serial:'20231045'}).serial", None, '20231045')
    t('field: 容量', "CPA.detect.fieldFromHeader('课容量')", None, 'capacity')
    t('field: 剩余', "CPA.detect.fieldFromHeader('课余量')", None, 'remaining')

    # ---- 新增：CSV 解析 ----
    csv_sample = '课程名,教师,上课时间,地点,"备注"\n高等数学A,张三,周一 1-2节,教三301,"含,逗号"\n大学英语,李四,周三 3-4节,外语楼205,\n'
    t('csv parse rows', "CPA.sheet.parseCSV(%r).length" % csv_sample, None, 3)
    t('csv quoted field', "CPA.sheet.parseCSV(%r)[1][4]" % csv_sample, None, '含,逗号')

    # ---- 新增：精细筛选 ----
    filter_expr = """
(function(){
  var list = [
    {name:'A', category:'通识选修课', location:'教三301', capacity:'120', quota:'30'},
    {name:'B', category:'专业必修课', location:'实验楼A102', capacity:'60', quota:'5'},
    {name:'C', category:'通识选修课', location:'教四402', capacity:'200', quota:'80'}
  ];
  var f1 = CPA.schedule.emptyFilter(); f1.categories = ['通识选修课'];
  var f2 = CPA.schedule.emptyFilter(); f2.quotaMin = 20;
  var f3 = CPA.schedule.emptyFilter(); f3.locationKeyword = '教三,教四';
  return [
    CPA.schedule.matchFilter(list[0], f1),
    CPA.schedule.matchFilter(list[1], f1),
    CPA.schedule.matchFilter(list[0], f2),
    CPA.schedule.matchFilter(list[1], f2),
    CPA.schedule.matchFilter(list[1], f3),
    CPA.schedule.matchFilter(list[2], f3),
    CPA.schedule.matchFilter(list[0], CPA.schedule.emptyFilter())
  ].join(',');
})()
"""
    t('filter rules', filter_expr, None, 'true,false,true,false,false,true,true')
    t('collect categories', "CPA.schedule.collectCategories([{category:'通识选修课'},{category:'专业必修课'},{category:'通识选修课'}]).length >= 2", None, True)
    t('num of field', "CPA.schedule.numOf('30/120')", None, 30)

    # ---- 新增：OCR 文本抽取 ----
    t('ocr extract baidu', "CPA.ocr.extractText({words_result:[{words:'高等数学'},{words:'教三301'}]})", None, '高等数学\n教三301')
    t('ocr extract tencent', "CPA.ocr.extractText({Response:{TextDetections:[{DetectedText:'A'},{DetectedText:'B'}]}})", None, 'A\nB')

    # ---- 新增：跨页抓取累加 + 去重指纹 ----
    fp_expr = """
(function(){
  function mk(name, code){ return CPA.schedule.normalizeCourse({name:name, code:code, sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2,timeStart:480,timeEnd:570,timeKnown:true,weeksKnown:true}]}, {}); }
  var a = mk('高等数学','MATH1001');
  var b = mk('高等数学','MATH1001');        // 完全相同的课程（不同页抓取）
  var c = mk('高等数学','MATH1002');        // 课程代码不同 -> 视为不同课程
  var d = mk('大学英语','MATH1001');        // 课程名不同
  return [
    CPA.store.courseFingerprint(a) === CPA.store.courseFingerprint(b),
    CPA.store.courseFingerprint(a) !== CPA.store.courseFingerprint(c),
    CPA.store.courseFingerprint(a) !== CPA.store.courseFingerprint(d)
  ].join(',');
})()
"""
    t('scrape dedup fingerprint', fp_expr, None, 'true,true,true')
    acc_expr = """
(function(){
  // 用真实后端 __cpa_store 同步模拟 addScraped 的累加+去重逻辑
  function mk(name, code){ return CPA.schedule.normalizeCourse({name:name, code:code, sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2,timeStart:480,timeEnd:570,timeKnown:true,weeksKnown:true}]}, {}); }
  function merge(list){
    var key='cpa_scraped';
    var existing = __cpa_store[key] ? __cpa_store[key] : [];
    var seen={}; existing.forEach(function(c){ seen[CPA.store.courseFingerprint(c)]=true; });
    var added=0, ex=0;
    list.forEach(function(c){ var fp=CPA.store.courseFingerprint(c); if(seen[fp]){ex++;} else {seen[fp]=true; existing.push(c); added++;} });
    __cpa_store[key]=existing;
    return [added, existing.length, ex];
  }
  __cpa_store['cpa_scraped']=[];
  var r1=merge([mk('A','C1'), mk('B','C2')]);   // 第一页抓取
  var r2=merge([mk('B','C2'), mk('C','C3')]);   // 第二页抓取：B 重复应被跳过
  return [r1[0], r1[1], r2[0], r2[2], r2[1]];
})()
"""
    t('scrape accumulate', acc_expr, None, [2, 2, 1, 1, 3])

    # ---- 新增：我的课表去重按「完整指纹」，同名不同时间不误并 ----
    my_dedup_expr = """
(function(){
  function mk(name, day, ps, pe){ return CPA.schedule.normalizeCourse({name:name, sessions:[{dayOfWeek:day,periodStart:ps,periodEnd:pe,timeStart:480,timeEnd:570,timeKnown:true,weeksKnown:true}]}, {}); }
  var a = mk('高等数学',1,1,2);
  var b = mk('高等数学',1,3,4);   // 同名、相邻节次 -> 应视为不同课程
  var c = mk('高等数学',1,1,2);   // 与 a 完全相同 -> 应视为重复
  return [CPA.store.courseFingerprint(a)!==CPA.store.courseFingerprint(b), CPA.store.courseFingerprint(a)===CPA.store.courseFingerprint(c)];
})()
"""
    t('my-schedule dedup by fingerprint', my_dedup_expr, None, [True, True])

    # ---- 新增：抓取列表单条删除机制 ----
    # dukpy 跨 evaljs 会 flush microtask，故 setup / call / verify 分三次求值，
    # 验证 Store.removeScraped 按 id 删除指定记录、保留其余。
    t('removeScraped setup', "__cpa_store['cpa_scraped']=[{id:'x1',name:'A'},{id:'x2',name:'B'},{id:'x3',name:'C'}]; true", None, True)
    t('removeScraped is function', "typeof CPA.store.removeScraped === 'function'", None, True)
    t('removeScraped call', "CPA.store.removeScraped('x2'); true", None, True)
    t('removeScraped keeps others, drops target', "__cpa_store['cpa_scraped'].map(function(c){return c.id;}).join(',')", None, 'x1,x3')

    # ---- 新增：多份课表（可切换、隔离、旧数据迁移、不可删最后一份） ----
    # dukpy 跨 evaljs 会 flush microtask，故 setup / call / verify 分次求值。
    t('multi-schedule migrate: flat array -> 1 schedule',
      "__cpa_store['cpa_mySchedule']=[{id:'a',name:'A',sessions:[]},{id:'b',name:'B',sessions:[]}]; true", None, True)
    t('multi-schedule getSchedules migrates',
      "CPA.store.getSchedules().then(function(s){ __cpa_store.__mig={n:s.schedules.length,a:s.activeId,c:s.schedules[0].courses.length}; }); true", None, True)
    t('multi-schedule migration result',
      "__cpa_store.__mig.n + ',' + __cpa_store.__mig.a + ',' + __cpa_store.__mig.c", None, '1,sch_default,2')

    t('multi-schedule setup for isolation',
      "delete __cpa_store['cpa_mySchedule']; true", None, True)
    t('multi-schedule create/switch/isolation',
      "CPA.store.addMyCourses([{id:'a',name:'A',sessions:[]}]).then(function(){return CPA.store.createSchedule('方案B');}).then(function(r){return CPA.store.switchSchedule(r.id);}).then(function(){return CPA.store.addMyCourses([{id:'b',name:'B',sessions:[]}]);}).then(function(){return CPA.store.switchSchedule('sch_default');}).then(function(){return CPA.store.getSchedules();}).then(function(s){__cpa_store.__iso={def:(s.schedules[0].courses||[]).length,total:s.schedules.length};}); true", None, True)
    t('multi-schedule isolation result',
      "__cpa_store.__iso.def + ',' + __cpa_store.__iso.total", None, '1,2')

    t('multi-schedule setup for delete',
      "delete __cpa_store['cpa_mySchedule']; true", None, True)
    t('multi-schedule delete keeps other + active switches',
      "CPA.store.createSchedule('方案B').then(function(r){return CPA.store.addMyCourses([{id:'a',name:'A',sessions:[]}]).then(function(){return r.id;});}).then(function(bid){return CPA.store.switchSchedule(bid);}).then(function(){return CPA.store.addMyCourses([{id:'b',name:'B',sessions:[]}]);}).then(function(){return CPA.store.switchSchedule('sch_default');}).then(function(){return CPA.store.deleteSchedule('sch_default');}).then(function(){return CPA.store.getSchedules();}).then(function(s){__cpa_store.__del={n:s.schedules.length,c:(s.schedules[0].courses||[]).length,a:s.activeId};}); true", None, True)
    t('multi-schedule delete result',
      "__cpa_store.__del.n + ',' + __cpa_store.__del.c + ',' + (__cpa_store.__del.a!=='sch_default')", None, '1,1,true')

    t('multi-schedule cannot delete last',
      "delete __cpa_store['cpa_mySchedule']; CPA.store.deleteSchedule('sch_default').then(function(){__cpa_store.__last='deleted';}).catch(function(){return CPA.store.getSchedules();}).then(function(s){__cpa_store.__last=(s.schedules.length===1)?'kept1':'bug';}); true", None, True)
    t('multi-schedule last-delete kept',
      "__cpa_store.__last", None, 'kept1')

    # ---- 新增：教务系统课表提取纯函数（jwxt.js，不依赖 DOM） ----
    t('jwxt dayIndex 周一', "CPA.jwxt.dayIndex('周一')", None, 1)
    t('jwxt dayIndex 星期三', "CPA.jwxt.dayIndex('星期三')", None, 3)
    t('jwxt dayIndex 周天', "CPA.jwxt.dayIndex('周天')", None, 7)
    t('jwxt dayIndex 无星期', "CPA.jwxt.dayIndex('高数')", None, 0)
    t('jwxt periodRange 第1-2节', "JSON.stringify(CPA.jwxt.periodRange('第1-2节'))", None, '{"start":1,"end":2}')
    t('jwxt periodRange 单节', "JSON.stringify(CPA.jwxt.periodRange('3节'))", None, '{"start":3,"end":3}')
    t('jwxt periodRange 无节次', "CPA.jwxt.periodRange('教三301')", None, None)
    t('jwxt formatCourseLine full',
      "CPA.jwxt.formatCourseLine({name:'高数',teacher:'张三',day:1,start:1,end:2,location:'教三301',weeks:'1-16周'})",
      None, '高数 张三 周一第1-2节 教三301 1-16周')
    t('jwxt hostHint nankai', "CPA.jwxt.hostHint('eamis.nankai.edu.cn').colOffset", None, 1)
    t('jwxt hostHint unknown', "CPA.jwxt.hostHint('other.edu.cn')", None, None)
    t('jwxt WEEKDAY count', "CPA.jwxt.WEEKDAY.length", None, 7)

    # ---- 新增：南开 eamis 样例课程块解析（基于 2026-09-02 截图） ----
    nku_block = ['中国近现代史纲要', '(0274)', '（王亚杉）', '(1-17,津南公教楼C区401)']
    t('jwxt parseCourseBlock nankai four lines',
      "JSON.stringify(CPA.jwxt.parseCourseBlock(%r))" % nku_block, None,
      '{"name":"中国近现代史纲要","code":"0274","teacher":"王亚杉","location":"津南公教楼C区401","weeks":"1-17周"}')

    nku_inline = ['数据结构(2988)（刘明铭）', '(1-17,津南公教楼C区219)']
    t('jwxt parseCourseBlock inline name+code+teacher',
      "JSON.stringify(CPA.jwxt.parseCourseBlock(%r))" % nku_inline, None,
      '{"name":"数据结构","code":"2988","teacher":"刘明铭","location":"津南公教楼C区219","weeks":"1-17周"}')

    nku_simple = ['游泳初级(2594)', '（孟宪禹）', '(1-16,津南体育馆游泳馆)']
    t('jwxt parseCourseBlock simple code teacher',
      "JSON.stringify(CPA.jwxt.parseCourseBlock(%r))" % nku_simple, None,
      '{"name":"游泳初级","code":"2594","teacher":"孟宪禹","location":"津南体育馆游泳馆","weeks":"1-16周"}')

    nku_3period = ['计算机网络(2987)', '（于婷）', '(9-16,津南实验楼A区315组2)']
    t('jwxt parseCourseBlock span 3 periods (Sun 11-13)',
      "CPA.jwxt.formatCourseLine(Object.assign(CPA.jwxt.parseCourseBlock(%r),{day:7,start:11,end:13}))" % nku_3period,
      None, '计算机网络 于婷 周日第11-13节 津南实验楼A区315组2 9-16周')

    nku_only_loc = ['形势与政策', '（张教授）', '津南公教楼B区214']
    t('jwxt parseCourseBlock only location no weeks',
      "JSON.stringify(CPA.jwxt.parseCourseBlock(%r))" % nku_only_loc, None,
      '{"name":"形势与政策","code":"","teacher":"张教授","location":"津南公教楼B区214","weeks":""}')

    nku_only_weeks = ['讲座', '（李教授）', '3-8周']
    t('jwxt parseCourseBlock only weeks no location',
      "JSON.stringify(CPA.jwxt.parseCourseBlock(%r))" % nku_only_weeks, None,
      '{"name":"讲座","code":"","teacher":"李教授","location":"","weeks":"3-8周"}')

    t('jwxt splitCellText splits double-newline blocks',
      "JSON.stringify(CPA.jwxt.splitCellText('A\\nB\\n\\nC\\nD'))", None,
      '[["A","B"],["C","D"]]')

    t('jwxt splitCellText normalizes spaces',
      "JSON.stringify(CPA.jwxt.splitCellText('  A  B\\nC  '))", None,
      '[["A B","C"]]')

    # ---- 新增：多份选课单（可切换、隔离、旧数据迁移、不可删最后一份） ----
    # dukpy 跨 evaljs 会 flush microtask，故 setup / call / verify 分次求值。
    t('multi-cart migrate: flat array -> 1 cart',
      "__cpa_store['cpa_cart']=[{id:'a',name:'A',sessions:[]},{id:'b',name:'B',sessions:[]}]; true", None, True)
    t('multi-cart getCarts migrates',
      "CPA.store.getCarts().then(function(s){ __cpa_store.__cmig={n:s.carts.length,a:s.activeId,c:s.carts[0].courses.length}; }); true", None, True)
    t('multi-cart migration result',
      "__cpa_store.__cmig.n + ',' + __cpa_store.__cmig.a + ',' + __cpa_store.__cmig.c", None, '1,cart_default,2')

    t('multi-cart setup for isolation',
      "delete __cpa_store['cpa_cart']; true", None, True)
    t('multi-cart create/switch/isolation',
      "CPA.store.addToCart({id:'a',name:'A',sessions:[]}).then(function(){return CPA.store.createCart('方案B');}).then(function(r){return CPA.store.switchCart(r.id);}).then(function(){return CPA.store.addToCart({id:'b',name:'B',sessions:[]});}).then(function(){return CPA.store.switchCart('cart_default');}).then(function(){return CPA.store.getCarts();}).then(function(s){__cpa_store.__ciso={def:(s.carts[0].courses||[]).length,total:s.carts.length};}); true", None, True)
    t('multi-cart isolation result',
      "__cpa_store.__ciso.def + ',' + __cpa_store.__ciso.total", None, '1,2')

    t('multi-cart setup for delete',
      "delete __cpa_store['cpa_cart']; true", None, True)
    t('multi-cart delete keeps other + active switches',
      "CPA.store.createCart('方案B').then(function(r){return CPA.store.addToCart({id:'a',name:'A',sessions:[]}).then(function(){return r.id;});}).then(function(bid){return CPA.store.switchCart(bid);}).then(function(){return CPA.store.addToCart({id:'b',name:'B',sessions:[]});}).then(function(){return CPA.store.switchCart('cart_default');}).then(function(){return CPA.store.deleteCart('cart_default');}).then(function(){return CPA.store.getCarts();}).then(function(s){__cpa_store.__cdel={n:s.carts.length,c:(s.carts[0].courses||[]).length,a:s.activeId};}); true", None, True)
    t('multi-cart delete result',
      "__cpa_store.__cdel.n + ',' + __cpa_store.__cdel.c + ',' + (__cpa_store.__cdel.a!=='cart_default')", None, '1,1,true')

    t('multi-cart cannot delete last',
      "delete __cpa_store['cpa_cart']; CPA.store.deleteCart('cart_default').then(function(){__cpa_store.__clast='deleted';}).catch(function(){return CPA.store.getCarts();}).then(function(s){__cpa_store.__clast=(s.carts.length===1)?'kept1':'bug';}); true", None, True)
    t('multi-cart last-delete kept',
      "__cpa_store.__clast", None, 'kept1')

    # ---- 新增：冲突对照视图 / 课表网格覆盖（每节课次都要有色块） ----
    grid_2p = """
(function(){
  var c={name:'高数',color:'#3b82f6',location:'教三301',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  return (h.match(/class="gb/g)||[]).length;
})()
"""
    t('grid 2-period course -> 2 blocks', grid_2p, None, 2)

    grid_1p = """
(function(){
  var c={name:'体育',color:'#3b82f6',sessions:[{dayOfWeek:3,periodStart:5,periodEnd:5}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  return (h.match(/class="gb/g)||[]).length;
})()
"""
    t('grid 1-period course -> 1 block', grid_1p, None, 1)

    grid_cont = """
(function(){
  var c={name:'高数',color:'#3b82f6',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  return h.indexOf('高数')>-1 && ((h.match(/gb cont/g)||[]).length===1);
})()
"""
    t('grid continuation block carries course name', grid_cont, None, True)

    grid_2day = """
(function(){
  var c={name:'英语',color:'#3b82f6',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2},{dayOfWeek:3,periodStart:3,periodEnd:4}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  return (h.match(/class="gb/g)||[]).length;
})()
"""
    t('grid 2-session course -> 4 blocks', grid_2day, None, 4)

    grid_ov = """
(function(){
  var c={name:'高数',color:'#3b82f6',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  var noOv=(h.match(/gb ov/g)||[]).length;
  var ov={}; ov[c.id]=true;
  var h2=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:ov,conflictSessions:[]});
  return noOv===0 && (h2.match(/gb ov/g)||[]).length===2;
})()
"""
    t('grid overlay dashed applies to all blocks', grid_ov, None, True)

    # ---- 新增：列数必须与星期列数量一致，否则周末隐藏时整张课表错位 ----
    grid_cols_hide = """
(function(){
  var c={name:'高数',color:'#3b82f6',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:1}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  // 隐藏周末：节次列+5 星期列=6 列；表头 .gh 应为 6 个，且模板 repeat(5,
  var gh=(h.match(/class="gh"/g)||[]).length;
  return h.indexOf('repeat(5,')>0 && gh===6;
})()
"""
    t('grid hidden-weekend uses 6 columns / 6 headers', grid_cols_hide, None, True)

    grid_cols_show = """
(function(){
  var c={name:'高数',color:'#3b82f6',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:1}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:true,overlaySet:{},conflictSessions:[]});
  var gh=(h.match(/class="gh"/g)||[]).length;
  return h.indexOf('repeat(7,')>0 && gh===8;
})()
"""
    t('grid shown-weekend uses 8 columns / 8 headers', grid_cols_show, None, True)

    grid_sat_hide = """
(function(){
  var c={name:'周六课',color:'#3b82f6',sessions:[{dayOfWeek:6,periodStart:1,periodEnd:1}]};
  // 隐藏周末时，周六的课不应出现在网格里（不会被错放到工作日列）
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});
  return (h.match(/class="gb/g)||[]).length===0;
})()
"""
    t('grid hidden-weekend drops Saturday course (no wrong-column placement)', grid_sat_hide, None, True)

    grid_sat_show = """
(function(){
  var c={name:'周六课',color:'#3b82f6',sessions:[{dayOfWeek:6,periodStart:1,periodEnd:1}]};
  var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:true,overlaySet:{},conflictSessions:[]});
  return (h.match(/class="gb/g)||[]).length===1;
})()
"""
    t('grid shown-weekend shows Saturday course', grid_sat_show, None, True)

    # ---- 新增：归位以"实际上课时刻"为准，修正节次号错配导致的错位 ----
    # 场景：抓取时用了与当前表不一致的节次表，把 19:00-20:40 映射成了 7-8 节
    # （periodStart=7），但用户当前表 9-10 节才是 19:00-20:40。
    # 期望：按时钟时刻重新定位，落在 9-10 而非错位的 7-8。
    def grid_rows_of(name, course_js):
        return "(function(){" \
            "var c=%s;" \
            "var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});" \
            "var rows=h.split('<div class=\"gt\">'); var found=[];" \
            "for(var i=1;i<rows.length;i++){ if(rows[i].indexOf(%r)>-1){ var m=/<b>(\\d+)<\\/b>/.exec(rows[i]); if(m) found.push(parseInt(m[1],10)); } }" \
            "return found.join(',');" \
            "})()" % (course_js, name)

    stale_clk = "{name:'夜课',color:'#3b82f6',sessions:[{dayOfWeek:3,periodStart:7,periodEnd:8,timeStart:1140,timeEnd:1240,timeKnown:true}]}"
    t('grid stale period number re-maps to correct rows by clock', grid_rows_of('夜课', stale_clk), None, '9,10')

    good_clk = "{name:'夜课2',color:'#3b82f6',sessions:[{dayOfWeek:3,periodStart:9,periodEnd:10,timeStart:1140,timeEnd:1240,timeKnown:true}]}"
    t('grid period+clock 9-10 stays at 9-10', grid_rows_of('夜课2', good_clk), None, '9,10')

    pure_per = "{name:'夜课3',color:'#3b82f6',sessions:[{dayOfWeek:3,periodStart:9,periodEnd:10}]}"
    t('grid pure period 9-10 stays at 9-10', grid_rows_of('夜课3', pure_per), None, '9,10')

    # _my 标记：选课单网格把「已有课表」作为弱化底图叠加
    t('grid marks _my course with myc class and muted background',
      "(function(){var c={id:'old',name:'已修课',color:'#3b82f6',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2}]}; c._my=true;"
      "var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});"
      "return (h.indexOf('myc')!==-1 && h.indexOf('#e2e8f0')!==-1)?'yes':'no';})()",
      None, 'yes')
    t('grid normal course NOT marked myc',
      "(function(){var c={id:'n',name:'新课',sessions:[{dayOfWeek:1,periodStart:1,periodEnd:2}]};"
      "var h=CPA.schedule.renderGridHtml([c],{periodTable:CPA.time.DEFAULT_PERIODS,showWeekend:false,overlaySet:{},conflictSessions:[]});"
      "return h.indexOf('myc')===-1?'yes':'no';})()",
      None, 'yes')

    # ================= v2.0.0：课程分类库（导入 / 匹配 / 筛选 / 多份库） =================
    # ---- 表头识别：category 必须优先于 name，否则「课程类型」会被「课程」抢走 ----
    t('db field: 课程代码', "CPA.courseDb.fieldFromHeader('课程代码')", None, 'code')
    t('db field: 课程名称', "CPA.courseDb.fieldFromHeader('课程名称')", None, 'name')
    t('db field: 分类', "CPA.courseDb.fieldFromHeader('分类')", None, 'category')
    t('db field: 课程类型 -> category (not name)', "CPA.courseDb.fieldFromHeader('课程类型')", None, 'category')
    t('db field: 课组 -> category', "CPA.courseDb.fieldFromHeader('所属课组')", None, 'category')
    t('db field: 备注', "CPA.courseDb.fieldFromHeader('备注')", None, 'note')

    automap_expr = """
(function(){
  var m=CPA.courseDb.autoMap(['课程代码','课程名称','所属课组'],
    [['MATH1001','高等数学A','数理类'],['PHYS1002','大学物理','数理类']]);
  return [m[0],m[1],m[2]].join(',');
})()
"""
    t('db autoMap by header', automap_expr, None, 'code,name,category')

    automap2 = """
(function(){
  // 表头无意义时靠内容兜底：字母+数字列判为代码，较长中文列判为名称
  var m=CPA.courseDb.autoMap(['A','B'],
    [['MATH1001','高等数学A'],['PHYS1002','大学物理'],['CHEM1003','普通化学']]);
  return [m[0]||'',m[1]||''].join(',');
})()
"""
    t('db autoMap by content fallback', automap2, None, 'code,name')

    rows2e = """
(function(){
  var mapping={0:'code',1:'name',2:'category'};
  var rows=[['MATH1001','高等数学A','数理类'],['','','数理类'],['PHYS1002','大学物理',''],['','大学英语','人文类']];
  var e=CPA.courseDb.rowsToEntries(rows, mapping);
  return [e.length, e[0].category, e[1].name, e[1].code].join(',');
})()
"""
    t('db rowsToEntries skips rows without category / without name+code', rows2e, None, '2,数理类,大学英语,')

    # ---- 与抓取课程匹配：代码为主键，名称为辅助 ----
    match_expr = """
(function(){
  var db={entries:[{code:'MATH1001',name:'高等数学A',category:'数理类'},{code:'',name:'中国古代文学',category:'人文类'}]};
  return [
    CPA.courseDb.matchCategory({code:'MATH1001',name:'高数(甲)'}, db),
    CPA.courseDb.matchCategory({code:'',name:'中国古代文学'}, db),
    CPA.courseDb.matchCategory({code:'XX9999',name:'未知课'}, db),
    CPA.courseDb.matchCategory({code:'MATH1001'}, {entries:[]})
  ].join('|');
})()
"""
    t('db matchCategory: code first, name fallback', match_expr, None, '数理类|人文类||')

    # 课程编号（纯数字序号，对应抓取课程的 serial）也能匹配，且优先于名称
    num_match_expr = """
(function(){
  var db={entries:[{code:'',num:'0003',name:'大学生礼仪素养提升',category:'公能类'}]};
  return [
    CPA.courseDb.matchCategory({serial:'0003',name:'礼仪'}, db),
    CPA.courseDb.matchCategory({serial:'0042',name:'其他'}, db),
    CPA.courseDb.matchCategory({code:'MATH1001',serial:'0003',name:'x'}, db)
  ].join('|');
})()
"""
    t('db matchCategory: by course number (serial)', num_match_expr, None, '公能类||公能类')

    attach_expr = """
(function(){
  var db={entries:[{code:'MATH1001',name:'',category:'数理类'},{code:'',name:'大学英语',category:'人文类'}]};
  var courses=[{id:'c1',code:'MATH1001',name:'高等数学A'},{id:'c2',code:'',name:'大学英语'},{id:'c3',code:'ZZ1',name:'其他'}];
  var m=CPA.courseDb.attachCategories(courses, db);
  return [m['c1'],m['c2'],m['c3']===undefined].join(',');
})()
"""
    t('db attachCategories batch by course id', attach_expr, None, '数理类,人文类,true')

    coll_expr = """
(function(){
  var r=CPA.courseDb.collectDbCategories({entries:[{category:'A'},{category:'B'},{category:'A'},{category:''},{category:'A'}]});
  return [r.length, r[0].category, r[0].count, r[1].category, r[1].count].join(',');
})()
"""
    t('db collectDbCategories counts + sorted desc', coll_expr, None, '2,A,3,B,1')

    # ---- PDF 文字 → 条目（「通识选修分六类」这种分段目录） ----
    # 南开「通识选修课选课指南」式排版：纯数字课程代码 + “1. 模块名” 标题 + 长课程名换行
    pdf_sample = ('五、2026-2027 学年第一学期通识选修课程列表\n'
                  '（一）开课课程列表\n'
                  '1. 公能素质和服务中国\n'
                  '课程序号 课程名称 授课教师 开课院系 校区 备注\n'
                  '0003 大学生礼仪素养提升 刘杉 教务处 八里台校区\n'
                  '0004 大学生礼仪素养提升 刘杉 教务处 津南校区\n'
                  '0005 大学生职业发展与就业指导 晏京 教务处 津南校区\n'
                  '2. 艺术审美与文化思辨\n'
                  '0001 泥人张百年技艺传承与经营实践 张宇 教务处 八里台校区\n')
    t('db parsePdfText: numbered modules + pure-numeric codes',
      "(function(){var e=CPA.courseDb.parsePdfText(%r); return [e.length,e[0].num,e[0].category,e[2].num,e[3].category].join('|');})()" % pdf_sample,
      None, '4|0003|公能素质和服务中国|0005|艺术审美与文化思辨')

    # 长课程名被换行打散 → 合并到同一行；院系尾缀（教务处）被切掉
    pdf_wrap = ('1. 科学精神与健康生活\n'
                '0011 热点生物学 王颖 教务处 津南校区\n'
                '0014 信息素养与信息资源检索 宋灵超\n'
                ' 教务处 津南校区\n')
    t('db parsePdfText: wrapped course row is merged, dept stripped',
      "(function(){var e=CPA.courseDb.parsePdfText(%r); return [e.length,e[0].name,e[1].name].join('|');})()" % pdf_wrap,
      None, '2|热点生物学|信息素养与信息资源检索')

    # 正文里的「1928 年,《南开大学发展方案》…」不是课程代码（年份防护）
    pdf_year = ('三、重点课程简介\n'
                '1928 年,《南开大学发展方案》提出……\n'
                '1. 公能素质和服务中国\n'
                '0003 大学生礼仪素养提升 刘杉 教务处 八里台校区\n')
    t('db parsePdfText: year-like line is not a course code',
      "(function(){var e=CPA.courseDb.parsePdfText(%r); return e.map(function(x){return x.num;}).join(',');})()" % pdf_year,
      None, '0003')

    # 同一代码在主列表与重点课程列表重复出现 → 去重，保留首次（主列表分类）
    pdf_dup = ('1. 公能素质和服务中国\n'
               '0435 服务学习：心理健康与服务 王崇颖 社会学院 津南校区\n'
               '（二）重点课程列表\n'
               '1.服务学习课程列表\n'
               '0435 服务学习：心理健康与服务 王崇颖 社会学院 津南校区\n')
    t('db parsePdfText: duplicate code deduped, first category kept',
      "(function(){var e=CPA.courseDb.parsePdfText(%r); return [e.length,e[0].num,e[0].category].join('|');})()" % pdf_dup,
      None, '1|0435|公能素质和服务中国')

    # 字段块式（labeled）：按空白行分块，块内「标签：值」
    pdf_labeled = ('课程编号：0003\n课程代码：MATH1001\n课程名称：大学生礼仪素养提升\n课程类别：公能类\n\n'
                   '课程编号：0004\n课程名称：大学生职业指导\n分类：就业类\n')
    t('db parsePdfText labeled mode: block with labels',
      "(function(){var e=CPA.courseDb.parsePdfText(%r,'labeled'); return [e.length,e[0].num,e[0].code,e[0].name,e[0].category,e[1].num,e[1].category].join('|');})()" % pdf_labeled,
      None, '2|0003|MATH1001|大学生礼仪素养提升|公能类|0004|就业类')

    t('db parsePdfText drops entries before any category heading',
      "CPA.courseDb.parsePdfText(%r).length" % 'MATH1001 高等数学A\nPHYS1002 大学物理', None, 0)

    # ---- 按分类库分类筛选抓取课程（可选功能，与网页原有「课程类型」互不覆盖） ----
    dbfilter_expr = """
(function(){
  var list=[{name:'A',category:'通识选修课',dbCategory:'数理类'},
            {name:'B',category:'通识选修课',dbCategory:'人文类'},
            {name:'C',category:'通识选修课'}];
  var f=CPA.schedule.emptyFilter(); f.dbCategories=['数理类'];
  var e=CPA.schedule.emptyFilter();
  return [
    CPA.schedule.matchFilter(list[0],f),
    CPA.schedule.matchFilter(list[1],f),
    CPA.schedule.matchFilter(list[2],f),
    CPA.schedule.matchFilter(list[2],e),
    CPA.schedule.isFilterActive(f),
    CPA.schedule.isFilterActive(e)
  ].join(',');
})()
"""
    t('filter by db category (optional, independent of 课程类型)', dbfilter_expr,
      None, 'true,false,false,true,true,false')

    # ---- 多份命名分类库：默认形状 / 旧格式迁移 / 隔离 / 删除 / 清空 / 改名 ----
    # dukpy 跨 evaljs 会 flush microtask，故 setup / call / verify 分次求值。
    t('courseDb store: default shape call',
      "delete __cpa_store['cpa_courseDb']; CPA.store.getCourseDb().then(function(s){__cpa_store.__db0=s.databases.length+','+s.activeId+','+s.databases[0].entries.length;}); true", None, True)
    t('courseDb store: default shape result', "__cpa_store.__db0", None, '1,db_default,0')

    t('courseDb store: legacy single-object setup',
      "__cpa_store['cpa_courseDb']={entries:[{code:'M1',name:'N1',category:'C1'}],source:'x.pdf'}; true", None, True)
    t('courseDb store: legacy migrate call',
      "CPA.store.getCourseDb().then(function(s){__cpa_store.__dbm=s.databases.length+','+s.activeId+','+s.databases[0].entries.length+','+s.databases[0].source;}); true", None, True)
    t('courseDb store: legacy migrate result', "__cpa_store.__dbm", None, '1,db_default,1,x.pdf')

    t('courseDb store: multi-db setup', "delete __cpa_store['cpa_courseDb']; true", None, True)
    t('courseDb store: create/save/switch call',
      "CPA.store.saveDbEntries('db_default',[{code:'A1',name:'a',category:'CA'}],'a.xlsx')"
      ".then(function(){return CPA.store.createDb('六类目录');})"
      ".then(function(id){return CPA.store.saveDbEntries(id,[{code:'B1',name:'b',category:'CB'},{code:'B2',name:'b2',category:'CB'}],'b.pdf')"
      ".then(function(){return CPA.store.switchDb(id);});})"
      ".then(function(){return CPA.store.getActiveDb();})"
      ".then(function(db){__cpa_store.__db2=db.name+','+db.entries.length+','+db.source;}); true", None, True)
    t('courseDb store: active db is the newly created one', "__cpa_store.__db2", None, '六类目录,2,b.pdf')
    t('courseDb store: isolation call',
      "CPA.store.getCourseDb().then(function(s){__cpa_store.__db3=s.databases.length+','+s.databases[0].entries.length;}); true", None, True)
    t('courseDb store: other db untouched', "__cpa_store.__db3", None, '2,1')

    t('courseDb store: delete active call',
      "CPA.store.getCourseDb().then(function(s){return CPA.store.deleteDb(s.activeId);}).then(function(){return CPA.store.getCourseDb();}).then(function(s){__cpa_store.__db4=s.databases.length+','+s.activeId;}); true", None, True)
    t('courseDb store: delete active falls back', "__cpa_store.__db4", None, '1,db_default')

    t('courseDb store: cannot delete last call',
      "CPA.store.deleteDb('db_default').then(function(){__cpa_store.__db5='deleted';}).catch(function(){return CPA.store.getCourseDb();}).then(function(s){ if(s&&s.databases) __cpa_store.__db5=(s.databases.length===1)?'kept1':'bug'; }); true", None, True)
    t('courseDb store: last db kept', "__cpa_store.__db5", None, 'kept1')

    t('courseDb store: clearActiveDb call',
      "CPA.store.saveDbEntries('db_default',[{code:'A1',name:'a',category:'CA'}],'a.xlsx').then(function(){return CPA.store.clearActiveDb();}).then(function(){return CPA.store.getActiveDb();}).then(function(db){__cpa_store.__db6=db.entries.length;}); true", None, True)
    t('courseDb store: cleared', "__cpa_store.__db6", None, 0)

    t('courseDb store: rename call',
      "CPA.store.renameDb('db_default','我的六类').then(function(){return CPA.store.getActiveDb();}).then(function(db){__cpa_store.__db7=db.name;}); true", None, True)
    t('courseDb store: renamed', "__cpa_store.__db7", None, '我的六类')

    t('export/import roundtrip keeps courseDb call',
      "CPA.store.saveDbEntries('db_default',[{code:'A1',name:'a',category:'CA'}],'a.xlsx')"
      ".then(function(){return CPA.store.exportAll();})"
      ".then(function(d){ __cpa_store.__exp=(d.courseDb&&d.courseDb.databases)?d.courseDb.databases[0].entries.length:-1; return CPA.store.importAll(d); })"
      ".then(function(){return CPA.store.getActiveDb();})"
      ".then(function(db){__cpa_store.__imp=db.entries.length;}); true", None, True)
    t('exportAll includes courseDb', "__cpa_store.__exp", None, 1)
    t('importAll restores courseDb', "__cpa_store.__imp", None, 1)

    passed = 0
    failed = 0
    for name, expr, key, want in tests:
        try:
            val = ctx.evaljs(expr)
            got = val[key] if key is not None else val
            if got == want:
                print('  ✓', name)
                passed += 1
            else:
                print('  ✗', name, 'want', want, 'got', got)
                failed += 1
        except Exception as e:
            print('  ✗', name, 'error:', e)
            failed += 1
    return passed, failed


def main():
    print('=== Syntax check ===')
    bad = []
    for p in ALL_FILES:
        err = check_syntax(p)
        if err:
            bad.append((p, err))
            print('  ✗', p)
            print('    ', err.splitlines()[0])
        else:
            print('  ✓', p)
    if bad:
        print('Syntax errors found, aborting runtime tests.')
        return 1

    print('\n=== Resource check ===')
    res_problems = check_resources()
    if res_problems:
        for p in res_problems:
            print('  ✗', p)
    else:
        print('  ✓ 依赖文件、页面引用、版本号均正常')

    print('\n=== Loading libs into Duktape ===')
    code = load_libs()
    ctx = dukpy.JSInterpreter()
    ctx.evaljs(code)
    print('  loaded')

    print('\n=== Logic tests ===')
    passed, failed = run_logic_tests(ctx)
    print('\nResult:', passed, 'passed,', failed, 'failed', end='')
    print(',', len(res_problems), 'resource problems' if res_problems else 'resource problems')
    return 1 if (failed or res_problems) else 0


if __name__ == '__main__':
    sys.exit(main())
