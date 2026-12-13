"""案 A の全ブロックを上から見た絵にする（本番のイメージ）。

    python tools/render_v3_catalog.py --fonts path/to/fonts --out out_dir

path/to/fonts に DotGothic16-Regular.ttf（ピースの文字）と DotGothic16-JP.ttf（絵の見出し）を置く。
つなぎ目は build_puzzle_3d_v3.py の候補 C。設定ピース（スロット + 数字チップ）の形は提案で、まだ試し刷りしていない。
出すもの: all-pieces-top-view.png（ぜんぶのピースと、チップ） / example-line-top-view.png（つなげた例）
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
from shapely import affinity
from shapely.geometry import box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d as b  # noqa: E402
import build_puzzle_3d_v3 as v3  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
KIT = ROOT / "puzzle" / "kit3d" / "kit.json"
SC = 4.0  # px / mm
BG = (255, 247, 230)
COLORS = {"value": (74, 176, 96), "tool": (72, 112, 212), "end": (240, 76, 140)}
CHIP_COLOR = (240, 76, 140)
SLOT = {"value": (50, 130, 70), "tool": (45, 75, 160), "end": (170, 40, 95)}
SLOT_CL = 0.25
NBITS, DOTSZ, DOTGAP = 6, 3.2, 1.0  # 本番は ID 6 ビット（64 種類）。ドットは 3.2 mm

# 設定ピース（提案）。slots = スロットの数、example = 例のチップ。W は本体の横
SETTING = [
    dict(id="S1", kind="value", code="Num", label="数の入れ物", out="num", slots=3, example=["1", "2", "0"]),
    dict(id="S2", kind="value", code="List", label="リストの入れ物", out="list", slots=5, example=["5", "3", "8", "1", "6"], W=100.0),
    dict(id="S3", kind="tool", code="Filter (@", label="条件でしぼる", **{"in": ["list"]}, out="list", slots=2, example=[">", "4"]),
    dict(id="S4", kind="tool", code="Take (", label="前から N 個", **{"in": ["list"]}, out="list", slots=1, example=["2"]),
    dict(id="S5", kind="tool", code="Map (@", label="ぜんぶ N 倍など", **{"in": ["list"]}, out="list", slots=2, example=["×", "2"]),
    dict(id="S6", kind="tool", code="Count (@", label="条件に合う数", **{"in": ["list"]}, out="num", slots=2, example=[">", "3"]),
]
CHIPS = list("0123456789") + [">", "<", "=", "%", "×", "+"]


class Canvas:
    def __init__(self, w_mm, h_mm, font_jp: Path):
        self.im = Image.new("RGB", (int(w_mm * SC), int(h_mm * SC)), BG)
        self.d = ImageDraw.Draw(self.im)
        self.fp = str(font_jp)

    def text(self, x, y, s, size=18, fill=(20, 30, 70)):
        self.d.text((x * SC, y * SC), s, fill=fill, font=ImageFont.truetype(self.fp, size))

    def geom(self, g, dx, dy, fill, outline=None):
        g = affinity.translate(g, dx, dy)
        for pg in ([g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))):
            if pg.is_empty:
                continue
            pts = [(x * SC, self.im.height - y * SC) for x, y in pg.exterior.coords]
            self.d.polygon(pts, fill=fill, outline=outline)
            for h in pg.interiors:
                self.d.polygon([(x * SC, self.im.height - y * SC) for x, y in h.coords], fill=BG)


def draw_piece(cv: Canvas, card, number, font: Path, ox, oy, show_ids=True):
    """ピースを (ox, oy)（左下）に描く。つなぎ目の出っぱりは右へ出る。戻り値: 本体の横"""
    W0 = b.W
    b.W = card.get("W", W0)
    try:
        shape = b.outline(card)
        sd = b.socket_depth(card)
        col = COLORS[card["kind"]]
        cv.geom(shape, ox, oy, col)
        slots = card.get("slots")
        white = []
        if slots:
            left, right = sd + 3.0, b.W - 3.0
            pitch = v3.CHIP + 2 * SLOT_CL + 3.0
            total = slots * (v3.CHIP + 2 * SLOT_CL) + (slots - 1) * 3.0
            x0 = (left + right) / 2 - total / 2
            cy = 15.0
            for i in range(slots):
                x = x0 + i * pitch
                pocket = affinity.translate(v3.chip_shape().buffer(SLOT_CL, 64), x, cy - v3.CHIP / 2)
                cv.geom(pocket, ox, oy, SLOT[card["kind"]])
                ex = card.get("example")
                if ex and i < len(ex):
                    chip = affinity.translate(v3.chip_shape(), x + SLOT_CL, cy - v3.CHIP / 2)
                    cv.geom(chip, ox, oy, CHIP_COLOR)
                    white.append(affinity.translate(v3.glyph(ex[i], font, v3.CHIP / 2, v3.CHIP / 2), x + SLOT_CL, cy - v3.CHIP / 2))
            label = b._label(card["code"], font, (left + right) / 2, 31.0, 0.6)
            white.append(label)
            if show_ids:
                band, _ = v3.id_band(number, left, right, NBITS, DOTSZ, DOTGAP)
                white.append(affinity.translate(band, 0, 4.0))  # 上のほう（y=40）に出す
        else:
            label, _ = b.code_label(card, font, b.CLEARANCE, sd)
            white.append(label)
            arrow = b.arrow_mark(card)
            if arrow is not None:
                white.append(arrow)
            if show_ids:
                band, _ = v3.id_band(number, sd + 3.0, b.W - 3.0, NBITS, DOTSZ, DOTGAP)
                white.append(band)
        cv.geom(unary_union(white), ox, oy, (255, 255, 255))
        return b.W
    finally:
        b.W = W0


def pieces():
    cards = json.loads(KIT.read_text(encoding="utf-8"))["cards"]
    by_id = {c["id"]: c for c in cards}
    number = {c["id"]: i + 1 for i, c in enumerate(cards)}
    for k, s in enumerate(SETTING):
        by_id[s["id"]] = s
        number[s["id"]] = len(cards) + 1 + k
    return by_id, number


def catalog(font: Path, font_jp: Path, path: Path):
    by_id, number = pieces()
    rows = [
        ("値（緑）", ["KV1", "KV2", "KV3", "KV4"]),
        ("設定ピース: 値（緑）…スロットに数字チップを差して初期値を決める", ["S1", "S2"]),
        ("道具（青）", ["KT1", "KT2", "KT3", "KT4"]),
        ("", ["KT5", "KT6", "KT7", "KT8"]),
        ("", ["KT9", "KT10", "KT11", "KT12"]),
        ("", ["KT13", "KT14"]),
        ("設定ピース: 道具（青）…条件や個数をチップで決める", ["S3", "S4", "S5", "S6"]),
        ("おわり（ピンク）", ["D"]),
    ]
    cell_w, row_h = 96.0, 44.0 + 22.0
    wide = {"S2": 135.0}
    W_mm = 4 * cell_w + 10
    H_mm = len(rows) * row_h + 70
    cv = Canvas(W_mm, H_mm, font_jp)
    cv.text(5, 3, "案A 本番のブロック（上から見たところ）。白は文字・矢印・ID ドット（上の面に浮き出す）。色が付いた四角いくぼみ=チップのスロット", 18)
    y_top = 14.0
    for r, (head, ids) in enumerate(rows):
        y = y_top + r * row_h
        if head:
            cv.text(5, y, head, 20, (19, 32, 74))
        x = 5.0
        for cid in ids:
            card = by_id[cid]
            oy = H_mm - (y + 8 + 44)
            w = draw_piece(cv, card, number[cid], font, x, oy)
            cv.text(x, y + 8 + 44 + 2, f"{cid}  {card.get('label', '')}", 15)
            x += wide.get(cid, cell_w)
    # チップ
    y = y_top + len(rows) * row_h
    cv.text(5, y, "数字チップ（14 mm 角・3 mm 厚。白い数字は上に 0.8 mm 浮く）0〜9 と > < = % × +", 20, (19, 32, 74))
    for i, ch in enumerate(CHIPS):
        cx = 5 + i * 18.0
        oy = H_mm - (y + 10 + v3.CHIP)
        cv.geom(v3.chip_shape(), cx, oy, CHIP_COLOR)
        cv.geom(v3.glyph(ch, font, v3.CHIP / 2, v3.CHIP / 2), cx, oy, (255, 255, 255))
    cv.im.save(path)


def _t(i, kind, code, label, ins, out, **kw):
    d = dict(id=i, kind=kind, code=code, label=label, out=out, **kw)
    if ins:
        d["in"] = ins
    return d


EXPANSION = [
    # 算数パック
    _t("N1", "tool", ">> Abs", "絶対値", ["num"], "num"),
    _t("N2", "tool", ">> Sqrt", "平方根", ["num"], "num"),
    _t("N3", "tool", ">> Round", "四捨五入", ["num"], "num"),
    _t("N4", "tool", ">> Floor", "切り捨て", ["num"], "num"),
    _t("N5", "tool", ">> Ceil", "切り上げ", ["num"], "num"),
    _t("N6", "tool", ">> Sign", "正か負か", ["num"], "num"),
    _t("N7", "tool", "Calc (@", "たす・ひく・かける・わる", ["num"], "num", slots=2, example=["+", "5"]),
    _t("N8", "tool", "Pow (", "N 乗", ["num"], "num", slots=1, example=["3"]),
    _t("N9", "tool", "Mod (", "N で割った余り", ["num"], "num", slots=1, example=["7"]),
    _t("N10", "value", "Range (", "1 から N の数のリスト", None, "list", slots=2, example=["1", "9"]),
    # リストパック
    _t("L1", "tool", ">> SortDesc", "大きい順", ["list"], "list"),
    _t("L2", "tool", ">> Cumulative", "ここまでの合計", ["list"], "list"),
    _t("L3", "tool", "Drop (", "前から N 個すてる", ["list"], "list", slots=1, example=["2"]),
    _t("L4", "tool", ">> Last", "さいごの 1 つ", ["list"], "num"),
    _t("L5", "tool", ">> Average", "平均", ["list"], "num"),
    _t("L6", "tool", ">> Max", "最大", ["list"], "num"),
    _t("L7", "tool", ">> Min", "最小", ["list"], "num"),
    _t("L8", "tool", ">> Product", "ぜんぶ掛ける", ["list"], "num"),
    _t("L9", "tool", ">> Median", "まん中の値", ["list"], "num"),
    _t("L10", "tool", ">> Mode", "いちばん多い値", ["list"], "num"),
    # もじパック
    _t("T1", "tool", ">> Uppercase", "大文字にする", ["text"], "text"),
    _t("T2", "tool", ">> Lowercase", "小文字にする", ["text"], "text"),
    _t("T3", "tool", ">> Capitalize", "先頭だけ大文字", ["text"], "text"),
    _t("T4", "tool", ">> Trim", "前後の空白を消す", ["text"], "text"),
    _t("T5", "tool", ">> Words", "単語に分ける", ["text"], "tlist"),
    _t("T6", "tool", ">> Lines", "行に分ける", ["text"], "tlist"),
    _t("T7", "tool", "Split (", "区切りで分ける", ["text"], "tlist", slots=1, example=["a"]),
    _t("T8", "tool", "Replace (", "文字を入れかえる", ["text"], "text", slots=2, example=["a", "b"]),
    _t("T9", "tool", "Count (", "何回出るか", ["text"], "num", slots=1, example=["a"]),
]
LETTERS = list("abcdefghijklmnopqrstuvwxyz") + [",", " ", "-", "."]


def expansion(font: Path, font_jp: Path, path: Path):
    """追加ブロックの候補（案）を上から見た絵にする。ID は 26 番から"""
    by_id = {c["id"]: c for c in EXPANSION}
    number = {c["id"]: 26 + i for i, c in enumerate(EXPANSION)}
    groups = [
        ("算数パック（数 → 数）", ["N1", "N2", "N3", "N4"]),
        ("", ["N5", "N6", "N7", "N8"]),
        ("", ["N9", "N10"]),
        ("リストパック（リスト → 数 / リスト）", ["L1", "L2", "L3", "L4"]),
        ("", ["L5", "L6", "L7", "L8"]),
        ("", ["L9", "L10"]),
        ("もじパック（文字・文字のリスト）", ["T1", "T2", "T3", "T4"]),
        ("", ["T5", "T6", "T7", "T8"]),
        ("", ["T9"]),
    ]
    cell_w, row_h = 96.0, 44.0 + 22.0
    W_mm = 4 * cell_w + 10
    H_mm = len(groups) * row_h + 60
    cv = Canvas(W_mm, H_mm, font_jp)
    cv.text(5, 3, "追加ブロックの案（上から見たところ）。今の 4 つの型（数・文字・数のリスト・文字のリスト）のつなぎ目のままで、今のブロックとつながる", 17)
    y_top = 14.0
    for r, (head, ids) in enumerate(groups):
        y = y_top + r * row_h
        if head:
            cv.text(5, y, head, 20, (19, 32, 74))
        x = 5.0
        for cid in ids:
            card = by_id[cid]
            draw_piece(cv, card, number[cid], font, x, H_mm - (y + 8 + 44))
            cv.text(x, y + 8 + 44 + 2, f"{cid}  {card.get('label', '')}", 15)
            x += cell_w
    y = y_top + len(groups) * row_h
    cv.text(5, y, "もじパックの文字チップ（a〜z と , 空白 - .）。数字チップは 0〜9 と > < = % × + （算数パックとリストパックにも入れる）", 17, (19, 32, 74))
    for i, ch in enumerate(LETTERS):
        r, c = divmod(i, 15)
        cx = 5 + c * 18.0
        oy = H_mm - (y + 10 + r * 18.0 + v3.CHIP)
        cv.geom(v3.chip_shape(), cx, oy, CHIP_COLOR)
        cv.geom(v3.glyph(ch if ch != " " else "_", font, v3.CHIP / 2, v3.CHIP / 2), cx, oy, (255, 255, 255))
    cv.im.save(path)


def example_line(font: Path, font_jp: Path, path: Path):
    """[5, 3, 8, 1, 6] >> Filter (@ > 2) >> Sort >> Take (2) >> Sum >> Display. をつなげたところ（こたえ 8）"""
    by_id, number = pieces()
    by_id = dict(by_id)
    by_id["S3"] = dict(by_id["S3"], example=[">", "2"])
    chain = ["S2", "S3", "KT11", "S4", "KT7", "D"]
    total = sum(by_id[c].get("W", b.W) for c in chain) + 25
    cv = Canvas(total + 10, 78, font_jp)
    cv.text(5, 3, "つなげた例: [5, 3, 8, 1, 6] >> Filter (@ > 2) >> Sort >> Take (2) >> Sum >> Display.  こたえ 8", 17)
    cv.text(5, 11, "1 が消える → 小さい順 3 5 6 8 → 前から 2 つ 3 5 → 足して 8。出っぱりが次のくぼみに入る", 15)
    x = 5.0
    for cid in chain:
        draw_piece(cv, by_id[cid], number[cid], font, x, 78 - (22 + 44))
        x += by_id[cid].get("W", b.W)
    cv.im.save(path)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    font = args.fonts / "DotGothic16-Regular.ttf"
    font_jp = args.fonts / "DotGothic16-JP.ttf"
    with v3.variant("C"):
        catalog(font, font_jp, args.out / "all-pieces-top-view.png")
        example_line(font, font_jp, args.out / "example-line-top-view.png")
        expansion(font, font_jp, args.out / "expansion-blocks-top-view.png")


if __name__ == "__main__":
    main()
