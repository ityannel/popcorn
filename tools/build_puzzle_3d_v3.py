"""Ver2 見直し案の試し刷り STL（-v3）を作る。

作るもの（--out の下）:
  0-joint-test-list-v3.stl   リスト型 [■] [▲] の つなぎ目 3 種（A=今の v2 / B=頭 22 mm / C=頭 22 mm＋首 6 mm（● ▲ は 5.5 mm））を 1 枚で比べる
  0-joint-test-scalar-v3.stl 数 ● 文字 ▲ の つなぎ目 2 種（A=今の v2 / C=首 5.5 mm）と、Bool ◇（C）
  1-chip-test-v3.stl         数字チップのスロット 3 つ（すきま .15 / .25 / .35）とチップ 14 個
  2-idband-test-v3.stl       上の面の ID ドット帯つきピース 3 枚（KV1 → KT9 → D）
  3-pin-test-v3.stl          案 B の積み上げ用ピン 3 種（● ▲ リスト）。ピンが上、穴が下の向きで刷る

使い方:
    python tools/build_puzzle_3d_v3.py --fonts path/to/fonts --out puzzle/kit3d/v3-test
    python tools/build_puzzle_3d_v3.py --fonts path/to/fonts --check     # ピンとチップの検査

つなぎ目の候補は、tools/build_puzzle_3d.py の寸法表 J を上書きして作る（形の考え方は同じ）。
文字・ID ドット・チップの数字は白で刷る（上のほうの層で色を替える）。
"""

from __future__ import annotations

import argparse
import contextlib
import json
import sys
from pathlib import Path

from shapely import affinity
from shapely.geometry import Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d as b  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / "puzzle" / "kit3d" / "kit.json"

# つなぎ目の候補。A は今の v2。J のうち上書きする値だけ書く
VARIANTS = {
    "A": {},
    "B": dict(bw=22.0),
    "C": dict(bw=22.0, list_neck=6.0, one_neck=5.5, sh=14.0),
}

# 数字チップ
CHIP = 14.0  # 一辺
CHIP_R = 2.0  # 角の丸み
CHIP_H = 3.0  # 本体の厚さ（上に文字が 0.8 mm 浮く）
CHIP_CLEARANCES = (0.15, 0.25, 0.35)
CHIP_GLYPHS = list("0123456789") + [">", "<", "=", "%"]

# ID ドット帯: 先頭のしるし 1 つ（いつも白）＋ ID 5 ビット ＋ パリティ 1 つ
DOT = 3.5
DOT_GAP = 1.25
BAND_Y = b.D - 8.0


def enable_bool(half_diag: float = 10.5):
    """Bool 型のつなぎ目（ひし形 ◇）を足す。ひし形の頂点が下（ふち側）と上に来る。
    他の 4 型とは、どのくぼみにも 2 mm 以上はみ出して入らない（検査済み: 半対角 10.5 mm）。
    tab()・TYPES・SYMBOL に登録するだけなので、build_puzzle_3d.py の check()・coupon() がそのまま使える。"""
    if "bool" in b.TYPES:
        return
    orig = b.tab

    def tab(kind: str):
        if kind != "bool":
            return orig(kind)
        y0, d = b.J["one_neck"], half_diag
        head = b._round(Polygon([(0, y0), (d, y0 + d), (0, y0 + 2 * d), (-d, y0 + d)]), b.J["round"])
        shape = unary_union([box(-b.J["neck_w"] / 2, -5.0, b.J["neck_w"] / 2, y0 + 3.0), head])
        shape = b._round(b._fillet(shape, b.J["fillet"]), b.J["round"])
        return shape.intersection(box(-40, -0.01, 40, 60))

    b.tab = tab
    b.TYPES = (*b.TYPES, "bool")
    b.SYMBOL["bool"] = "◇"


