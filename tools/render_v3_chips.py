"""チップ（数字・記号・文字）を 1 枚の PNG にまとめる。上面図は実寸（4 px/mm）。
python3 tools/render_v3_chips.py --fonts /tmp/fonts --out DIR"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_v3_catalog as r  # noqa: E402
import build_puzzle_3d_v3 as v3  # noqa: E402

NAVY = (19, 32, 74)
W_MM = 300.0
# 仮定（図にも書く）
G_PER_CHIP = 75.6 / 88  # チップ板 88 個の見積もり重さ
YEN_PER_G, WASTE, MIN_PER_CHIP = 2.5, 1.3, 3.9 * 60 / 88


def chip(cv, x, top, ch, font, col=None):
    oy = cv.h_mm - (top + v3.CHIP)
    cv.geom(v3.chip_shape(), x, oy, col or r.CHIP_COLOR)
    cv.geom(v3.glyph(ch, font, v3.CHIP / 2, v3.CHIP / 2), x, oy, (255, 255, 255))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    font, font_jp = a.fonts / "DotGothic16-Regular.ttf", a.fonts / "DotGothic16-ALL.ttf"
    r.SC = 4.0
    with v3.variant("C"):
        v3.enable_bool()
        v3.merge_types()
        v3.enable_grip(r.GRIP_MM)
        by_id, number = r.pieces()
        H = 520.0
        cv = r.Canvas(W_MM, H, font_jp)
        T = lambda x, y, s, size=16, fill=NAVY: cv.text(x, y, s, size, fill)

        # ---- 見出し
        T(8, 5, "チップ（数字・記号・文字）のまとめ", 30)
        T(8, 17, "ピースの上のくぼみに差しこむ、さわれる「設定」。上面図は実寸（チップ 14 mm 四方）", 14)

        # ---- 1 種類と個数
        y = 30.0
        T(8, y, "1  どんなチップが何個入るか（下の数字: ベーシック / マスター）", 18)
        basic, master = r.SETS["basic"]["chips"], r.SETS["master"]["chips"]
        allc = list("0123456789") + list("><=%×+") + list("abcdefghijklmnopqrstuvwxyz") + [",", "_", "-", "."]
        per, pitch = 15, 19.0
        for i, ch in enumerate(allc):
            rr, c = divmod(i, per)
            x, top = 8 + c * pitch, y + 10 + rr * 24.0
            chip(cv, x, top, ch, font)
            T(x + 1, top + 14.5, f"{basic.get(ch, 0)}/{master.get(ch, 0)}", 13)
        tb, tm = sum(basic.values()), sum(master.values())
        yy = y + 10 + 4 * 24.0 - 2
        T(8, yy, f"合計  ベーシック {tb} 個（数字 20・記号 4）    マスター {tm} 個（数字 40・記号 18・文字 30）", 16)
        T(8, yy + 8, "色はピンク、字は白。文字チップ（a〜z , _ - .）は「もじ」ピースの Split / Replace / StartsWith 用で、マスターだけ", 13)

        # ---- 2 形と大きさ
        y = yy + 22
        T(8, y, "2  形と大きさ（実寸）", 18)
        chip(cv, 8, y + 10, "5", font)
        # 寸法線
        cv.d.line([8 * r.SC, (y + 26) * r.SC, 22 * r.SC, (y + 26) * r.SC], fill=NAVY, width=2)
        T(9, y + 27, "14 mm", 13)
        T(30, y + 10, "・一辺 14 mm、角の丸み 2 mm", 14)
        T(30, y + 17, "・厚さ 3 mm、その上に白い字が 0.8 mm 浮く", 14)
        T(30, y + 24, "・くぼみは一辺 14.5 mm、深さ 3 mm（すきま 0.25 mm）", 14)
        T(30, y + 31, "・ピンクで刷り、3.0 mm の層で白に替えて字を刷る", 14)
        # 断面
        sx, sy = 175, y + 12
        cv.d.rectangle([sx * r.SC, (sy + 10) * r.SC, (sx + 14) * r.SC, (sy + 13) * r.SC], fill=r.CHIP_COLOR)
        cv.d.rectangle([(sx + 4) * r.SC, (sy + 9.2) * r.SC, (sx + 10) * r.SC, (sy + 10) * r.SC], fill=(255, 255, 255))
        cv.d.rectangle([(sx - 2) * r.SC, (sy + 13) * r.SC, (sx + 16) * r.SC, (sy + 15) * r.SC], fill=r.COLORS["tool"])
        T(sx + 20, sy + 7, "断面（よこから）", 13)
        T(sx + 20, sy + 12, "白い字 0.8 / 本体 3.0 / ピース", 13)

        # ---- 3 どこに差すか
        y += 46
        T(8, y, "3  どのピースのどこに差すか（$ がチップの穴、青い枠）", 18)
        slots = [(c["label"], c["tokens"].count("$")) for c in r.SETTING + r.EXPANSION + r.BOOLPACK if "tokens" in c and c["id"] != "T9"]
        ex = [("S3", ">", "4"), ("S5", "×", "2"), ("S4", "2", None), ("S2", None, None)]
        x0 = 8.0
        cards = {"S3": ["Filter(@", ">", "4", ")"]}
        by = dict(by_id)
        by["S3"] = dict(by["S3"], example=[">", "4"])
        top = y + 12
        for k, row in enumerate([["S2", "S3"], ["S5", "S4"]]):
            x = 8.0
            for cid in row:
                r.draw_piece(cv, by[cid], number[cid], font, x, cv.h_mm - (top + k * 50 + 44), None)
                x += r.width_of(by[cid], font) - 4
        top += 50
        T(8, top + 48, "差した例: [5,3,8,1,6] → Filter(@ > 4) で 5 8 6 → Map(@ × 2) で 10 16 12 → Take(2) で 10 16", 14)
        # 設定ピースの穴の数
        T(8, top + 58, "チップの穴の数（マスターの設定ピース {} 種）".format(len(slots)), 15)
        txt = []
        for lab, n in slots:
            txt.append(f"{lab} {n}")
        line, ly = "", top + 66
        for t in txt:
            if len(line) + len(t) > 52:
                T(8, ly, line, 12)
                ly += 6
                line = ""
            line += t + " 個   "
        T(8, ly, line, 12)

        # ---- 4 重さとコスト
        y = ly + 14
        T(8, y, "4  1 個の重さとコスト（見積もり）", 18)
        raw = G_PER_CHIP * YEN_PER_G
        rows = [
            ("1 個の重さ", f"約 {G_PER_CHIP:.2f} g"),
            ("材料費 1 個", f"約 {raw:.1f} 円（失敗・捨て分 3 割で約 {raw * WASTE:.1f} 円）"),
            ("印刷 1 個", f"約 {MIN_PER_CHIP:.1f} 分（板ごと刷る平均）"),
            (f"ベーシック {tb} 個", f"約 {tb * G_PER_CHIP:.0f} g・約 {tb * raw * WASTE:.0f} 円・約 {tb * MIN_PER_CHIP / 60:.1f} 時間"),
            (f"マスター {tm} 個", f"約 {tm * G_PER_CHIP:.0f} g・約 {tm * raw * WASTE:.0f} 円・約 {tm * MIN_PER_CHIP / 60:.1f} 時間"),
        ]
        for k, (a_, b_) in enumerate(rows):
            T(10, y + 10 + k * 8, a_, 15)
            T(70, y + 10 + k * 8, b_, 15)
        T(8, y + 54, "仮定: PLA 1 kg 2,500 円、ピンク 1 色で刷る、チップ板 1 枚（176 x 158 mm）に 88 個。重さと時間は見積もりで ±50 %。", 12)
        T(8, y + 60, "電気代・機械の償却・刷り直し・色替えの手間は入っていない。実測は試し刷りのあとで更新する。", 12)
        H2 = y + 70
        cv.im = cv.im.crop((0, 0, cv.im.width, int(H2 * r.SC)))
        a.out.mkdir(parents=True, exist_ok=True)
        cv.im.save(a.out / "chips-summary.png")
        print(cv.im.size, H2)


if __name__ == "__main__":
    main()
