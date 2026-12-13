"""案 A の全ブロックを上から見た絵にする（本番のイメージ）。

    python tools/render_v3_catalog.py --fonts path/to/fonts --out out_dir [--marker badge]

path/to/fonts に DotGothic16-Regular.ttf（ピースの文字）と DotGothic16-JP.ttf（絵の見出し）を置く。
つなぎ目は build_puzzle_3d_v3.py の候補 C。設定ピース（スロット + 数字チップ）の形は提案で、まだ試し刷りしていない。

設定ピースは、コードに書くときの並びのまま 1 行に置く。たとえば Filter(@ > 4) は
「Filter(@」「チップ >」「チップ 4」「)」の順に左から並び、ピースの横幅は中身に合わせて変える。

出すもの: all-pieces-top-view.png / example-line-top-view.png / expansion-blocks-top-view.png / marker-options.png
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from shapely import affinity
from shapely.geometry import Point, box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d as b  # noqa: E402
import build_puzzle_3d_v3 as v3  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / "puzzle" / "kit3d" / "kit.json"
SC = 4.0  # px / mm
BG = (255, 247, 230)
COLORS = {"value": (74, 176, 96), "tool": (72, 112, 212), "end": (240, 76, 140), "bool": (150, 90, 200)}
CHIP_COLOR = (240, 76, 140)
SLOT = {"value": (50, 130, 70), "tool": (45, 75, 160), "end": (170, 40, 95), "bool": (100, 60, 140)}
SLOT_CL = 0.25
CHIP_W = v3.CHIP + 2 * SLOT_CL  # スロットの一辺
TOKEN_PX = 0.62  # コードの文字（チップ以外）の 1 ドットの大きさ(mm)
GAP = 1.6  # 並びの要素のあいだ
ROW_Y = 25.0  # 設定ピースの 1 行の中心（下から）
MARKER = "beads"
GRIP_MM = 0.1  # くぼみの入口の「押さえ」が首にくいこむ量（mm・片側）
NBITS = 7  # ID は 7 ビット（128 種類。ブロックは Bool まで入れて 68 種）
TAB = 26.0  # 出っぱりの長さ（絵の余白に入れる）


def T(i, kind, label, ins, out, tokens, example=None, **kw):
    """設定ピース。tokens は左から並べる要素で、'$' がチップのスロット。"""
    d = dict(id=i, kind=kind, label=label, out=out, tokens=tokens, example=example or [], **kw)
    if ins:
        d["in"] = ins
    return d


def F(i, kind, code, label, ins, out):
    """固定のピース（文字だけ）"""
    d = dict(id=i, kind=kind, code=code, label=label, out=out)
    if ins:
        d["in"] = ins
    return d


SETTING = [
    T("S1", "value", "数の入れ物", None, "num", ["$", "$", "$"], ["1", "2", "0"]),
    T("S2", "value", "リストの入れ物", None, "list", ["[", "$", ",", "$", ",", "$", ",", "$", ",", "$", "]"], ["5", "3", "8", "1", "6"]),
    T("S3", "tool", "条件でしぼる", ["list"], "list", ["Filter(@", "$", "$", ")"], [">", "4"]),
    T("S4", "tool", "前から N 個", ["list"], "list", ["Take(", "$", ")"], ["2"]),
    T("S5", "tool", "ぜんぶ N 倍など", ["list"], "list", ["Map(@", "$", "$", ")"], ["×", "2"]),
    T("S6", "tool", "条件に合う数", ["list"], "num", ["Count(@", "$", "$", ")"], [">", "3"]),
]
EXPANSION = [
    # 算数パック
    F("N1", "tool", ">> Abs", "絶対値", ["num"], "num"),
    F("N2", "tool", ">> Sqrt", "平方根", ["num"], "num"),
    F("N3", "tool", ">> Round", "四捨五入", ["num"], "num"),
    F("N4", "tool", ">> Floor", "切り捨て", ["num"], "num"),
    F("N5", "tool", ">> Ceil", "切り上げ", ["num"], "num"),
    F("N6", "tool", ">> Sign", "正か負か", ["num"], "num"),
    T("N7", "tool", "たす・ひく・かける・わる", ["num"], "num", ["Calc(@", "$", "$", ")"], ["+", "5"]),
    T("N8", "tool", "N 乗", ["num"], "num", ["Pow(", "$", ")"], ["3"]),
    T("N9", "tool", "N で割った余り", ["num"], "num", ["Mod(", "$", ")"], ["7"]),
    T("N10", "value", "N から M までの数のリスト", None, "list", ["Range(", "$", ",", "$", ")"], ["1", "9"]),
    # リストパック
    F("L1", "tool", ">> SortDesc", "大きい順", ["list"], "list"),
    F("L2", "tool", ">> Cumulative", "ここまでの合計", ["list"], "list"),
    T("L3", "tool", "前から N 個すてる", ["list"], "list", ["Drop(", "$", ")"], ["2"]),
    F("L4", "tool", ">> Last", "さいごの 1 つ", ["list"], "num"),
    F("L5", "tool", ">> Average", "平均", ["list"], "num"),
    F("L6", "tool", ">> Max", "最大", ["list"], "num"),
    F("L7", "tool", ">> Min", "最小", ["list"], "num"),
    F("L8", "tool", ">> Product", "ぜんぶ掛ける", ["list"], "num"),
    F("L9", "tool", ">> Median", "まん中の値", ["list"], "num"),
    F("L10", "tool", ">> Mode", "いちばん多い値", ["list"], "num"),
    # もじパック
    F("T1", "tool", ">> Uppercase", "大文字にする", ["text"], "text"),
    F("T2", "tool", ">> Lowercase", "小文字にする", ["text"], "text"),
    F("T3", "tool", ">> Capitalize", "先頭だけ大文字", ["text"], "text"),
    F("T4", "tool", ">> Trim", "前後の空白を消す", ["text"], "text"),
    F("T5", "tool", ">> Words", "単語に分ける", ["text"], "tlist"),
    F("T6", "tool", ">> Lines", "行に分ける", ["text"], "tlist"),
    T("T7", "tool", "区切りで分ける", ["text"], "tlist", ['Split("', "$", '")'], ["a"]),
    T("T8", "tool", "文字を入れかえる", ["text"], "text", ['Replace("', "$", '", "', "$", '")'], ["a", "b"]),
    T("T9", "tool", "何回出るか", ["text"], "num", ['Occurrences("', "$", '")'], ["a"]),
]
BOOLPACK = [
    F("B13", "value", "true", "真（true）", None, "bool"),
    F("B14", "value", "false", "偽（false）", None, "bool"),
    T("B1", "tool", "条件に合うか", ["num"], "bool", ["Test(@", "$", "$", ")"], [">", "5"]),
    F("B2", "tool", ">> IsPrime", "素数か", ["num"], "bool"),
    F("B3", "tool", ">> IsLeapYear", "うるう年か", ["num"], "bool"),
    T("B4", "tool", "N から M の間か", ["num"], "bool", ["Between(", "$", ",", "$", ")"], ["1", "9"]),
    F("B5", "tool", ">> IsEmpty", "空か", ["list"], "bool"),
    T("B6", "tool", "N をふくむか", ["list"], "bool", ["Contains(", "$", ")"], ["5"]),
    T("B7", "tool", "1 つでも当てはまるか", ["list"], "bool", ["Any(@", "$", "$", ")"], [">", "7"]),
    T("B8", "tool", "ぜんぶ当てはまるか", ["list"], "bool", ["All(@", "$", "$", ")"], ["<", "9"]),
    T("B9", "tool", "この文字で始まるか", ["text"], "bool", ['StartsWith("', "$", '")'], ["p"]),
    F("B10", "tool", ">> IsBlank", "空白だけか", ["text"], "bool"),
    F("B11", "tool", ">> Not", "はんたい", ["bool"], "bool"),
    T("B12", "tool", "true なら A、false なら B", ["bool"], "num", ["Check(T:", "$", "F:", "$", ")"], ["1", "0"]),
]
CHIPS = list("0123456789") + [">", "<", "=", "%", "×", "+"]
LETTERS = list("abcdefghijklmnopqrstuvwxyz") + [",", "_", "-", "."]


class Canvas:
    def __init__(self, w_mm, h_mm, font_jp: Path):
        self.im = Image.new("RGB", (int(w_mm * SC), int(h_mm * SC)), BG)
        self.d = ImageDraw.Draw(self.im)
        self.fp = str(font_jp)

    @property
    def h_mm(self):
        return self.im.height / SC

    def text(self, x, y, s, size=18, fill=(20, 30, 70)):
        self.d.text((x * SC, y * SC), s, fill=fill, font=ImageFont.truetype(self.fp, size))

    def geom(self, g, dx, dy, fill, outline=None, hole=None):
        g = affinity.translate(g, dx, dy)
        for pg in ([g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))):
            if pg.is_empty:
                continue
            pts = [(x * SC, self.im.height - y * SC) for x, y in pg.exterior.coords]
            self.d.polygon(pts, fill=fill, outline=outline)
            for h in pg.interiors:
                self.d.polygon([(x * SC, self.im.height - y * SC) for x, y in h.coords], fill=hole or BG)


# ---------- 文字（基準線をそろえたドット絵） ----------

def run_text(text: str, font: Path, px: float = TOKEN_PX, size: int = 16):
    """文字列をドット絵の形にする。基準線がどの文字でも同じ高さなので、並べても上下がずれない。
    戻り値: (形, 横の長さ mm)。原点は文字列の左端・基準線で、y は上向き。"""
    f = ImageFont.truetype(str(font), size)
    adv = f.getlength(text)
    w, h, base = int(adv) + 3, size + 10, size + 3
    im = Image.new("1", (w, h), 0)
    ImageDraw.Draw(im).text((1, base), text, font=f, fill=1, anchor="ls")
    a = im.load()
    rows = []
    for y in range(h):
        x = 0
        while x < w:
            if a[x, y]:
                x0 = x
                while x < w and a[x, y]:
                    x += 1
                rows.append(box(x0, base - y - 1, x, base - y))
            x += 1
    shape = unary_union(rows) if rows else box(0, 0, 0, 0)
    return affinity.scale(shape, px, px, origin=(0, 0)), (adv + 1) * px


def cap_height(font: Path, px: float = TOKEN_PX, size: int = 16):
    s, _ = run_text("H", font, px, size)
    return s.bounds[3]


# ---------- マーカー（ID の印） ----------

def id_bits(n: int):
    bits = [(n >> i) & 1 for i in range(NBITS - 1, -1, -1)]
    return bits, sum(bits) % 2


def marker_geom(style: str, number: int, left: float, right: float):
    """上の面に白く浮き出す ID の印。style = dots（点の列）/ badge（3x3 のドット絵のバッジ）/ beads（輪と丸の列）/ none"""
    bits, par = id_bits(number)
    if style == "none":
        return None
    if style == "dots":
        band, _ = v3.id_band(number, left, right, NBITS, 3.0, 0.9)
        return band
    if style == "beads":
        n, d, pitch = NBITS + 1, 3.4, 3.9
        total = (n - 1) * pitch + d
        x0 = (left + right) / 2 - total / 2 + d / 2  # 左右中央
        y = 13.0  # 文字の列（中心 25）のすぐ下
        gs = []
        for i, v in enumerate(bits + [par]):
            c = Point(x0 + i * pitch, y).buffer(d / 2, 32)
            gs.append(c if v else c.difference(Point(x0 + i * pitch, y).buffer(d / 2 - 1.0, 32)))
        return unary_union(gs)
    if style == "badge":
        # 12 mm 角の枠の中に 3 x 3 のマス。左上は向きを決めるしるしでいつも白。残り 8 マス = ID 7 ビット + パリティ 1 ビット
        size, ring, cell, gap = 12.0, 1.0, 2.4, 0.6
        x0, y0 = left, 3.0
        frame = box(x0, y0, x0 + size, y0 + size).buffer(-1.5, 16).buffer(1.5, 16)
        inner = box(x0 + ring, y0 + ring, x0 + size - ring, y0 + size - ring).buffer(-0.8, 16).buffer(0.8, 16)
        gs = [frame.difference(inner)]
        pad = (size - 2 * ring - (3 * cell + 2 * gap)) / 2
        for k, v in enumerate([1] + bits + [par]):
            if not v:
                continue
            r, c = divmod(k, 3)
            x = x0 + ring + pad + c * (cell + gap)
            y = y0 + size - ring - pad - (r + 1) * cell - r * gap
            gs.append(box(x, y, x + cell, y + cell).buffer(-0.4, 8).buffer(0.4, 8))
        return unary_union(gs)
    raise ValueError(style)


# ---------- ピース ----------

def piece_layout(card, font: Path):
    """設定ピースの並び。戻り値: 横幅 W、(種類, x, 幅, 中身) のリスト（x は左端からの位置）"""
    sd = b.socket_depth(card)
    items, x = [], sd + 3.0
    ex = iter(card.get("example", []))
    for t in card["tokens"]:
        if t == "$":
            items.append(("slot", x, CHIP_W, next(ex, None)))
            x += CHIP_W + GAP
        else:
            shape, w = run_text(t, font)
            items.append(("text", x, w, shape))
            x += w + (GAP * 0.4 if t in (",", "]") or t.startswith(")") or t.startswith('"') else GAP)
    W = max(64.0, float(int(x + 3.0 - GAP + 0.99)))
    return W, items


def width_of(card, font):
    if card.get("tokens"):
        return piece_layout(card, font)[0]
    return plain_width(card, font)


def plain_width(card, font):
    """設定でないピースも、文字がはみ出さないよう中身に合わせて広げる"""
    txt = card["code"].replace(">> ", "").replace(" ", "")
    _, w = run_text(txt, font)
    sd = b.socket_depth(card)
    return max(card.get("W", 64.0), float(int(sd + 4.0 + w + 4.0 + 0.99)))


def draw_piece(cv: Canvas, card, number, font: Path, ox, oy, marker=None):
    """ピースを (ox, oy)（左下）に描く。出っぱりは右へ出る。戻り値: 本体の横"""
    marker = MARKER if marker is None else marker
    W0 = b.W
    try:
        items = None
        if card.get("tokens"):
            b.W, items = piece_layout(card, font)
        else:
            b.W = plain_width(card, font)
        shape = b.outline(card)
        sd = b.socket_depth(card)
        cv.geom(shape, ox, oy, COLORS[card["kind"]])
        white = []
        if items is not None:
            cap = cap_height(font)
            for kind, x, w, payload in items:
                if kind == "slot":
                    pocket = affinity.translate(v3.chip_shape().buffer(SLOT_CL, 64), x, ROW_Y - v3.CHIP / 2)
                    cv.geom(pocket, ox, oy, SLOT[card["kind"]])
                    if payload:
                        chip = affinity.translate(v3.chip_shape(), x + SLOT_CL, ROW_Y - v3.CHIP / 2)
                        cv.geom(chip, ox, oy, CHIP_COLOR)
                        white.append(affinity.translate(v3.glyph(payload, font, v3.CHIP / 2, v3.CHIP / 2), x + SLOT_CL, ROW_Y - v3.CHIP / 2))
                else:
                    white.append(affinity.translate(payload, x, ROW_Y - cap / 2))
        else:
            # 設定ピースと同じ 1 ドットの大きさ・同じ高さで書く（Sort だけ大きく見えないように）
            txt = card["code"].replace(">> ", "").replace(" ", "")
            shape, w = run_text(txt, font)
            cap = cap_height(font)
            white.append(affinity.translate(shape, (sd + 3.0 + b.W - 3.0) / 2 - w / 2, ROW_Y - cap / 2))
        if number is not None:
            m = marker_geom(marker, number, sd + 3.0, b.W - 3.0)
            if m is not None:
                white.append(m)
        cv.geom(unary_union(white), ox, oy, (255, 255, 255), hole=COLORS[card["kind"]])
        return b.W
    finally:
        b.W = W0


def pieces():
    cards = [v3.merge_card(c) for c in json.loads(KIT.read_text(encoding="utf-8"))["cards"]]
    by_id = {c["id"]: c for c in cards}
    number = {c["id"]: i + 1 for i, c in enumerate(cards)}
    # Display. は Bool も受けとる。くぼみが深くなる（26 mm）ので、本体を 72 mm にする
    by_id["D"] = dict(by_id["D"], **{"in": [*by_id["D"]["in"], "bool"]})
    for extra in (SETTING, EXPANSION, BOOLPACK):
        for s in extra:
            s = v3.merge_card(s)
            by_id[s["id"]] = s
            number[s["id"]] = len(number) + 1
    return by_id, number


# ---------- 絵 ----------

def rows_needed(by_id, ids, font, max_w):
    x, n = 5.0, 1
    for cid in ids:
        w = width_of(by_id[cid], font)
        if x + w + TAB > max_w and x > 5.0:
            x, n = 5.0, n + 1
        x += w + TAB + 6
    return n


def catalog_canvas(by_id, groups, font, font_jp, max_w, extra=0.0):
    H = 14 + sum(10 + rows_needed(by_id, ids, font, max_w) * 66 for _, ids in groups) + extra
    return Canvas(max_w + 10, H, font_jp)


def draw_groups(cv, by_id, number, groups, font, max_w, marker=None):
    y = 14.0
    for head, ids in groups:
        if head:
            cv.text(5, y, head, 20, (19, 32, 74))
        y += 10
        x = 5.0
        for cid in ids:
            card = by_id[cid]
            w = width_of(card, font)
            if x + w + TAB > max_w and x > 5.0:
                x, y = 5.0, y + 66
            draw_piece(cv, card, number[cid], font, x, cv.h_mm - (y + 44), marker)
            cv.text(x, y + 46, f"{cid}  {card.get('label', '')}", 15)
            x += w + TAB + 6
        y += 56
    return y


def draw_chips(cv, y, font, chips, text):
    cv.text(5, y, text, 17, (19, 32, 74))
    for i, ch in enumerate(chips):
        r, c = divmod(i, 15)
        cx = 5 + c * 18.0
        oy = cv.h_mm - (y + 10 + r * 18.0 + v3.CHIP)
        cv.geom(v3.chip_shape(), cx, oy, CHIP_COLOR)
        cv.geom(v3.glyph(ch, font, v3.CHIP / 2, v3.CHIP / 2), cx, oy, (255, 255, 255))


def all_pieces(font, font_jp, path, marker=None, max_w=440.0):
    by_id, number = pieces()
    groups = [
        ("値（緑）", ["KV1", "KV2", "KV3", "KV4"]),
        ("設定ピース: 値（緑）…スロットに数字チップを差して初期値を決める", ["S1", "S2"]),
        ("道具（青）", [f"KT{i}" for i in range(1, 15)]),
        ("設定ピース: 道具（青）…条件や個数をチップで決める", ["S3", "S4", "S5", "S6"]),
        ("おわり（ピンク）", ["D"]),
    ]
    cv = catalog_canvas(by_id, groups, font, font_jp, max_w, extra=60)
    cv.text(5, 3, "案A 本番のブロック（上から見たところ）。白は文字・矢印・ID のしるし（上の面に浮き出す）。色つきの四角いくぼみ=チップのスロット", 17)
    y = draw_groups(cv, by_id, number, groups, font, max_w, marker)
    draw_chips(cv, y, font, CHIPS, "数字チップ（14 mm 角・3 mm 厚。白い数字は上に 0.8 mm 浮く）0〜9 と > < = % × +")
    cv.im.save(path)


def expansion(font, font_jp, path, marker=None, max_w=440.0):
    by_id, number = pieces()
    groups = [
        ("算数パック（数 → 数）", [f"N{i}" for i in range(1, 11)]),
        ("リストパック（リスト → 数 / リスト）", [f"L{i}" for i in range(1, 11)]),
        ("もじパック（文字・文字のリスト）", [f"T{i}" for i in range(1, 10)]),
    ]
    cv = catalog_canvas(by_id, groups, font, font_jp, max_w, extra=90)
    cv.text(5, 3, "追加ブロックの案（上から見たところ）。今の 4 つの型のつなぎ目のままで、今のブロックとつながる", 17)
    y = draw_groups(cv, by_id, number, groups, font, max_w, marker)
    draw_chips(cv, y, font, LETTERS, "もじパックの文字チップ（a〜z と , _（空白） - .）。数字チップは算数パックとリストパックにも入れる")
    cv.im.save(path)


def bool_pack(font, font_jp, path, marker=None, max_w=440.0):
    by_id, number = pieces()
    groups = [
        ("真偽の値（緑）", ["B13", "B14"]),
        ("真偽パック（青）: 数・リスト・文字 → Bool", ["B1", "B2", "B3", "B4", "B5", "B6", "B7", "B8", "B9", "B10"]),
        ("真偽パック（青）: Bool を使う", ["B11", "B12"]),
    ]
    cv = catalog_canvas(by_id, groups, font, font_jp, max_w, extra=100)
    cv.text(5, 3, "Bool 型（ひし形 ◇ のつなぎ目）。Display. だけは今の 4 つの型に加えて Bool も受けとる", 17)
    y = draw_groups(cv, by_id, number, groups, font, max_w, marker)
    cv.text(5, y, "つなげた例: [5, 3, 8, 1, 6] >> Any(@ > 7) >> Check(T:1 F:0) >> Display.   8 が 7 より大きいので true → 1", 17, (19, 32, 74))
    chain = ["S2", "B7", "B12", "D"]
    x = 5.0
    for cid in chain:
        draw_piece(cv, by_id[cid], number[cid], font, x, cv.h_mm - (y + 10 + 44), marker)
        x += width_of(by_id[cid], font)
    cv.im.save(path)


def example_line(font, font_jp, path, marker=None):
    """[5, 3, 8, 1, 6] >> Filter(@ > 2) >> Sort >> Take(2) >> Sum >> Display.（こたえ 8）"""
    by_id, number = pieces()
    by_id = dict(by_id)
    by_id["S3"] = dict(by_id["S3"], example=[">", "2"])
    chain = ["S2", "S3", "KT11", "S4", "KT7", "D"]
    total = sum(width_of(by_id[c], font) for c in chain) + 30
    cv = Canvas(total + 10, 78, font_jp)
    cv.text(5, 3, "つなげた例: [5, 3, 8, 1, 6] >> Filter(@ > 2) >> Sort >> Take(2) >> Sum >> Display.  こたえ 8", 17)
    cv.text(5, 11, "1 が消える → 小さい順 3 5 6 8 → 前から 2 つ 3 5 → 足して 8。出っぱりが次のくぼみに入る", 15)
    x = 5.0
    for cid in chain:
        draw_piece(cv, by_id[cid], number[cid], font, x, 78 - (22 + 44), marker)
        x += width_of(by_id[cid], font)
    cv.im.save(path)


def marker_options(font, font_jp, path):
    """マーカーの見た目 4 案を、同じピース（Sort と Filter）で並べる"""
    by_id, number = pieces()
    styles = [("A 点の列（前の案）", "dots"), ("B バッジ（3x3 のドット絵）", "badge"), ("C 輪と丸の列", "beads"), ("D しるしなし（文字だけで読む）", "none")]
    cids = ["KT11", "S3"]
    W = sum(width_of(by_id[c], font) + TAB + 10 for c in cids) + 10
    cv = Canvas(W, 20 + len(styles) * 74, font_jp)
    cv.text(5, 3, "マーカー（ID のしるし）の見た目 4 案。白は上の面に浮き出す部分", 17)
    for r, (name, st) in enumerate(styles):
        y = 14 + r * 74
        cv.text(5, y, name, 18, (19, 32, 74))
        x = 5.0
        for cid in cids:
            draw_piece(cv, by_id[cid], number[cid], font, x, cv.h_mm - (y + 10 + 44), st)
            x += width_of(by_id[cid], font) + TAB + 10
    cv.im.save(path)


# ---------- セットごとの中身 ----------

SETS = {
    "set-8": dict(
        title="スターターセット（厳選 8 種）", price="1,000 円（仮）",
        groups=[("値（緑）", ["S2"]), ("道具（青）", ["S3", "S5", "S4", "KT11", "KT7", "KT8"]), ("おわり（ピンク）", ["D"])],
        chips={**{str(i): 2 for i in range(10)}, ">": 1, "<": 1, "=": 1, "×": 1},
        papers=10, note="リストを加工して数を出す話だけで遊べる最小セット。型は数とリストだけ",
    ),
    "set-16": dict(
        title="ベーシックセット（16 種）", price="1,500 円（仮）",
        groups=[("値（緑）", ["S1", "S2", "KV2", "N10"]),
                ("道具（青）", ["S3", "S5", "S4", "S6", "N7", "KT11", "KT12", "KT7", "KT8", "KT3", "KT5"]),
                ("おわり（ピンク）", ["D"])],
        chips={**{str(i): 3 for i in range(10)}, ">": 1, "<": 1, "=": 1, "%": 1, "×": 1, "+": 1},
        papers=20, note="8 種セットを含む。数・リスト・文字の 3 つの型をひととおり触れる",
    ),
    "set-complete": dict(
        title="マスターセット（コンプリート 54 種）", price="5,000 円（仮）限定 2 セット",
        groups=[("値（緑）", ["S1", "S2", "KV2", "KV4", "N10", "B13", "B14"]),
                ("設定ピース（青）", ["S3", "S4", "S5", "S6", "N7", "L3", "T7", "T8", "B1", "B4", "B6", "B7", "B8", "B9", "B12"]),
                ("道具（青）算数・リスト・もじ・真偽", ["KT1", "KT2", "KT3", "KT4", "KT5", "KT6", "KT7", "KT8", "KT9", "KT11", "KT12", "KT14",
                                           "N1", "N2", "N3", "N4", "N8", "N9", "L1", "L4", "L5", "L6", "L7", "L9",
                                           "T1", "T2", "T4", "T5", "B2", "B5", "B11"]),
                ("おわり（ピンク）", ["D"])],
        chips={**{str(i): 4 for i in range(10)}, **{c: 3 for c in ">< =%×+".replace(" ", "")},
               **{c: 1 for c in "abcdefghijklmnopqrstuvwxyz"}, ",": 1, "_": 1, "-": 1, ".": 1},
        papers=40, note="ここまでの全ブロック。Bool 12 種を含む（切った 10 種は入れない）",
    ),
}
PAPER_COLORS = [(255, 224, 120), (110, 150, 235), (240, 110, 160)]


def set_card(key, font, font_jp, path, marker=None, max_w=440.0):
    spec = SETS[key]
    by_id, number = pieces()
    groups = spec["groups"]
    n_pieces = sum(len(ids) for _, ids in groups)
    n_chips = sum(spec["chips"].values())
    chip_rows = (len(spec["chips"]) + 14) // 15
    extra = 20 + chip_rows * 26 + 40
    cv = catalog_canvas(by_id, groups, font, font_jp, max_w, extra=extra)
    cv.text(5, 3, f"{spec['title']}  {spec['price']}", 22, (19, 32, 74))
    cv.text(5, 10, f"ピース {n_pieces} 個 ・ チップ {n_chips} 個 ・ 紙（お題カード）{spec['papers']} 枚 ・ 説明 1 枚。{spec['note']}", 15)
    # ピース
    y = 20.0
    for head, ids in groups:
        cv.text(5, y, f"{head}  {len(ids)} 個", 18, (19, 32, 74))
        y += 10
        x = 5.0
        for cid in ids:
            card = by_id[cid]
            w = width_of(card, font)
            if x + w + TAB > max_w and x > 5.0:
                x, y = 5.0, y + 66
            draw_piece(cv, card, number[cid], font, x, cv.h_mm - (y + 44), marker)
            cv.text(x, y + 46, f"{cid}  {card.get('label', '')}", 15)
            x += w + TAB + 6
        y += 56
    # チップ（種類ごとに「×個数」）
    cv.text(5, y, f"チップ 合計 {n_chips} 個（種類ごとの個数）", 18, (19, 32, 74))
    y += 10
    for i, (ch, n) in enumerate(spec["chips"].items()):
        r, c = divmod(i, 15)
        cx = 5 + c * 29.0
        oy = cv.h_mm - (y + r * 26.0 + v3.CHIP)
        cv.geom(v3.chip_shape(), cx, oy, CHIP_COLOR)
        cv.geom(v3.glyph(ch, font, v3.CHIP / 2, v3.CHIP / 2), cx, oy, (255, 255, 255))
        cv.text(cx + 1, y + r * 26.0 + 15, f"x{n}", 14)
    y += chip_rows * 26.0 + 8
    # 紙
    cv.text(5, y, f"紙  お題カード {spec['papers']} 枚（黄・青・ピンクの 3 色の紙）と、説明 1 枚", 18, (19, 32, 74))
    y += 10
    for i, col in enumerate(PAPER_COLORS):
        x0 = 5 + i * 34.0
        oy = cv.h_mm - (y + 24)
        cv.geom(box(0, 0, 30, 24), x0, oy, col)
    cv.im.save(path)


PKG = {
    "starter": dict(name="スターターセット", en="STARTER", series="8ピース", col=(255, 214, 90), dark=(224, 170, 30), box=(34, 86, 190),
                    rows=[["S2", "S3", "KT11"], ["S4", "KT7", "D"]], pieces=8, chips=24, cards=10, price="1,000 円（仮）", quests=10, quote="リストをつなげて答えを出そう"),
    "basic": dict(name="ベーシックセット", en="BASIC", series="16ピース", col=(110, 200, 245), dark=(70, 160, 220), box=(24, 120, 120),
                  rows=[["S1", "N7", "KT8", "D"], ["KV2", "KT3", "KT12", "KT5", "D"]], pieces=16, chips=36, cards=20, price="1,500 円（仮）", quests=20, quote="数・リスト・文字をひととおり"),
    "master": dict(name="マスターセット", en="MASTER", series="54ピース", col=(255, 120, 170), dark=(210, 70, 125), box=(120, 40, 150),
                   rows=[["S2", "B7", "B12", "D"], ["KV2", "T1", "KT3", "KT12", "KT5"], ["S1", "N7", "N8", "KT8", "D"]], pieces=54, chips=88, cards=40, price="5,000 円（仮）限定 2 セット", quests=40, quote="ぜんぶ入り。自分でお題を作れる"),
}


def rrect(cv, x0, y0, x1, y1, r, fill, outline=None, width=1):
    """mm 指定（上が 0）の角丸四角"""
    cv.d.rounded_rectangle([x0 * SC, y0 * SC, x1 * SC, y1 * SC], radius=r * SC, fill=fill, outline=outline, width=width)


def pixel_kernel(cv, cx, cy, u, col):
    """ポップコーンの粒（ドット絵）"""
    pat = ["..XX..", ".XXXX.", "XXXXXX", "XXXXXX", ".XXXX.", "..XX.."]
    for r, row in enumerate(pat):
        for c, ch in enumerate(row):
            if ch == "X":
                cv.d.rectangle([(cx + c * u) * SC, (cy + r * u) * SC, (cx + (c + 1) * u) * SC - 1, (cy + (r + 1) * u) * SC - 1], fill=col)


def _font(cv, size):
    return ImageFont.truetype(cv.fp, size)


def _ctext(cv, cx, y, s, size, fill):
    f = _font(cv, size)
    cv.d.text((cx * SC - cv.d.textlength(s, font=f) / 2, y * SC), s, fill=fill, font=f)


def product_shot(spec, font, font_jp, marker=None):
    """完成写真: 白い台の上に、ピースをつなげた列とチップをならべる（実物大の絵 → 縮小して箱にはる）"""
    by_id, number = pieces()
    rows = spec["rows"]
    row_w = [sum(width_of(by_id[c], font) for c in r) for r in rows]
    bw, bh = max(row_w) + 56, len(rows) * 58 + 26
    cv = Canvas(bw, bh, font_jp)
    rrect(cv, 0, 0, bw, bh, 6, (244, 246, 250), outline=(180, 190, 210), width=3)
    # 台のあな（グリッド）
    for gx in range(8, int(bw) - 4, 12):
        for gy in range(8, int(bh) - 4, 12):
            cv.d.ellipse([gx * SC, gy * SC, (gx + 3) * SC, (gy + 3) * SC], fill=(224, 228, 238))
    y = 12.0
    for r, w in zip(rows, row_w):
        x = 14.0 + (max(row_w) - w) * (0.0 if y < 40 else 0.25)
        for cid in r:
            draw_piece(cv, by_id[cid], number[cid], font, x, cv.h_mm - (y + 44), marker)
            x += width_of(by_id[cid], font)
        y += 58
    # チップを台にちらす
    for k, ch in enumerate("5381"):
        cx = bw - 22 - (k % 2) * 17
        oy = cv.h_mm - (bh - 20 - (k // 2) * 17 + v3.CHIP * 0)
        cv.geom(v3.chip_shape(), cx, oy - v3.CHIP * 0.2, CHIP_COLOR)
        cv.geom(v3.glyph(ch, font, v3.CHIP / 2, v3.CHIP / 2), cx, oy - v3.CHIP * 0.2, (255, 255, 255))
    return cv.im


def package(key, font, font_jp, path, marker=None):
    """箱の表面のイメージ（電脳サーキットの箱のように、ロゴ・完成写真・数のバッジ）。300 x 220 mm"""
    import random
    from PIL import ImageFilter
    spec = PKG[key]
    navy, cream = (19, 32, 74), (255, 246, 226)
    W_, H_ = 300, 220
    cv = Canvas(W_, H_, font_jp)
    # 地: セットの色の箱。ななめの帯でにぎやかに
    rrect(cv, 0, 0, W_, H_, 0, spec["box"])
    for k in range(-3, 9):
        cv.d.polygon([((k * 45) * SC, 0), ((k * 45 + 22) * SC, 0), ((k * 45 - 60 + 22) * SC, H_ * SC), ((k * 45 - 60) * SC, H_ * SC)],
                     fill=tuple(min(255, c + 10) for c in spec["box"]))
    rrect(cv, 5, 5, W_ - 5, H_ - 5, 6, None, outline=spec["col"], width=5)
    # 完成写真（ななめにして、かげをつける）
    shot = product_shot(spec, font, font_jp, marker).convert("RGBA")
    scale = (W_ * SC * 0.66) / shot.width
    shot = shot.resize((int(shot.width * scale), int(shot.height * scale)), Image.LANCZOS).rotate(-6, expand=True, resample=Image.BICUBIC)
    shadow = Image.new("RGBA", shot.size, (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 120), mask=shot.split()[3])
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    px, py = int((W_ * 0.31) * SC), int(62 * SC)
    cv.im.paste(shadow, (px + 12, py + 14), shadow)
    cv.im.paste(shot, (px, py), shot)
    # ロゴバッジ（左上。電脳サーキットのように、角丸の赤い枠に白ぬき）
    rrect(cv, 12, 12, 140, 56, 10, (255, 255, 255))
    rrect(cv, 15, 15, 137, 53, 8, (214, 40, 70))
    _ctext(cv, 76, 17, "PopCorn", 66, (255, 255, 255))
    _ctext(cv, 76, 40, "ポップコーン  プログラミング パズル", 17, (255, 232, 160))
    # 右上: 年齢とコピー
    _ctext(cv, 232, 16, spec["quote"], 24, cream)
    rrect(cv, 202, 34, 290, 46, 4, spec["col"])
    _ctext(cv, 246, 35, "小学生〜  遊べるお題つき", 17, navy)
    # 左: BUILD バッジ（BUILD OVER 300 のかわり）
    _ctext(cv, 50, 64, "ミッション", 24, cream)
    cv.d.text((20 * SC, 74 * SC), str(spec["quests"]), fill=spec["col"], font=_font(cv, 120))
    _ctext(cv, 52, 118, "つのお題に", 22, cream)
    _ctext(cv, 52, 126, "ちょうせん", 22, cream)
    # 左下: シリーズバッジ（300シリーズ / 実験数 305通り のかわり）
    rrect(cv, 8, 168, 120, 214, 4, (255, 255, 255))
    rrect(cv, 8, 168, 120, 182, 4, spec["dark"])
    cv.d.rectangle([8 * SC, 176 * SC, 120 * SC, 182 * SC], fill=spec["dark"])
    _ctext(cv, 64, 169, f"{spec['en']}  {spec['series']}", 22, (255, 255, 255))
    _ctext(cv, 64, 183, spec["name"], 28, navy)
    # 右下: 中身と値段
    _ctext(cv, 232, 186, f"ピース {spec['pieces']} ・ チップ {spec['chips']} ・ お題カード {spec['cards']}", 17, cream)
    rrect(cv, 196, 196, 292, 214, 5, spec["col"])
    _ctext(cv, 244, 198, spec["price"] + "  popcorn.itya.site", 17, navy)
    # ポップコーンの粒
    rnd = random.Random(key)
    for k in range(10):
        pixel_kernel(cv, 150 + rnd.random() * 140, 2 + rnd.random() * 10, 1.4 + rnd.random() * 1.0, rnd.choice([cream, (255, 255, 255), spec["col"]]))
    cv.im.save(path)


def main():
    global MARKER
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--marker", default=MARKER, choices=["dots", "badge", "beads", "none"])
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    font = args.fonts / "DotGothic16-Regular.ttf"
    font_jp = args.fonts / "DotGothic16-JP.ttf"
    MARKER = args.marker
    with v3.variant("C"):
        v3.enable_bool()
        v3.merge_types()
        v3.enable_grip(GRIP_MM)
        all_pieces(font, font_jp, args.out / "all-pieces-top-view.png")
        example_line(font, font_jp, args.out / "example-line-top-view.png")
        expansion(font, font_jp, args.out / "expansion-blocks-top-view.png")
        bool_pack(font, font_jp, args.out / "bool-pack-top-view.png")
        marker_options(font, font_jp, args.out / "marker-options.png")
        for k in SETS:
            set_card(k, font, font_jp, args.out / f"{k}-contents.png")
        for k in PKG:
            package(k, font, font_jp, args.out / f"package-{k}.png")


if __name__ == "__main__":
    main()