# ---------- はまったあと動かないようにする「押さえ」（クラッシュリブ） ----------
GRIP = 0.0  # 首にくいこませる量（mm・片側）。0 なら押さえなし
GRIP_V0, GRIP_V1 = 1.4, 3.9  # くぼみの入口から数えた押さえの範囲（どの型の首もここは同じ太さ）


def grip_ribs(interference: float, clearance: float = None):
    """くぼみの入口の首のすきまの両がわに、ごく小さなでっぱりを足す。出っぱりの首（太さ neck_w）に
    interference だけくいこんで、はまった型を動かなくする。上から（z 方向に）落としてはめるので、くいこみはそのとき押される。
    座標は くぼみの局所（横 u, ふちから外へ v）"""
    if interference <= 0:
        return None
    c = b.CLEARANCE if clearance is None else clearance
    half = b.J["neck_w"] / 2
    ribs = []
    for sgn in (-1, 1):
        u0, u1 = sorted((sgn * (half + c + 0.3), sgn * (half - interference)))
        r = box(u0, GRIP_V0, u1, GRIP_V1)
        ribs.append(r.buffer(-0.25, 16).buffer(0.25, 16))
    return unary_union(ribs)


def enable_grip(interference: float = 0.1):
    """b.outline と b.coupon（くぼみの小片）に押さえを足す。何度よんでも 1 回だけ"""
    global GRIP
    GRIP = interference
    if getattr(b, "_grip_patched", False):
        return
    orig_outline, orig_coupon = b.outline, b.coupon

    def outline(card, clearance=b.CLEARANCE):
        body = orig_outline(card, clearance)
        if card.get("in") and GRIP > 0:
            body = orient(body.union(b._place(grip_ribs(GRIP, clearance), 0)), 1.0)
        return body

    def coupon(kind, font_path, clearance=None):
        body, text = orig_coupon(kind, font_path, clearance)
        if clearance is not None and GRIP > 0:
            ribs = affinity.affine_transform(grip_ribs(GRIP, clearance), [0, 1, -1, 0, 0, b.COUPON_D / 2])
            body = orient(body.union(ribs), 1.0)
        return body, text

    b.outline, b.coupon = outline, coupon
    b._grip_patched = True


@contextlib.contextmanager
def grip(interference: float):
    global GRIP
    old = GRIP
    enable_grip(interference)
    GRIP = interference
    try:
        yield
    finally:
        GRIP = old


def grip_plate(font: Path, path: Path):
    """押さえの強さ 3 段（0.0 / 0.1 / 0.2 mm のくいこみ）。それぞれ、出っぱり 1 つ＋くぼみ 1 つ（数 ●）"""
    items = []
    y = 0.0
    for g in (0.0, 0.1, 0.2):
        x = 0.0
        for kind in ("num", "text"):
            with variant("C"), grip(g):
                cell, w = joint_cell(kind, f"{g:.1f}", font)
            for geom, z0, z1, dx in cell:
                items.append((geom, z0, z1, x + dx, y))
            x += w + 10.0
        y -= b.COUPON_D + 8.0
    return emit(items, path, "popcorn v3 grip test")


def merge_types():
    """数のリストと文字のリストを 1 つの「リスト」にまとめる（型は 数・文字・リスト・Bool の 4 つ）。
    b.TYPES から tlist を外す。カードは merge_card() で付け替える"""
    b.TYPES = tuple(t for t in b.TYPES if t != "tlist")


def merge_card(card: dict) -> dict:
    """in / out の tlist を list に付け替えたカードを返す（もとのカードは変えない）"""
    c = dict(card)
    if c.get("in"):
        c["in"] = list(dict.fromkeys("list" if t == "tlist" else t for t in c["in"]))
    if c.get("out") == "tlist":
        c["out"] = "list"
    return c


@contextlib.contextmanager
def variant(name: str):
    old = dict(b.J)
    b.J.update(VARIANTS[name])
    try:
        yield
    finally:
        b.J.clear()
        b.J.update(old)


