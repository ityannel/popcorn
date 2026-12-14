#!/usr/bin/env python3
"""お題カード（表にお題、裏に答え）の案を絵にする。

    python tools/render_v3_cards.py --fonts path/to/fonts --out out_dir

案 1: トランプ / トレカの大きさ（63 x 88 mm・縦）。案 2: 名刺の大きさ（91 x 55 mm・横）。
fonts には DotGothic16-Regular.ttf と DotGothic16-ALL.ttf が要る。
お題の答えは、ここで本物の計算（check_answer）で確かめる。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d_v3 as v3  # noqa: E402
import render_v3_catalog as r  # noqa: E402

S = 10.0  # px / mm
NAVY, CREAM, INK = (19, 32, 74), (255, 246, 226), (30, 40, 80)
CARAMEL, CARAMEL_D = (214, 140, 52), (150, 88, 30)
LEVEL_COL = {1: (255, 214, 90), 2: (240, 160, 60), 3: (225, 95, 70), 4: (200, 60, 110), 5: (140, 50, 160)}
KIND_COL = {"value": (76, 175, 96), "tool": (72, 112, 212), "end": (240, 76, 140)}

LIST0 = [5, 3, 8, 1, 6]


def check_answer(steps):
    """steps = 関数名と引数のリスト。[5,3,8,1,6] から順に計算して答えを返す（お題と答えが合うかの確認用）"""
    v = list(LIST0)
    for name, *a in steps:
        if name == "Sum":
            v = sum(v)
        elif name == "Length":
            v = len(v)
        elif name == "Sort":
            v = sorted(v)
        elif name == "Take":
            v = v[:a[0]]
        elif name == "Filter":
            op, n = a
            v = [x for x in v if (x > n if op == ">" else x < n)]
        elif name == "Map":
            v = [x * a[0] for x in v]
        elif name == "Max":
            v = max(v)
        elif name == "Average":
            v = sum(v) / len(v)
    return v


def fmt(v):
    if isinstance(v, list):
        return "[" + ", ".join(str(x) for x in v) + "]"
    if isinstance(v, float):
        return f"{v:g}"
    return str(v)


# お題の見本（ベーシック 3 枚・マスター 2 枚）。pieces = つかうピースの id（ヒント）。steps = 答えの計算。chips = つかうチップ
CARDS = [
    dict(kit="basic", no=1, level=1, q="ぜんぶ 足したら？", pieces=["KT7", "D"], chips=[], steps=[("Sum",)],
         how="5 + 3 + 8 + 1 + 6", chain=["S2", "KT7", "D"]),
    dict(kit="basic", no=4, level=2, q="4 より大きい数は いくつ ある？", pieces=["S3", "KT8", "D"], chips=[">", "4"], steps=[("Filter", ">", 4), ("Length",)],
         how="4 より大きいのは 5, 8, 6", chain=["S2", "S3", "KT8", "D"], over={"S3": [">", "4"]}),
    dict(kit="basic", no=10, level=3, q="2 倍にして、小さい 3 つを 足そう", pieces=["S5", "KT11", "S4", "KT7", "D"], chips=["*", "2", "3"],
         steps=[("Map", 2), ("Sort",), ("Take", 3), ("Sum",)], how="2 倍 → 小さい順 2 6 10 12 16 → 前から 3 つ 2 6 10",
         chain=["S2", "S5", "KT11", "S4", "KT7", "D"], over={"S4": ["3"]}),
    dict(kit="master", no=1, level=3, q="7 より大きい数が あれば 1、なければ 0 を出そう", pieces=["B7", "B12", "D"], chips=[">", "7", "1", "0"],
         steps=None, answer="1", how="8 があるので true → T の 1", chain=["S2", "B7", "B12", "D"], over={"B7": [">", "7"], "B12": ["1", "0"]}),
    dict(kit="master", no=2, level=4, q="いちばん大きい数と、平均は？", pieces=["L6", "L5", "D"], chips=[], steps=None, answer="8 と 4.6",
         how="最大 8 ／ 平均 23 ÷ 5 = 4.6", chain=["S2", "L6", "D"]),
]
for c in CARDS:
    if c.get("steps"):
        c["answer"] = fmt(check_answer(c["steps"]))


class Img:
    def __init__(self, w_mm, h_mm, font: Path, bg):
        self.w, self.h = w_mm, h_mm
        self.im = Image.new("RGB", (int(w_mm * S), int(h_mm * S)), bg)
        self.d = ImageDraw.Draw(self.im)
        self.font = str(font)

    def f(self, mm):
        return ImageFont.truetype(self.font, int(mm * S * 1.15))

    def text(self, x, y, s, mm=4.0, fill=INK, anchor="l"):
        w = self.d.textlength(s, font=self.f(mm))
        px = x * S - (w / 2 if anchor == "c" else (w if anchor == "r" else 0))
        self.d.text((px, y * S), s, fill=fill, font=self.f(mm))

    def wrap(self, x, y, s, mm, width_mm, fill=INK, line=1.4):
        words, lines, cur = list(s), [], ""
        for ch in words:
            if self.d.textlength(cur + ch, font=self.f(mm)) > width_mm * S and cur:
                lines.append(cur)
                cur = ch
            else:
                cur += ch
        lines.append(cur)
        for i, ln in enumerate(lines):
            self.text(x, y + i * mm * line, ln, mm, fill)
        return y + len(lines) * mm * line

    def rr(self, x0, y0, x1, y1, rad, fill, outline=None, width=1):
        self.d.rounded_rectangle([x0 * S, y0 * S, x1 * S, y1 * S], radius=rad * S, fill=fill, outline=outline, width=width)


def kernel(im: Img, cx, cy, u, fill, outline=None):
    pat = ["..XX..", ".XXXX.", "XXXXXX", "XXXXXX", ".XXXX.", "..XX.."]
    for rr_, row in enumerate(pat):
        for cc, ch in enumerate(row):
            if ch == "X":
                im.d.rectangle([(cx + cc * u) * S, (cy + rr_ * u) * S, (cx + (cc + 1) * u) * S - 1, (cy + (rr_ + 1) * u) * S - 1], fill=fill)
    if outline:
        pass


def level_marks(im: Img, x, y, level, total, u=0.9, gap=1.2, on=CARAMEL, off=(225, 215, 190)):
    for i in range(total):
        kernel(im, x + i * (6 * u + gap), y, u, on if i < level else off)


def piece_img(by_id, number, cid, font, over=None):
    card = dict(by_id[cid])
    if over:
        card["example"] = over
    w = r.width_of(card, font)
    r.SC = S
    cv = r.Canvas(w + 30, 48, Path(im_font[0]))
    r.draw_piece(cv, card, number[cid], font, 2.0, cv.h_mm - 46.0)
    return cv.im, w


im_font = [""]


def pill(im: Img, x, y, label, kind, mm=3.4):
    w = im.d.textlength(label, font=im.f(mm)) / S + 3.4
    im.rr(x, y, x + w, y + mm * 1.9, 1.2, KIND_COL[kind])
    im.text(x + 1.7, y + mm * 0.3, label, mm, (255, 255, 255))
    return w + 1.4


def chip(im: Img, x, y, ch, size=6.0, font=None):
    im.rr(x, y, x + size, y + size, 1.0, r.CHIP_COLOR)
    im.text(x + size / 2, y - size * 0.05, ch, size * 0.75, (255, 255, 255), anchor="c")


NAMES = {"S2": ("リスト", "value"), "S3": ("Filter", "tool"), "S5": ("Map", "tool"), "S4": ("Take", "tool"), "KT11": ("Sort", "tool"), "KT7": ("Sum", "tool"),
         "KT8": ("Length", "tool"), "D": ("Display.", "end"), "B7": ("Any", "tool"), "B12": ("Check", "tool"), "L6": ("Max", "tool"), "L5": ("Average", "tool")}


def label_of(cid):
    return NAMES[cid]


# ---------- 案 1: 63 x 88 mm（縦） ----------

def front1(c, font):
    im = Img(63, 88, font, CREAM)
    col = LEVEL_COL[c["level"]]
    im.rr(0.5, 0.5, 62.5, 87.5, 4, NAVY)
    im.rr(2, 2, 61, 86, 3, CREAM)
    im.rr(2, 2, 61, 16, 3, col)
    im.d.rectangle([2 * S, 10 * S, 61 * S, 16 * S], fill=col)
    for gx in range(14):  # ドット絵の市松（帯の下はし）
        if gx % 2 == 0:
            im.d.rectangle([(2 + gx * 4.5) * S, 13.5 * S, (2 + (gx + 1) * 4.5) * S, 16 * S], fill=tuple(max(0, v - 35) for v in col))
    im.text(5, 3.2, f"No.{c['no']:02d}", 5.2, NAVY)
    total = 3 if c["kit"] == "basic" else 5
    level_marks(im, 62 - 3 - total * 6.6, 3.8, c["level"], total, 0.8, 1.1, on=NAVY, off=tuple(min(255, v + 30) for v in col))
    im.text(5, 19, "お題", 3.4, CARAMEL_D)
    y = im.wrap(5, 23, c["q"], 4.6, 53, INK, 1.35)
    # はじめの値
    im.rr(5, y + 1.5, 58, y + 9, 1.6, (232, 244, 234), outline=KIND_COL["value"], width=3)
    im.text(31.5, y + 2.8, "はじめ  [5, 3, 8, 1, 6]", 3.3, INK, anchor="c")
    # ヒント
    y2 = y + 11.5
    im.text(5, y2, "つかうピース", 3.2, CARAMEL_D)
    x, yy = 5.0, y2 + 5
    for cid in c["pieces"]:
        lab, kind = label_of(cid)
        wl = im.d.textlength(lab, font=im.f(3.0)) / S + 4.8
        if x + wl > 59:
            x, yy = 5.0, yy + 6
        w = pill(im, x, yy, lab, kind, 3.0)
        x += w
    if c["chips"]:
        y3 = yy + 7
        im.text(5, y3, "つかうチップ", 3.0, CARAMEL_D)
        for i, ch in enumerate(c["chips"]):
            chip(im, 5 + i * 6.6, y3 + 4.5, ch, 5.4)
    im.text(31.5, 82.2, "うらを見ると こたえ", 2.6, (140, 150, 180), anchor="c")
    return im.im


def back1(c, font, by_id, number):
    im = Img(63, 88, font, CARAMEL)
    im.rr(0.5, 0.5, 62.5, 87.5, 4, NAVY)
    im.rr(2, 2, 61, 86, 3, (240, 190, 110))
    for gx in range(0, 14):
        for gy in range(0, 20):
            if (gx + gy) % 2 == 0:
                im.d.rectangle([(2 + gx * 4.5) * S, (2 + gy * 4.5) * S, (2 + (gx + 1) * 4.5) * S, (2 + (gy + 1) * 4.5) * S], fill=(236, 182, 100))
    im.rr(5, 6, 58, 18, 2, NAVY)
    im.text(31.5, 7, f"No.{c['no']:02d}  こたえ", 6, CREAM, anchor="c")
    im.rr(5, 21, 58, 46, 3, CREAM)
    mm = 15 if len(c["answer"]) <= 5 else 9
    im.text(31.5, 24 + (0 if mm == 15 else 4), c["answer"], mm, NAVY, anchor="c")
    im.rr(5, 49, 58, 59, 2, CREAM)
    im.wrap(7, 50.5, c["how"], 3.2, 49, INK, 1.25)
    im.rr(5, 61, 58, 80, 2, CREAM)
    im.text(7, 62, "つなげかた", 3.0, CARAMEL_D)
    chain_pills(im, 7, 67, 50, c["chain"], 3.0)
    return im.im


# ---------- 案 2: 91 x 55 mm（横） ----------

def front2(c, font):
    im = Img(91, 55, font, CREAM)
    col = LEVEL_COL[c["level"]]
    im.rr(0.5, 0.5, 90.5, 54.5, 3.5, NAVY)
    im.rr(2, 2, 89, 53, 2.5, CREAM)
    im.rr(2, 2, 24, 53, 2.5, col)
    im.d.rectangle([12 * S, 2 * S, 24 * S, 53 * S], fill=col)
    im.text(13, 5, "No.", 3.2, NAVY, anchor="c")
    im.text(13, 8.5, f"{c['no']:02d}", 9, NAVY, anchor="c")
    total = 3 if c["kit"] == "basic" else 5
    ky = 24.0
    for i in range(total):
        kernel(im, 13 - 3.0, ky + i * 5.4 if False else ky + i * 5.8, 0.85, NAVY if i < c["level"] else tuple(min(255, v + 30) for v in col))
    im.text(13, 46, "むずかしさ", 2.4, NAVY, anchor="c")
    y = im.wrap(27, 5, c["q"], 4.4, 60, INK, 1.4)
    im.text(27, y + 1, "はじめ  [5, 3, 8, 1, 6]", 3.4, (60, 120, 70))
    y2 = y + 7
    x, yy = 27.0, y2
    for cid in c["pieces"]:
        lab, kind = label_of(cid)
        w = pill(im, x, yy, lab, kind, 3.0)
        x += w
        if x > 80:
            x, yy = 27.0, yy + 6.5
    if c["chips"]:
        for i, ch in enumerate(c["chips"]):
            chip(im, 27 + i * 6.8, yy + 8, ch, 5.4)
    im.text(88, 49, "うらに こたえ →", 2.4, (140, 150, 180), anchor="r")
    return im.im


def back2(c, font, by_id, number):
    im = Img(91, 55, font, CARAMEL)
    im.rr(0.5, 0.5, 90.5, 54.5, 3.5, NAVY)
    im.rr(2, 2, 89, 53, 2.5, (240, 190, 110))
    for gx in range(0, 20):
        for gy in range(0, 12):
            if (gx + gy) % 2 == 0:
                im.d.rectangle([(2 + gx * 4.5) * S, (2 + gy * 4.5) * S, (2 + (gx + 1) * 4.5) * S, (2 + (gy + 1) * 4.5) * S], fill=(236, 182, 100))
    im.rr(5, 5, 40, 50, 3, CREAM)
    im.text(22.5, 6, f"No.{c['no']:02d}  こたえ", 3.6, CARAMEL_D, anchor="c")
    mm = 13 if len(c["answer"]) <= 4 else 6.5
    im.text(22.5, 17 + (0 if mm == 13 else 6), c["answer"], mm, NAVY, anchor="c")
    im.wrap(7, 36, c["how"], 2.8, 31, INK, 1.25)
    im.rr(43, 5, 87, 50, 3, CREAM)
    im.text(65, 7, "つなげかた", 3.4, CARAMEL_D, anchor="c")
    chain_pills(im, 46, 16, 39, c["chain"], 3.2)
    return im.im


def chain_pills(im: Img, x0, y0, width, chain, mm=3.0):
    """つなげかたを、色つきの名前のならび（→ でつなぐ）で見せる"""
    x, y = x0, y0
    for i, cid in enumerate(chain):
        lab, kind = label_of(cid)
        wl = im.d.textlength(lab, font=im.f(mm)) / S + 4.8
        if x + wl > x0 + width:
            x, y = x0, y + mm * 2.4
        w = pill(im, x, y, lab, kind, mm)
        x += w
        if i < len(chain) - 1:
            im.text(x - 0.9, y + mm * 0.3, "→", mm, INK)
            x += mm * 1.1
    return y


def sheet(cards, front, back, path, cw, ch, cols):
    fronts = [front(c) for c in cards]
    backs = [back(c) for c in cards]
    pad = 40
    rows = 2
    W = cols * cw + (cols + 1) * pad
    H = rows * (ch + pad) + pad + 60
    out = Image.new("RGB", (int(W * S / 10 * 10), int(H)), (70, 70, 85)) if False else Image.new("RGB", (int(cols * cw * S + (cols + 1) * pad), int(2 * ch * S + 3 * pad)), (70, 70, 85))
    for i, (f, b_) in enumerate(zip(fronts, backs)):
        x = pad + i * (int(cw * S) + pad)
        out.paste(f, (x, pad))
        out.paste(b_, (x, 2 * pad + int(ch * S)))
    out.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    jp = args.fonts / "DotGothic16-ALL.ttf"
    font = args.fonts / "DotGothic16-Regular.ttf"
    im_font[0] = str(jp)
    with v3.variant("C"):
        v3.enable_bool()
        v3.merge_types()
        v3.enable_grip(r.GRIP_MM)
        by_id, number = r.pieces()
        r.SC = S
        for c in CARDS:
            print(c["kit"], c["no"], c["answer"])
        sheet(CARDS, lambda c: front1(c, jp), lambda c: back1(c, jp, by_id, number), args.out / "quest-card-A-portrait.png", 63, 88, len(CARDS))
        sheet(CARDS, lambda c: front2(c, jp), lambda c: back2(c, jp, by_id, number), args.out / "quest-card-B-landscape.png", 91, 55, len(CARDS))


if __name__ == "__main__":
    main()
