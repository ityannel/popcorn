"""/read の「写真で読む」用に、ピースの表の文字の形（テンプレート）を作る。

3D プリントのピース（puzzle/kit3d）の表には、白いドット絵の文字でコードが浮き出ている。
/read は写真から机とちがう色のところ（本体の色は決めうちしない）をピースとして見つけ、
白い文字をこのテンプレートとくらべて、どのピースかを決める（read/vision.js）。

テンプレートは STL と同じ計算（build_puzzle_3d.parts）で文字と「>>」を描いたもの。
本体 64 × 44 mm を 2 px/mm（128 × 88）で、上から見た向き（左が入口、右が出口）。
古い形に合わせて作った値と Display.（legacy/）は文字の位置が少しちがうので、別のテンプレートも入れる。

使い方:

    pip install shapely numpy pillow
    python tools/build_read_vision.py --fonts path/to/fonts   # puzzle/kit3d/vision.json を書き出す
"""

from __future__ import annotations

import argparse
import base64
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import MultiPolygon, Polygon

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_puzzle_3d as kit3d  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "puzzle" / "kit3d" / "vision.json"
PX = 2  # 1 mm あたりのドット
SS = 4  # なめらかに塗るための拡大


def _polys(geom):
    if geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for part in geom.geoms for g in _polys(part)]


def raster(geoms, x0=0.0, y0=0.0, w_mm=kit3d.W, h_mm=kit3d.D, px=PX):
    """形を上から見た絵（y は下向き）にして、0〜1 の濃さで返す"""
    s = px * SS
    w, h = round(w_mm * s), round(h_mm * s)
    img = Image.new("L", (w, h), 0)
    draw = ImageDraw.Draw(img)

    def pt(x, y):
        return ((x - x0) * s, (y0 + h_mm - y) * s)

    for geom in geoms:
        for poly in _polys(geom):
            draw.polygon([pt(*c) for c in poly.exterior.coords], fill=255)
            for hole in poly.interiors:
                draw.polygon([pt(*c) for c in hole.coords], fill=0)
    small = img.resize((round(w_mm * px), round(h_mm * px)), Image.BOX)
    return np.asarray(small, dtype=np.float32) / 255.0


def pack(a):
    """0〜1 の絵を 0〜15 の 4 bit にして base64（2 ドットで 1 バイト）"""
    q = np.clip(np.round(a * 15), 0, 15).astype(np.uint8).ravel()
    if q.size % 2:
        q = np.append(q, 0)
    return base64.b64encode((q[0::2] << 4 | q[1::2]).astype(np.uint8).tobytes()).decode("ascii")


def text_geoms(parts):
    return [g for g, _, _, role in parts if role == "text"]


def build(font: Path):
    kit = json.loads(kit3d.KIT.read_text(encoding="utf-8"))
    out = []
    for card in kit["cards"]:
        variants = [("v2", kit3d.parts(card, font))]
        if card["kind"] in ("value", "end"):
            variants.append(("legacy", kit3d.legacy_parts(card, font)))
        for name, parts in variants:
            out.append({
                "id": card["id"],
                "kind": card["kind"],
                "variant": name,
                # つなぎ目の型（受けとれる型・出てくる型）。つないだ列で、となりどうしが合うかを見るのに使う
                "in": (list(kit3d.LEGACY_END_KINDS) if name == "legacy" and card["kind"] == "end" else card.get("in", [])),
                "out": card.get("out"),
                "text": pack(raster(text_geoms(parts))),
            })
    return {
        "about": "read/vision.js が写真からピースを見分けるためのテンプレート。tools/build_read_vision.py が作る。",
        "pieceMm": [kit3d.W, kit3d.D],
        "pxPerMm": PX,
        "size": [round(kit3d.W * PX), round(kit3d.D * PX)],
        "templates": out,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fonts", type=Path, required=True, help="DotGothic16-Regular.ttf のあるフォルダ")
    ap.add_argument("--out", type=Path, default=OUT)
    args = ap.parse_args()
    data = build(args.fonts / "DotGothic16-Regular.ttf")
    args.out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(args.out, len(data["templates"]), "templates", args.out.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