def rounded_box(w: float, h: float, r: float):
    return box(0, 0, w, h).buffer(-r, 64).buffer(r, 64)


def layers_flat(shape, text=None, h=b.H):
    """底の 2 層を細らせる（象の足）、上に文字。(形, z0, z1) のリスト"""
    out = [(shape.buffer(-b.FOOT, 64), 0.0, b.GUIDE_DEPTH), (shape, b.GUIDE_DEPTH, h)]
    if text is not None and not text.is_empty:
        out.append((text, h, h + b.TEXT_H))
    return out


PLATE_ITEMS: dict = {}


def emit(items, path: Path, name: str, limit=180.0):
    """items = [(形, z0, z1, dx, dy)]。中心を原点に置いて STL にする。"""
    PLATE_ITEMS[path.stem] = items
    tris = []
    for geom, z0, z1, dx, dy in items:
        tris += b.extrude(affinity.translate(geom, dx, dy), z0, z1)
    xs = [v[0] for t in tris for v in t]
    ys = [v[1] for t in tris for v in t]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    tris = [[(x - cx, y - cy, z) for x, y, z in t] for t in tris]
    size = (max(xs) - min(xs), max(ys) - min(ys))
    assert max(size) <= limit, (name, size)
    path.parent.mkdir(parents=True, exist_ok=True)
    b.write_stl(path, tris, name)
    return [round(v, 1) for v in size]


# ---------- つなぎ目の試し刷り ----------

def joint_cell(kind: str, tag: str, font: Path):
    """出っぱり 1 つ ＋ くぼみ 1 つ（すきま .35）。[(形, z0, z1, dx)], 幅"""
    items = []
    x = 0.0
    for c in (None, b.CLEARANCE):
        body, text = b.coupon(kind, font, c)
        minx, _, maxx, _ = body.bounds
        w = 18.0 if c is None else 36.0
        tagshape = b._label(tag, font, (minx + maxx) / 2 if c is None else (b.J["one_neck"] + 36) / 2, 4.0, 0.5)
        for geom, z0, z1 in layers_flat(body, unary_union([text, tagshape])):
            items.append((geom, z0, z1, x - minx))
        x += maxx - minx + 8.0
    return items, x - 8.0


def joint_plate(rows, font: Path, path: Path, cols=1):
    """rows = [[(kind, variant), ...]]  行ごとに左から並べる"""
    items = []
    y = 0.0
    width = 0.0
    for row in rows:
        x = 0.0
        for kind, var in row:
            with variant(var):
                cell, w = joint_cell(kind, var, font)
            for geom, z0, z1, dx in cell:
                items.append((geom, z0, z1, x + dx, y))
            x += w + 10.0
        width = max(width, x)
        y -= b.COUPON_D + 8.0
    return emit(items, path, "popcorn v3 joint test")


# ---------- 数字チップ ----------

def chip_shape():
    return rounded_box(CHIP, CHIP, CHIP_R)


LOW_GLYPHS = set(",._")  # 基準線（数字の下端）にそろえて下げる文字


def glyph(text: str, font: Path, cx: float, cy: float, px: float = 0.75):
    g = b._label(text, font, cx, cy, px)
    if text in LOW_GLYPHS and not g.is_empty:
        ref = b._label("0", font, cx, cy, px)
        g = affinity.translate(g, 0, ref.bounds[1] - g.bounds[1])
    return g


def chip_layers(ch: str, font: Path):
    body = chip_shape()
    text = glyph(ch, font, CHIP / 2, CHIP / 2)
    return [(body.buffer(-b.FOOT, 64), 0.0, b.GUIDE_DEPTH), (body, b.GUIDE_DEPTH, CHIP_H), (text, CHIP_H, CHIP_H + b.TEXT_H)]


