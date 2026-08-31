#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""纯标准库生成插件图标 PNG：蓝色圆角底 + 白色课表卡片 + 蓝色网格线。"""
import os
import struct
import zlib

BG = (37, 99, 235)      # #2563eb
CARD = (255, 255, 255)
ACCENT = (37, 99, 235)
SS = 3                   # 超采样倍数


def rounded_rect_cover(x, y, x0, y0, x1, y1, r):
    """返回点 (x, y) 在圆角矩形内的近似覆盖度（0~1）。"""
    if x < x0 or x > x1 or y < y0 or y > y1:
        return 0.0
    dx = min(x - x0, x1 - x)
    dy = min(y - y0, y1 - y)
    if dx >= r or dy >= r:
        return 1.0
    cx = x0 + r if x < x0 + r else x1 - r
    cy = y0 + r if y < y0 + r else y1 - r
    if x < x0 + r and y < y0 + r or x > x1 - r and y < y0 + r \
       or x < x0 + r and y > y1 - r or x > x1 - r and y > y1 - r:
        d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
        if d >= r + 0.5:
            return 0.0
        if d <= r - 0.5:
            return 1.0
        return max(0.0, min(1.0, r + 0.5 - d))
    return 1.0


def rect_cover(x, y, x0, y0, x1, y1):
    if x0 <= x <= x1 and y0 <= y <= y1:
        return 1.0
    return 0.0


def icon_pixel(u, v):
    """u, v ∈ [0,1]，返回 (r, g, b, a)。"""
    color = [0.0, 0.0, 0.0]
    alpha = 0.0

    # 背景圆角矩形
    a = rounded_rect_cover(u, v, 0.02, 0.02, 0.98, 0.98, 0.22)
    if a > 0:
        color = [BG[0] * a, BG[1] * a, BG[2] * a]
        alpha = a

    # 顶部两个挂钉
    for px0, px1 in ((0.30, 0.375), (0.625, 0.70)):
        pa = rect_cover(u, v, px0, 0.13, px1, 0.26) * a
        if pa > 0:
            color = [ACCENT[0] * pa + color[0] * (1 - pa),
                     ACCENT[1] * pa + color[1] * (1 - pa),
                     ACCENT[2] * pa + color[2] * (1 - pa)]

    # 白色卡片
    ca = rounded_rect_cover(u, v, 0.16, 0.24, 0.84, 0.88, 0.08) * a
    if ca > 0:
        color = [CARD[0] * ca + color[0] * (1 - ca),
                 CARD[1] * ca + color[1] * (1 - ca),
                 CARD[2] * ca + color[2] * (1 - ca)]
        alpha = max(alpha, ca)

    # 蓝色表头
    ha = rect_cover(u, v, 0.16, 0.24, 0.84, 0.375) * a
    if ha > 0:
        color = [ACCENT[0] * ha + color[0] * (1 - ha),
                 ACCENT[1] * ha + color[1] * (1 - ha),
                 ACCENT[2] * ha + color[2] * (1 - ha)]

    # 网格竖线
    va = rect_cover(u, v, 0.487, 0.375, 0.513, 0.88) * a
    if va > 0:
        color = [ACCENT[0] * va + color[0] * (1 - va),
                 ACCENT[1] * va + color[1] * (1 - va),
                 ACCENT[2] * va + color[2] * (1 - va)]

    # 网格横线
    ga = rect_cover(u, v, 0.16, 0.617, 0.84, 0.643) * a
    if ga > 0:
        color = [ACCENT[0] * ga + color[0] * (1 - ga),
                 ACCENT[1] * ga + color[1] * (1 - ga),
                 ACCENT[2] * ga + color[2] * (1 - ga)]

    return (int(round(max(0, min(255, color[0])))),
            int(round(max(0, min(255, color[1])))),
            int(round(max(0, min(255, color[2])))),
            int(round(max(0, min(255, alpha * 255)))))


def render(size):
    rows = []
    step = 1.0 / (size * SS)
    for py in range(size):
        row = bytearray()
        row.append(0)  # filter type 0
        for px in range(size):
            r = g = b = a = 0
            for sy in range(SS):
                for sx in range(SS):
                    u = (px * SS + sx + 0.5) * step
                    v = (py * SS + sy + 0.5) * step
                    pr, pg, pb, pa = icon_pixel(u, v)
                    r += pr
                    g += pg
                    b += pb
                    a += pa
            n = SS * SS
            row += bytes((r // n, g // n, b // n, a // n))
        rows.append(bytes(row))
    return b''.join(rows)


def png_bytes(size):
    raw = render(size)
    w = h = size

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    return (b'\x89PNG\r\n\x1a\n'
            + chunk(b'IHDR', ihdr)
            + chunk(b'IDAT', zlib.compress(raw, 9))
            + chunk(b'IEND', b''))


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    for s in (16, 32, 48, 128):
        path = os.path.join(here, 'icon-%d.png' % s)
        with open(path, 'wb') as f:
            f.write(png_bytes(s))
        print('wrote', path, os.path.getsize(path), 'bytes')


if __name__ == '__main__':
    main()
