#!/usr/bin/env python3
"""v3 マスターセット（54 ピース＋チップ 88 個）の STL を作る。

    python tools/build_puzzle_3d_v3_master.py --fonts path/to/fonts --out out_dir [--kit master|basic]

- ピースの形は build_puzzle_3d_v3.py（案 C のつなぎ目・Bool ◇・リスト 1 種・Display. の押さえ）に、
  render_v3_catalog.py のカード（settable ピースは設定のスロットつき）をそのまま使う。
- 上の面: 白い文字・ID のビーズ。6.0 mm まで本体の色で刷ったあと、白に替える（0.8 mm）。
- プレートは 1 色（緑 / 青 / ピンク）。チップは別のプレートで、3.0 mm で白に替える。
- 古い v2・v3-test の STL と混ざらないよう、ファイル名の先頭に VERSION を付ける。
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from shapely import affinity
from shapely.geometry import box
from shapely.ops import unary_union

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d as b  # noqa: E402
import build_puzzle_3d_v3 as v3  # noqa: E402
import render_v3_catalog as r  # noqa: E402

VERSION = "v3m-20261214b"  # ファイル名の先頭。形を変えたら上げる
BED = 180.0  # プレートに入る範囲（mm 角）。刷るプリンターの実際の範囲で確かめること
GAP = 6.0  # ピースのあいだの最小のすきま（出っぱりもふくめて）
CHIP_GAP = 4.0
DENSITY = 1.24e-3  # PLA g/mm3
COLOR = {"value": "緑", "tool": "青", "end": "ピンク"}


def piece_geometry(card, number, font: Path):
    """(輪郭, 層のリスト[(形, z0, z1, 役目)], 幅)。座標はピースの左下が原点（y は上向き）"""
    W0 = b.W
    try:
        items = None
        if card.get("tokens"):
            b.W, items = r.piece_layout(card, font)
        else:
            b.W = r.plain_width(card, font)
        W = b.W
        body = b.outline(card)
        sd = b.socket_depth(card)
        white, pockets = [], []
        if items is not None:
            cap = r.cap_height(font)
            for kind, x, w, payload in items:
                if kind == "slot":
                    pockets.append(affinity.translate(v3.chip_shape().buffer(r.SLOT_CL, 64), x, r.ROW_Y - v3.CHIP / 2))
                else:
                    white.append(affinity.translate(payload, x, r.ROW_Y - cap / 2))
        else:
            txt = card["code"].replace(">> ", "").replace(" ", "")
            shape, w = r.run_text(txt, font)
            cap = r.cap_height(font)
            white.append(affinity.translate(shape, (sd + 3.0 + W - 3.0) / 2 - w / 2, r.ROW_Y - cap / 2))
        mk = r.marker_geom("beads", number, sd + 3.0, W - 3.0)
        if mk is not None:
            white.append(mk)
        white = unary_union(white).intersection(body)
        layers = [(body.buffer(-b.FOOT, 64), 0.0, b.GUIDE_DEPTH, "body")]
        if pockets:
            pk = unary_union(pockets)
            floor = b.H - v3.CHIP_H
            layers += [(body, b.GUIDE_DEPTH, floor, "body"), (body.difference(pk), floor, b.H, "body")]
        else:
            layers.append((body, b.GUIDE_DEPTH, b.H, "body"))
        if not white.is_empty:
            layers.append((white, b.H, b.H + b.TEXT_H, "text"))
        return body, layers, W
    finally:
        b.W = W0


def pack(items, bed=BED, gap=GAP, pitch=44.0):
    """items = [(id, 形)]。行ごとに、長いものから順に「入る最初の行」へ（first-fit decreasing）。
    行の高さは pitch（ピースの縦 D = 44 mm）。bed に入る行数ごとにプレートへ。戻り値: [[(id, dx, dy)]]"""
    rows = []  # [{"x": 使った長さ, "items": [(id, shape)]}]
    for cid, shape in sorted(items, key=lambda t: -(t[1].bounds[2] - t[1].bounds[0])):
        w = shape.bounds[2] - shape.bounds[0]
        for rw in rows:
            if rw["x"] + w <= bed:
                break
        else:
            rw = {"x": 0.0, "items": []}
            rows.append(rw)
        rw["items"].append((cid, shape, rw["x"]))
        rw["x"] += w + gap
    per_plate = int((bed + gap) // (pitch + gap))
    plates = []
    for k in range(0, len(rows), per_plate):
        cur = []
        for ri, rw in enumerate(rows[k:k + per_plate]):
            y = -ri * (pitch + gap)
            for cid, shape, x in rw["items"]:
                minx, miny, maxx, maxy = shape.bounds
                cur.append((cid, x - minx, y - maxy))
        plates.append(cur)
    return plates


def mass_g(body, white_area=0.0, infill=0.15, walls=3, line=0.4, top_bottom=0.8, h=b.H):
    """重さの見積もり（g）。外側の壁・上下の面は密、中はインフィル"""
    A, P = body.area, body.length
    shell = P * walls * line * h + 2 * top_bottom * A
    inner = max(0.0, A - P * walls * line) * max(0.0, h - 2 * top_bottom) * infill
    return (shell + inner + white_area * b.TEXT_H) * DENSITY


def hours(grams, rate=4.5, overhead_min=10.0):
    """刷り時間の見積もり（時間）。実効の押し出し 4.5 mm3/秒（0.4 mm ノズル・0.2 mm 層・速さ 50 mm/秒ほど）＋ 1 プレート 10 分（加熱・色替え）。±50 % くらいの目安"""
    return round(grams / DENSITY / rate / 3600 + overhead_min / 60, 1)


def preview(kit, previews, by_id, number, fonts: Path, path: Path):
    """プレートの配置図（上から。色・文字・ビーズは本番のまま）"""
    from PIL import Image
    font = fonts / "DotGothic16-Regular.ttf"
    jp = fonts / "DotGothic16-ALL.ttf"
    r.SC = 4.0
    tiles = []
    for name, placed in previews:
        cv = r.Canvas(BED + 14, BED + 20, jp)
        ys = [dy for _, _, dy in placed]
        top = max(ys) + 44.0
        for cid, dx, dy in placed:
            card = by_id[cid]
            # 輪郭の左下を原点とした描画（r.draw_piece は左下原点）に合わせ、dx は輪郭の minx ぶんずれている
            r.draw_piece(cv, card, number[cid], font, dx + 8.0 + 0.0, cv.h_mm - 10.0 - (top - dy - 44.0) - 44.0)
        cv.text(5, 2, name, 14, (19, 32, 74))
        tiles.append(cv.im)
    cols = 3
    w, h = tiles[0].size
    rows = (len(tiles) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * w, rows * h), (255, 246, 226))
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % cols) * w, (i // cols) * h))
    sheet.save(path)


def build(kit: str, fonts: Path, out: Path):
    font = fonts / "DotGothic16-Regular.ttf"
    by_id, number = r.pieces()
    spec = r.SETS[kit]
    ids = [cid for _, g in spec["groups"] for cid in g]
    assert len(ids) == len(set(ids)), "ピースがだぶっている"
    out.mkdir(parents=True, exist_ok=True)
    geo = {cid: piece_geometry(by_id[cid], number[cid], font) for cid in ids}
    info = {"version": VERSION, "kit": kit, "plates": [], "pieces": {}}
    total_g = 0.0
    by_color = {}
    for cid in ids:
        by_color.setdefault(by_id[cid]["kind"], []).append(cid)
    plate_no = 0
    previews = []
    for kind in ("value", "tool", "end"):
        group = by_color.get(kind, [])
        if not group:
            continue
        for k, placed in enumerate(pack([(c, geo[c][0]) for c in group])):
            plate_no += 1
            name = f"{VERSION}-{kit}-{plate_no}-{ {'value': 'green', 'tool': 'blue', 'end': 'pink'}[kind] }"
            tris, shapes, g_sum = [], [], 0.0
            for cid, dx, dy in placed:
                body, layers, W = geo[cid]
                shapes.append(affinity.translate(body, dx, dy))
                white = [g for g, z0, z1, role in layers if role == "text"]
                wa = white[0].area if white else 0.0
                g = mass_g(body, wa)
                info["pieces"][cid] = {"plate": name, "width_mm": round(W, 1), "grams": round(g, 1)}
                g_sum += g
                for geom, z0, z1, role in layers:
                    tris += b.extrude(affinity.translate(geom, dx, dy), z0, z1)
            gap = min([p.distance(q) for i, p in enumerate(shapes) for q in shapes[i + 1:]] or [GAP])
            assert gap >= GAP - 1e-6, f"{name}: ピースが {gap:.2f} mm しか離れていない"
            xs = [v[0] for t in tris for v in t]
            ys = [v[1] for t in tris for v in t]
            cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
            tris = [[(x - cx, y - cy, z) for x, y, z in t] for t in tris]
            size = (max(xs) - min(xs), max(ys) - min(ys))
            assert max(size) <= BED + 1e-6, f"{name} が {BED:.0f} mm に入らない: {size}"
            b.write_stl(out / f"{name}.stl", tris, name)
            total_g += g_sum
            info["plates"].append({"file": f"{name}.stl", "color": COLOR[kind], "color_change": "6.0 mm（0.2 mm 層で 31 層め）で白",
                                   "pieces": [c for c, _, _ in placed], "size_mm": [round(v, 1) for v in size], "grams": round(g_sum, 1),
                                   "hours": hours(g_sum)})
            previews.append((name, placed))
    # チップ
    chips = []
    for ch, n in spec["chips"].items():
        chips += [ch] * n
    per_row = int((BED + CHIP_GAP) // (v3.CHIP + CHIP_GAP))
    rows = (len(chips) + per_row - 1) // per_row
    assert rows * (v3.CHIP + CHIP_GAP) - CHIP_GAP <= BED, "チップが 1 プレートに入らない"
    tris = []
    for i, ch in enumerate(chips):
        rr, cc = divmod(i, per_row)
        for geom, z0, z1 in v3.chip_layers(ch, font):
            tris += b.extrude(affinity.translate(geom, cc * (v3.CHIP + CHIP_GAP), -rr * (v3.CHIP + CHIP_GAP)), z0, z1)
    xs = [v[0] for t in tris for v in t]
    ys = [v[1] for t in tris for v in t]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    tris = [[(x - cx, y - cy, z) for x, y, z in t] for t in tris]
    name = f"{VERSION}-{kit}-chips-pink"
    b.write_stl(out / f"{name}.stl", tris, name)
    chip_g = mass_g(v3.chip_shape(), 18.0, infill=1.0, h=v3.CHIP_H) * len(chips)
    total_g += chip_g
    info["plates"].append({"file": f"{name}.stl", "color": "ピンク", "color_change": "3.0 mm（15 層め）で白（数字・記号）",
                           "pieces": [], "chips": len(chips), "size_mm": [round(max(xs) - min(xs), 1), round(max(ys) - min(ys), 1)], "grams": round(chip_g, 1), "hours": hours(chip_g)})
    info["total_grams"] = round(total_g, 1)
    info["total_hours"] = round(sum(p["hours"] for p in info["plates"]), 1)
    preview(kit, previews, by_id, number, fonts, out / f"{VERSION}-{kit}-plates-preview.png")
    (out / f"{VERSION}-{kit}-plates.json").write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return info


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--kit", choices=list(r.SETS), default="master")
    args = ap.parse_args()
    with v3.variant("C"):
        v3.enable_bool()
        v3.merge_types()
        v3.enable_grip(r.GRIP_MM)
        info = build(args.kit, args.fonts, args.out)
    for p in info["plates"]:
        print(p["file"], p["color"], p["size_mm"], f"{p['grams']} g", f"{p['hours']} h", len(p.get("pieces", [])) or p.get("chips"))
    print("total", info["total_grams"], "g", info["total_hours"], "h")


if __name__ == "__main__":
    main()