def slot_piece(font: Path):
    """スロット 3 つのピース。ふちは出っぱり・くぼみなしの 64 x 44 の板。スロットの深さは CHIP_H。"""
    body = rounded_box(b.W, b.D, 2.0)
    pockets, labels = [], []
    xs = (14.0, 32.0, 50.0)
    for x, c in zip(xs, CHIP_CLEARANCES):
        pocket = affinity.translate(chip_shape().buffer(c, 64), x - CHIP / 2, b.D / 2 - CHIP / 2 + 3.0)
        pockets.append(pocket)
        labels.append(b._label(f"{c:.2f}"[1:], font, x, 6.5, 0.45))
    pockets = unary_union(pockets)
    top = body.difference(pockets)
    items = [
        (body.buffer(-b.FOOT, 64), 0.0, b.GUIDE_DEPTH),
        (body, b.GUIDE_DEPTH, CHIP_H),
        (top, CHIP_H, b.H),
        (unary_union(labels), b.H, b.H + b.TEXT_H),
    ]
    return items, body.bounds


def chip_plate(font: Path, path: Path):
    items = []
    piece, (_, _, pw, ph) = slot_piece(font)
    for geom, z0, z1 in piece:
        items.append((geom, z0, z1, 0.0, 0.0))
    per_row, pitch = 7, CHIP + 4.0
    for i, ch in enumerate(CHIP_GLYPHS):
        r, c = divmod(i, per_row)
        for geom, z0, z1 in chip_layers(ch, font):
            items.append((geom, z0, z1, c * pitch, -(8.0 + CHIP) - r * pitch))
    return emit(items, path, "popcorn v3 chip test")


# ---------- ID ドット帯 ----------

def id_bits(n: int, nbits: int = 5):
    bits = [(n >> i) & 1 for i in range(nbits - 1, -1, -1)]
    parity = sum(bits) % 2  # 白いドットの数（ID 5 つ＋パリティ）が偶数になるように
    return [1] + bits + [parity]


def id_band(n: int, left: float, right: float, nbits: int = 5, dot: float = DOT, gap: float = DOT_GAP):
    bits = id_bits(n, nbits)
    total = len(bits) * dot + (len(bits) - 1) * gap
    x0 = (left + right) / 2 - total / 2
    dots = []
    for i, v in enumerate(bits):
        if v:
            x = x0 + i * (dot + gap)
            dots.append(box(x, BAND_Y - dot / 2, x + dot, BAND_Y + dot / 2).buffer(-0.6, 16).buffer(0.6, 16))
    return unary_union(dots), total


def piece_items(card, number: int, font: Path):
    shape = b.outline(card)
    sd = b.socket_depth(card)
    label, _ = b.code_label(card, font, b.CLEARANCE, sd)
    arrow = b.arrow_mark(card)
    band, width = id_band(number, sd + 3.0, b.W - 3.0)
    assert (b.W - 3.0) - (sd + 3.0) >= width, (card["id"], sd, width)
    text = unary_union([g for g in (label, band) if g is not None])
    return layers_flat(shape, text), shape


def idband_plate(font: Path, path: Path, ids=("KV1", "KT9", "D")):
    cards = json.loads(KIT.read_text(encoding="utf-8"))["cards"]
    by_id = {c["id"]: c for c in cards}
    number = {c["id"]: i + 1 for i, c in enumerate(cards)}
    items = []
    with variant("C"):
        for cid, dx, dy in b.plate_layout(by_id, list(ids)):
            layers, _ = piece_items(by_id[cid], number[cid], font)
            for geom, z0, z1 in layers:
                items.append((geom, z0, z1, dx, dy))
    return emit(items, path, "popcorn v3 id band"), {cid: id_bits(number[cid]) for cid in ids}


# ---------- 案 B: 積み上げピン ----------

PIN_H = 8.0
HOLE_D = PIN_H + 0.4
UNIT = 36.0
UNIT_H = 12.0
PIN_CL = 0.35


