"""マスターセットを「実際に印刷するぶん」ぜんぶ 1 枚に。ピース 54 個（1 セット）＋チップ 88 個を 1 個ずつ。実寸 4 px/mm。
python3 tools/render_v3_master_print.py --fonts /tmp/fonts --out DIR"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import render_v3_catalog as r  # noqa: E402
import build_puzzle_3d_v3 as v3  # noqa: E402

NAVY = (19, 32, 74)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    font, jp = a.fonts / "DotGothic16-Regular.ttf", a.fonts / "DotGothic16-ALL.ttf"
    r.SC = 4.0
    with v3.variant("C"):
        v3.enable_bool()
        v3.merge_types()
        v3.enable_grip(r.GRIP_MM)
        by_id, number = r.pieces()
        spec = r.SETS["master"]
        groups = spec["groups"]
        chips = []
        for ch, n in spec["chips"].items():
            chips += [ch] * n
        max_w = 440.0
        per = 20
        crow = (len(chips) + per - 1) // per
        extra = 60 + crow * 18 + 20
        cv = r.catalog_canvas(by_id, groups, font, jp, max_w, extra=extra)
        cv.text(5, 3, "マスターセット 印刷するもの ぜんぶ（1 セット）", 24, NAVY)
        cv.text(5, 11, f"ピース {sum(len(g) for _, g in groups)} 個 + チップ {len(chips)} 個を 1 個ずつ。限定 2 セットなら、これを 2 回刷る。実寸（4 px/mm）", 15)
        y = r.draw_groups(cv, by_id, number, [(f"{h}  {len(g)} 個", g) for h, g in groups], font, max_w, None) + 4
        cv.text(5, y, f"チップ {len(chips)} 個（ピンク・14 mm 角）  数字 40 / 記号 * 18 / 文字 30", 20, NAVY)
        y += 10
        for i, ch in enumerate(chips):
            rr, c = divmod(i, per)
            cx = 5 + c * 18.0
            oy = cv.h_mm - (y + rr * 18.0 + v3.CHIP)
            cv.geom(v3.chip_shape(), cx, oy, r.CHIP_COLOR)
            cv.geom(v3.glyph(ch, font, v3.CHIP / 2, v3.CHIP / 2), cx, oy, (255, 255, 255))
        yend = y + crow * 18.0 + 4
        cv.im = cv.im.crop((0, 0, cv.im.width, int(min(cv.h_mm, yend) * r.SC)))
        a.out.mkdir(parents=True, exist_ok=True)
        cv.im.save(a.out / "master-all-printed.png")
        print(cv.im.size)


if __name__ == "__main__":
    main()
