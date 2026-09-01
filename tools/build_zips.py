#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""打包选课助手的两份发布包（在仓库任意位置执行均可）

产物写到仓库的上一级目录：
  ../course-picker-store.zip    manifest.json 平铺在根 —— 用于 Edge 应用商店提交
  ../course-picker-分享版.zip    嵌套 course-picker/ —— 发给同学解压后手动加载

排除：.git / __pycache__ / *.zip / *.crx / *.pem / .DS_Store
"""
import json
import os
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.dirname(ROOT)
PKG_NAME = os.path.basename(ROOT)

EXCLUDE_DIRS = {'.git', '__pycache__', 'node_modules', 'vendor/tesseract', 'vendor/tessdata'}
EXCLUDE_EXT = {'.zip', '.crx', '.pem'}
EXCLUDE_FILES = {'.DS_Store', 'Thumbs.db'}


def collect():
    files = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
        for fn in filenames:
            if fn in EXCLUDE_FILES:
                continue
            if os.path.splitext(fn)[1].lower() in EXCLUDE_EXT:
                continue
            full = os.path.join(dirpath, fn)
            rel = os.path.relpath(full, ROOT).replace(os.sep, '/')
            files.append((full, rel))
    files.sort(key=lambda x: x[1])
    return files


def build(zip_path, files, prefix=''):
    with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED) as z:
        for full, rel in files:
            z.write(full, prefix + rel)
    return os.path.getsize(zip_path)


def main():
    with open(os.path.join(ROOT, 'manifest.json'), 'r', encoding='utf-8') as f:
        version = json.load(f).get('version', '?')

    files = collect()
    print('版本 v%s，共 %d 个文件' % (version, len(files)))

    # 关键文件缺失即中止，避免发出一个跑不起来的包
    required = ['manifest.json', 'src/page/timetable.html', 'src/lib/courseDb.js',
                'vendor/xlsx.full.min.js', 'vendor/pdf.min.js', 'vendor/pdf.worker.min.js']
    have = {rel for _, rel in files}
    missing = [r for r in required if r not in have]
    if missing:
        print('✗ 缺少关键文件，已中止打包：' + ', '.join(missing))
        return 1

    store = os.path.join(OUT_DIR, 'course-picker-store.zip')
    share = os.path.join(OUT_DIR, 'course-picker-分享版.zip')
    s1 = build(store, files, '')
    s2 = build(share, files, PKG_NAME + '/')
    print('✓ %s  (%.2f MB)' % (os.path.basename(store), s1 / 1048576.0))
    print('✓ %s  (%.2f MB)' % (os.path.basename(share), s2 / 1048576.0))
    return 0


if __name__ == '__main__':
    sys.exit(main())