def tri(side: float):
    h = side * 3 ** 0.5 / 2
    t = Polygon([(-side / 2, -h / 3), (side / 2, -h / 3), (0, 2 * h / 3)])
    return t.buffer(-2.0, 32).buffer(2.0, 32)


def pin_solid(kind: str):
    """ピンの断面（中心が原点）。"""
    if kind == "num":
        return Point(0, 0).buffer(7.0, 64)
    if kind == "text":
        return tri(18.0)
    if kind == "list":  # 筒
        return Point(0, 0).buffer(9.0, 64).difference(Point(0, 0).buffer(4.5, 64))
    raise ValueError(kind)


def hole_region(kind: str):
    """穴の断面（すきまこみ）。リストの穴は、真ん中に芯が立つ輪っか。"""
    if kind in ("num", "text"):
        return pin_solid(kind).buffer(PIN_CL, 64)
    return Point(0, 0).buffer(9.0 + PIN_CL, 64).difference(Point(0, 0).buffer(4.5 - PIN_CL, 64))


def unit_items(kind: str):
    c = UNIT / 2
    block = rounded_box(UNIT, UNIT, 3.0)
    hole = affinity.translate(hole_region(kind), c, c)
    pin = affinity.translate(pin_solid(kind), c, c)
    return [
        (block.difference(hole).buffer(-b.FOOT, 64), 0.0, b.GUIDE_DEPTH),
        (block.difference(hole), b.GUIDE_DEPTH, HOLE_D),
        (block, HOLE_D, UNIT_H),
        (pin, UNIT_H, UNIT_H + PIN_H),
    ]


def pin_plate(path: Path):
    items = []
    for i, kind in enumerate(("num", "text", "list")):
        for geom, z0, z1 in unit_items(kind):
            items.append((geom, z0, z1, i * (UNIT + 8.0), 0.0))
    return emit(items, path, "popcorn v3 pin test")


def pin_check():
    """どのピンをどの穴に入れても、合うのは同じ型だけか（中心を ±2 mm、回転 0〜345°で動かして、いちばん入れやすい置き方）"""
    import numpy as np

    kinds = ("num", "text", "list")
    ok = True
    print("ピン → 穴: はみ出す面積 mm²（0 なら入る / 5 以上ならはまらない）")
    for hk in kinds:
        hole = hole_region(hk)
        row = []
        for pk in kinds:
            best = 1e9
            for r in range(0, 360, 15):
                p = affinity.rotate(pin_solid(pk), r, origin=(0, 0))
                for dx in np.linspace(-2, 2, 9):
                    for dy in np.linspace(-2, 2, 9):
                        best = min(best, affinity.translate(p, dx, dy).difference(hole).area)
            good = (best < 1e-3) if pk == hk else (best >= 5.0)
            ok &= good
            row.append(f"{pk}: {best:7.2f}{'' if good else ' ✗'}")
        print(f"穴 {hk:5s}", "  ".join(row))
    return ok


def chip_check():
    """チップが穴に入り、同じ穴に隣のチップが入りこまず、浮き出しの文字が 4 mm の壁にならないか"""
    ok = True
    print("チップ: すきま / 穴との差 / 壁の最小幅（スロットの間）")
    xs = (14.0, 32.0, 50.0)
    for x, c in zip(xs, CHIP_CLEARANCES):
        pocket = chip_shape().buffer(c, 64)
        fits = chip_shape().difference(pocket).area < 1e-6
        gap = (xs[1] - xs[0]) - (CHIP + 2 * max(CHIP_CLEARANCES))
        good = fits and gap >= 3.0
        ok &= good
        print(f"  {c:.2f}: 入る={fits}  スロット間の壁 {gap:.2f} mm{'' if good else ' ✗'}")
    return ok


