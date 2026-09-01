#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""一键拉取本地 OCR（tesseract.js）所需资源到 vendor/ 目录。

运行：在仓库根目录执行  python tools/fetch_ocr_assets.py
脚本会下载（约 25MB，仅首次需要）：
  vendor/tesseract/tesseract.min.js
  vendor/tesseract/worker.min.js
  vendor/tesseract/tesseract-core.wasm.js
  vendor/tesseract/tesseract-core.wasm
  vendor/tessdata/chi_sim.traineddata.gz   # 简体中文模型（必选）
  vendor/tessdata/eng.traineddata.gz       # 英文模型（可选）

完成后回到 edge://extensions/ 重新加载插件，并在「设置」里把 OCR 方式选为「本地 OCR」。
本地 OCR 完全离线运行，不会上传任何数据。
"""
import gzip
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# (目标相对路径, 下载地址, 是否需要 gzip 压缩后保存)
ASSETS = [
    ('vendor/tesseract/tesseract.min.js',
     'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/2.1.5/tesseract.min.js', False),
    ('vendor/tesseract/worker.min.js',
     'https://cdn.jsdelivr.net/npm/tesseract.js@2.1.5/dist/worker.min.js', False),
    ('vendor/tesseract/tesseract-core.wasm.js',
     'https://cdn.jsdelivr.net/npm/tesseract.js-core@2.1.0/tesseract-core.wasm.js', False),
    ('vendor/tesseract/tesseract-core.wasm',
     'https://cdn.jsdelivr.net/npm/tesseract.js-core@2.1.0/tesseract-core.wasm', False),
    ('vendor/tessdata/chi_sim.traineddata.gz',
     'https://github.com/tesseract-ocr/tessdata_fast/raw/main/chi_sim.traineddata', True),
    ('vendor/tessdata/eng.traineddata.gz',
     'https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata', True),
]


def download(url, dest, gzip_it):
    req = urllib.request.Request(url, headers={'User-Agent': 'course-picker-ocr-fetch'})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read()
    if not data:
        raise RuntimeError('空文件：' + url)
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if gzip_it:
        with gzip.open(dest, 'wb') as f:
            f.write(data)
    else:
        with open(dest, 'wb') as f:
            f.write(data)
    return len(data)


def main():
    ok = 0
    for rel, url, gz in ASSETS:
        dest = os.path.join(ROOT, rel)
        if os.path.exists(dest):
            print('✓ 已存在，跳过：' + rel)
            ok += 1
            continue
        try:
            size = download(url, dest, gz)
            print('✓ 已下载 %s  (%.2f MB)' % (rel, size / 1048576.0))
            ok += 1
        except Exception as e:
            print('✗ 下载失败 %s：%s' % (rel, e))
    print('\n%d/%d 个资源就绪。' % (ok, len(ASSETS)))
    if ok == len(ASSETS):
        print('回到 edge://extensions/ 重新加载插件，并在「设置」里选择「本地 OCR」即可使用。')
        return 0
    print('部分资源未就绪，请检查网络后重试（已下载的资源不会重复下载）。')
    return 1


if __name__ == '__main__':
    sys.exit(main())
