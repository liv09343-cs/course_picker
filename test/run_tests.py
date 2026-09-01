#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""JS 语法检查 + 核心逻辑单元测试（通过 dukpy 在 Duktape JS 引擎中运行）"""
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
    'src/content/detector.js',
]
ALL_FILES = LIB_FILES + [
    'src/content/panel.js',
    'src/content/injected.js',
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

    print('\n=== Loading libs into Duktape ===')
    code = load_libs()
    ctx = dukpy.JSInterpreter()
    ctx.evaljs(code)
    print('  loaded')

    print('\n=== Logic tests ===')
    passed, failed = run_logic_tests(ctx)
    print('\nResult:', passed, 'passed,', failed, 'failed')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