def preview(path: Path, font: Path, scale: float = 5.0):
    """各プレートを上から見た絵（本体は青、上に浮く文字・ドット・チップの数字は白）を 1 枚にまとめる。"""
    from PIL import Image, ImageDraw, ImageFont

    def polys(g):
        return [g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))

    panels = []
    for name, items in PLATE_ITEMS.items():
        xs, ys = [], []
        for g, z0, z1, dx, dy in items:
            x0, y0, x1, y1 = affinity.translate(g, dx, dy).bounds
            xs += [x0, x1]; ys += [y0, y1]
        minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
        w, h = int((maxx - minx) * scale) + 20, int((maxy - miny) * scale) + 20
        im = Image.new("RGB", (w, h + 34), (255, 247, 230))
        d = ImageDraw.Draw(im)
        d.text((8, 8), name, fill=(20, 30, 70), font=ImageFont.truetype(str(font), 18))
        d.rectangle((6, 34, w - 6, h + 30), fill=(228, 228, 236))
        for top in (False, True):
            for g, z0, z1, dx, dy in items:
                if name.startswith("1-chip"):
                    is_text = z1 - z0 < 1.0 and z0 >= CHIP_H - 1e-6 or (z0 >= b.H - 1e-6)
                elif name.startswith("3-pin"):
                    is_text = z0 >= UNIT_H - 1e-6
                else:
                    is_text = z0 >= b.H - 1e-6
                if is_text != top or (not top and z0 == 0.0):
                    continue
                for pg in polys(affinity.translate(g, dx, dy)):
                    pts = [(10 + (x - minx) * scale, 34 + 10 + (maxy - y) * scale) for x, y in pg.exterior.coords]
                    d.polygon(pts, fill=(255, 255, 255) if top else (70, 110, 210))
                    for hole in pg.interiors:
                        d.polygon([(10 + (x - minx) * scale, 44 + (maxy - y) * scale) for x, y in hole.coords], fill=(228, 228, 236))
        panels.append(im)
    W = max(p.width for p in panels)
    sheet = Image.new("RGB", (W, sum(p.height + 6 for p in panels)), (255, 247, 230))
    y = 0
    for p in panels:
        sheet.paste(p, (0, y)); y += p.height + 6
    sheet.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=False)
    ap.add_argument("--out", type=Path, default=ROOT / "puzzle" / "kit3d" / "v3-test")
    ap.add_argument("--check", action="store_true", help="ピンとチップの検査だけ")
    ap.add_argument("--preview", type=Path, help="上から見た絵を書き出す（PNG）")
    args = ap.parse_args()
    if args.check:
        sys.exit(0 if (pin_check() & chip_check()) else 1)
    assert args.fonts, "--fonts が要る"
    font = args.fonts / "DotGothic16-Regular.ttf"
    enable_bool()
    merge_types()
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    info = {}
    info["0-joint-test-list-v3"] = joint_plate(
        [[("list", "A")], [("list", "B")], [("list", "C")]],
        font, out / "0-joint-test-list-v3.stl")
    info["0-joint-test-scalar-v3"] = joint_plate(
        [[("num", "A"), ("text", "A")], [("num", "C"), ("text", "C")], [("bool", "C")]],
        font, out / "0-joint-test-scalar-v3.stl")
    info["1-chip-test-v3"] = chip_plate(font, out / "1-chip-test-v3.stl")
    size, bits = idband_plate(font, out / "2-idband-test-v3.stl")
    info["2-idband-test-v3"] = size
    info["3-pin-test-v3"] = pin_plate(out / "3-pin-test-v3.stl")
    info["4-grip-test-v3"] = grip_plate(font, out / "4-grip-test-v3.stl")
    (out / "v3-test.json").write_text(json.dumps({"sizes_mm": info, "id_bits": bits}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    for k, v in info.items():
        print(k, v)
    print("id bits", bits)
    if args.preview:
        preview(args.preview, font)


if __name__ == "__main__":
    main()
