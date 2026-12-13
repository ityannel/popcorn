#!/usr/bin/env python3
"""v3 の 3 つのセット（スターター / ベーシック / マスター）の説明書を作る（A5 横・PNG とまとめの PDF）。

    python tools/render_v3_manual.py --fonts path/to/fonts --out out_dir

fonts には DotGothic16-Regular.ttf（ドット絵用）と、漢字をぜんぶ含む DotGothic16-ALL.ttf が要る。
ピースの絵は render_v3_catalog.py のものをそのまま使う。
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from shapely.geometry import box

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d_v3 as v3  # noqa: E402
import render_v3_catalog as r  # noqa: E402

PW, PH = 210.0, 148.0  # A5 横
NAVY, CREAM, INK = (19, 32, 74), (255, 246, 226), (30, 40, 80)
SCALE = 8.0  # px / mm（ページ 1680 x 1184）

KITS = {
    "starter": dict(
        name="スターターセット", sub="はじめの 8 ピース", col=(255, 214, 90), dark=(224, 170, 30), box=(34, 86, 190),
        pieces=["S2", "S3", "S5", "S4", "KT11", "KT7", "KT8", "D"], chips="数字 0〜9 を 2 個ずつ、> < = × を 1 個ずつ（24 個）", cards=10,
        examples=[
            ("ぜんぶ足そう", ["S2", "KT7", "D"], "[5, 3, 8, 1, 6] >> Sum >> Display.", "5+3+8+1+6 = 23", "23"),
            ("4 より大きい数はいくつ？", ["S2", "S3", "KT8", "D"], "[5, 3, 8, 1, 6] >> Filter(@ > 4) >> Length", "4 より大きいのは 5, 8, 6 の 3 つ", "3"),
            ("小さい 2 つを足そう", ["S2", "KT11", "S4", "KT7", "D"], "[5, 3, 8, 1, 6] >> Sort >> Take(2) >> Sum", "小さい順 1 3 5 6 8 → 前から 2 つ 1 3 → 足して 4", "4"),
            ("2 倍して、小さい 3 つを足そう", ["S2", "S5", "KT11", "S4", "KT7", "D"], "… >> Map(@ × 2) >> Sort >> Take(3) >> Sum", "2 倍 10 6 16 2 12 → 小さい順 2 6 10 12 16 → 前から 3 つ 2 6 10 → 18", "18"),
        ],
        overrides={"S4": ["3"]},
    ),
    "basic": dict(
        name="ベーシックセット", sub="数・リスト・文字をひととおり", col=(110, 200, 245), dark=(70, 160, 220), box=(24, 120, 120),
        pieces=["S1", "S2", "KV2", "N10", "S3", "S5", "S4", "S6", "N7", "KT11", "KT12", "KT7", "KT8", "KT3", "KT5", "D"],
        chips="数字 0〜9 を 3 個ずつ、> < = % × + を 1 個ずつ（36 個）", cards=20,
        examples=[
            ("1 から 5 までを足そう", ["N10", "KT7", "D"], "Range(1, 5) >> Sum >> Display.", "[1, 2, 3, 4, 5] を足して 15", "15"),
            ("3 より大きい数を数えよう", ["S2", "S6", "D"], "[5, 3, 8, 1, 6] >> Count(@ > 3)", "3 より大きいのは 5, 8, 6 の 3 つ", "3"),
            ("120 に 5 を足そう", ["S1", "N7", "D"], "120 >> Calc(@ + 5)", "120 + 5 = 125", "125"),
            ("popcorn をさかさまに", ["KV2", "KT3", "KT12", "KT5", "D"], "\"popcorn\" >> Chars >> Reverse >> Join(\"\")", "1 文字ずつに分けて、さかさまにして、くっつける", "nrocpop"),
        ],
        overrides={"N10": ["1", "5"], "N7": ["+", "5"], "S6": [">", "3"]},
    ),
    "master": dict(
        name="マスターセット", sub="ぜんぶ入り 54 ピース（限定 2 セット）", col=(255, 120, 170), dark=(210, 70, 125), box=(120, 40, 150),
        pieces=["S1", "S2", "KV2", "KV4", "N10", "B13", "B14", "S3", "S4", "S5", "S6", "N7", "L3", "T7", "T8", "B1", "B4", "B6", "B7", "B8", "B9", "B12",
                "KT1", "KT2", "KT3", "KT4", "KT5", "KT6", "KT7", "KT8", "KT9", "KT11", "KT12", "KT14", "N1", "N2", "N3", "N4", "N8", "N9",
                "L1", "L4", "L5", "L6", "L7", "L9", "T1", "T2", "T4", "T5", "B2", "B5", "B11", "D"],
        chips="数字 0〜9 を 4 個ずつ、> < = % × + を 3 個ずつ、a〜z と , _ - . を 1 個ずつ（88 個）", cards=40,
        examples=[
            ("7 より大きい数はある？", ["S2", "B7", "B12", "D"], "[5, 3, 8, 1, 6] >> Any(@ > 7) >> Check(T:1 F:0)", "8 があるので true → T の 1", "1"),
            ("popcorn を大文字に", ["KV2", "T1", "D"], "\"popcorn\" >> Uppercase", "ぜんぶ大文字にする", "POPCORN"),
            ("平均は？", ["S2", "L5", "D"], "[5, 3, 8, 1, 6] >> Average", "23 ÷ 5 = 4.6", "4.6"),
            ("いちばん大きい数は？", ["S2", "L6", "D"], "[5, 3, 8, 1, 6] >> Max", "5, 3, 8, 1, 6 の中で最大", "8"),
        ],
        overrides={"B7": [">", "7"], "B12": ["1", "0"]},
    ),
}


class Page:
    def __init__(self, font_jp: Path, bg=CREAM):
        self.s = SCALE
        self.im = Image.new("RGB", (int(PW * self.s), int(PH * self.s)), bg)
        self.d = ImageDraw.Draw(self.im)
        self.fp = str(font_jp)

    def text(self, x, y, s, mm=4.0, fill=INK, anchor="l"):
        f = ImageFont.truetype(self.fp, int(mm * self.s * 1.15))
        w = self.d.textlength(s, font=f)
        px = x * self.s - (w / 2 if anchor == "c" else (w if anchor == "r" else 0))
        self.d.text((px, y * self.s), s, fill=fill, font=f)

    def rr(self, x0, y0, x1, y1, rad, fill, outline=None, width=1):
        self.d.rounded_rectangle([x0 * self.s, y0 * self.s, x1 * self.s, y1 * self.s], radius=rad * self.s, fill=fill, outline=outline, width=width)

    def piece(self, by_id, number, cid, font, x, y, k=1.0, override=None):
        """ピースを (x, y)（左上, mm）に k 倍で描く"""
        card = dict(by_id[cid])
        if override:
            card["example"] = override
        w = r.width_of(card, font)
        cv = r.Canvas(w + 30, 48, Path(self.fp))
        r.SC = 8.0
        cv = r.Canvas(w + 30, 48, Path(self.fp))
        r.draw_piece(cv, card, number[cid], font, 2.0, cv.h_mm - 46.0)
        im = cv.im
        if k != 1.0:
            im = im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)
        self.im.paste(im, (int(x * self.s), int(y * self.s)))
        return w * k


def frame(p: Page, kit, title, num, total):
    p.rr(0, 0, PW, 16, 0, kit["box"])
    p.d.rectangle([0, 14 * SCALE, PW * SCALE, 16 * SCALE], fill=kit["col"])
    p.text(8, 3.2, title, 7.2, (255, 255, 255))
    p.text(PW - 8, 4.2, f"PopCorn {kit['name']}", 4.2, kit["col"], anchor="r")
    p.text(PW / 2, PH - 7, f"{num} / {total}", 3.2, (130, 140, 170), anchor="c")


def num_badge(p, kit, n, x, y):
    p.d.ellipse([x * SCALE, y * SCALE, (x + 9) * SCALE, (y + 9) * SCALE], fill=kit["col"])
    p.text(x + 4.5, y + 1.0, str(n), 6.0, NAVY, anchor="c")


def build(key, fonts: Path, out: Path):
    kit = KITS[key]
    font = fonts / "DotGothic16-Regular.ttf"
    jp = fonts / "DotGothic16-ALL.ttf"
    r.SC = SCALE
    by_id, number = r.pieces()
    pages = []

    def new(title):
        pg = Page(jp)
        frame(pg, kit, title, len(pages) + 1, 0)
        pages.append((pg, title))
        return pg

    # 1 表紙
    pg = Page(jp, kit["box"])
    for k in range(-3, 9):
        pg.d.polygon([(k * 45 * SCALE, 0), ((k * 45 + 22) * SCALE, 0), ((k * 45 - 60 + 22) * SCALE, PH * SCALE), ((k * 45 - 60) * SCALE, PH * SCALE)], fill=tuple(min(255, c + 10) for c in kit["box"]))
    pg.rr(12, 12, 130, 48, 9, (255, 255, 255))
    pg.rr(14.5, 14.5, 127.5, 45.5, 7, (214, 40, 70))
    pg.text(71, 17, "PopCorn", 14, (255, 255, 255), anchor="c")
    pg.text(71, 35.5, "ポップコーン  プログラミング パズル", 3.8, (255, 232, 160), anchor="c")
    pg.text(14, 62, "せつめいしょ", 9, (255, 255, 255))
    pg.text(14, 76, kit["name"], 16, kit["col"])
    pg.text(14, 98, kit["sub"], 6, (255, 255, 255))
    pg.text(14, 132, "popcorn.itya.site", 5, kit["col"])
    x = 112.0
    for cid in kit["examples"][0][1]:
        x += pg.piece(by_id, number, cid, font, x if x < 150 else 150, 100, 0.55, kit["overrides"].get(cid)) if False else 0
    ex = kit["examples"][0][1]
    tw = sum(r.width_of(by_id[c], font) for c in ex)
    kk = min(0.55, 92.0 / tw)
    xx, yy = 104.0, 110.0
    for cid in ex:
        w = pg.piece(by_id, number, cid, font, xx, yy, kk, kit["overrides"].get(cid))
        xx += w
    pages.append((pg, "表紙"))

    # 2 中身
    pg = new("はこの中身")
    pg.text(10, 22, f"ピース  {len(kit['pieces'])} 個", 6, INK)
    pg.text(10, 32, "つなげて答えを出す、ジグソーのようなブロックです。ピースの絵は「ピースの一覧」のページに。", 3.6, INK)
    pg.text(10, 46, "チップ", 6, INK)
    ct = kit["chips"]
    for li, ln in enumerate([ct[i:i + 36] for i in range(0, len(ct), 36)]):
        pg.text(10, 56 + li * 5.5, ln, 3.6, INK)
    for i, ch in enumerate("5381"):
        cv = r.Canvas(16, 16, Path(pg.fp))
        cv.geom(r.v3.chip_shape(), 1.0, 1.0, r.CHIP_COLOR)
        cv.geom(r.v3.glyph(ch, font, r.v3.CHIP / 2, r.v3.CHIP / 2), 1.0, 1.0, (255, 255, 255))
        pg.im.paste(cv.im, (int((132 + i * 15) * SCALE), int(44 * SCALE)))
    pg.text(10, 72, f"お題カード  {kit['cards']} 枚", 6, INK)
    pg.text(10, 82, "答えのわかっているお題が書いてあります。ピースとチップで作って、答えが合うか確かめよう。", 3.6, INK)
    pg.text(10, 96, "せつめいしょ  1 枚（これです）", 6, INK)
    pg.text(10, 112, "ピースは、色で 3 つの仲間に分かれます。", 4, INK)
    for i, (col, t) in enumerate(((r.COLORS["value"], "緑  はじめの値"), (r.COLORS["tool"], "青  道具（変身させる）"), (r.COLORS["end"], "ピンク  おわり（画面に出す）"))):
        pg.rr(10 + i * 62, 120, 66 + i * 62, 134, 3, col)
        pg.text(38 + i * 62, 124, t, 3.6, (255, 255, 255), anchor="c")

    # 3 つなげかた
    pg = new("つなげかた")
    num_badge(pg, kit, 1, 10, 22)
    pg.text(22, 22.5, "ピースの「でっぱり」を、となりの「くぼみ」に、上から そっと はめます。", 4, INK)
    pg.piece(by_id, number, "KT11", font, 10, 36, 0.8)
    pg.piece(by_id, number, "KT7", font, 112, 36, 0.8)
    pg.text(84, 49, "→ ここにはめる", 3.6, INK)
    num_badge(pg, kit, 2, 10, 78)
    pg.text(22, 78.5, "形がちがうと入りません。入るのは、形がぴったり合うところだけです。", 4, INK)
    pg.text(22, 88, "ひっくり返さずに、1 つずつ置いて、はめていきます。つなげた列を持ち上げないでね。", 3.8, INK)
    num_badge(pg, kit, 3, 10, 104)
    pg.text(22, 104.5, "いちばん左は「緑」（はじめの値）、いちばん右は「ピンク」（おわり）です。", 4, INK)
    pg.text(22, 114, "左から右へ、値が青い道具で変身していって、最後に答えが出ます。", 3.8, INK)

    # 4 チップ
    pg = new("チップを はめよう")
    num_badge(pg, kit, 1, 10, 22)
    pg.text(22, 22.5, "ピースの 四角いくぼみ（スロット）に、チップをはめて、数や条件を決めます。", 4, INK)
    pg.piece(by_id, number, "S3", font, 10, 36, 0.9, None)
    pg.text(14, 80, "Filter(@ > 4)  ＝  4 より大きい数だけ残す", 3.8, INK)
    pg.text(14, 88, "チップを入れかえれば、「> 2」や「< 6」にも変えられます。", 3.8, INK)
    num_badge(pg, kit, 2, 10, 102)
    pg.text(22, 102.5, "チップは、白い数字や記号が、上に浮き出ています。", 4, INK)
    pg.text(22, 112, "ピースの上のビーズ（○●の列）は、ピースの名前の印です。ここも読み取りに使います。", 3.8, INK)
    pg.text(22, 122, "なくさないように、使わないチップはふくろに入れておこう。", 3.8, INK)

    # 5 スマホで読む
    pg = new("スマホで答えを確かめる")
    steps = ["ピースをつなげて、机に平らに置く", "スマホで popcorn.itya.site/read を開く", "上から、ピースの列がぜんぶ入るように写真をとる", "答えが画面に出ます。自分の予想と合っていたかな？"]
    for i, t in enumerate(steps):
        num_badge(pg, kit, i + 1, 10, 24 + i * 22)
        pg.text(23, 24.5 + i * 22, t, 4.2, INK)
    pg.text(10, 116, "うまく読めないとき: 影が入らないように、明るい場所で。ピースの列を少し大きく写そう。", 3.6, INK)
    pg.text(10, 126, "（スマホのカメラの許可が必要です。ピースの写真は保存されません。）", 3.4, (110, 120, 150))

    # 6 例
    for pi in range(0, len(kit["examples"]), 2):
        pg = new("れいだい" if pi == 0 else "れいだい つづき")
        for j, (q, chain, code, expl, ans) in enumerate(kit["examples"][pi:pi + 2]):
            y0 = 22 + j * 60
            pg.text(10, y0, f"お題 {pi + j + 1}   {q}", 5, INK)
            xx = 10.0
            tw = sum(r.width_of(by_id[c], font) for c in chain)
            kk = min(0.5, 190.0 / tw)
            for cid in chain:
                w = pg.piece(by_id, number, cid, font, xx, y0 + 8, kk, kit["overrides"].get(cid))
                xx += w
            pg.text(10, y0 + 36, code, 3.4, (60, 70, 120))
            pg.text(10, y0 + 43, expl, 3.4, INK)
            pg.rr(150, y0 + 32, 202, y0 + 46, 4, kit["col"])
            pg.text(176, y0 + 34.5, f"答え  {ans}", 4.6, NAVY, anchor="c")

    # ピースの一覧
    ids = kit["pieces"]
    per = 9
    for pi in range(0, len(ids), per):
        pg = new("ピースの一覧" if pi == 0 else "ピースの一覧 つづき")
        for k, cid in enumerate(ids[pi:pi + per]):
            row, col = divmod(k, 3)
            x0, y0 = 6 + col * 68, 22 + row * 38
            w = pg.piece(by_id, number, cid, font, x0, y0, 0.46, kit["overrides"].get(cid))
            card = by_id[cid]
            pg.text(x0, y0 + 24, card.get("label", ""), 3.2, INK)

    # こまったとき
    pg = new("こまったとき・気をつけること")
    notes = ["入らないとき: ピースの向きと、でっぱり・くぼみの形が合っているか見てみよう。形がちがうと入らないのは、まちがいを教えてくれているよ。",
             "ゆるいとき: 軽く押さえてはめ直そう。それでも動くときは、ピースの首のところをやさしく押さえて。",
             "読み取れないとき: 明るい場所で、上から平らに写そう。ピースの列を、できるだけ大きく写そう。",
             "チップ・ちいさい部品は、口に入れないでね。",
             "ピースを曲げたり、強く引っぱったりしないで。折れることがあります。",
             "STL（3D プリンタ用のデータ）は popcorn.itya.site で無料で配っています。自分で刷ることもできます。"]
    for i, t in enumerate(notes):
        pg.text(10, 22 + i * 17, "・" + t[:46], 3.8, INK)
        if len(t) > 46:
            pg.text(13, 22 + i * 17 + 7, t[46:], 3.8, INK)

    total = len(pages)
    out.mkdir(parents=True, exist_ok=True)
    imgs = []
    for n, (pg, title) in enumerate(pages, 1):
        if n > 1:  # ページ番号を入れなおす
            pg.rr(PW / 2 - 14, PH - 9, PW / 2 + 14, PH - 3, 0, CREAM)
            pg.text(PW / 2, PH - 7, f"{n} / {total}", 3.2, (130, 140, 170), anchor="c")
        pg.im.save(out / f"manual-{key}-{n:02d}.png")
        imgs.append(pg.im)
    imgs[0].save(out / f"manual-{key}.pdf", save_all=True, append_images=imgs[1:], resolution=200.0)
    # 1 まい にまとめた見本（4 列）
    cols = 3
    th = [im.resize((im.width // 3, im.height // 3), Image.LANCZOS) for im in imgs]
    rows = (len(th) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * th[0].width + (cols + 1) * 10, rows * th[0].height + (rows + 1) * 10), (60, 60, 70))
    for i, im in enumerate(th):
        sheet.paste(im, (10 + (i % cols) * (im.width + 10), 10 + (i // cols) * (im.height + 10)))
    sheet.save(out / f"manual-{key}-all.png")
    return total


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--kit", choices=list(KITS) + ["all"], default="all")
    args = ap.parse_args()
    with v3.variant("C"):
        v3.enable_bool()
        v3.merge_types()
        v3.enable_grip(r.GRIP_MM)
        for k in (KITS if args.kit == "all" else [args.kit]):
            print(k, build(k, args.fonts, args.out), "pages")


if __name__ == "__main__":
    main()
