"""/read の「写真で読む」（read/vision.js）を確かめるための、ピースを上から撮ったような絵を作る。

ピースの形と文字は STL と同じ計算（tools/build_puzzle_3d.py）。そこに、ななめ・台形（少し斜めから撮った）・
明るさのむら・色かぶり・ぼけ・ノイズ・JPEG・いろいろな机の色をのせる。
"""

from __future__ import annotations

import io
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import build_puzzle_3d as kit3d  # noqa: E402
from build_read_vision import _polys  # noqa: E402

BODY = {"value": (70, 168, 96), "tool": (52, 98, 206), "end": (232, 74, 132)}
TEXT = (238, 238, 232)
BACKGROUNDS = {
    "wood": (178, 136, 92),
    "white": (226, 226, 222),
    "gray": (128, 130, 134),
    "dark": (40, 42, 48),
    "beige": (222, 205, 170),
    "navy": (62, 66, 120),  # 紫っぽい照明の下の青い机（実物の写真に近い）
}


def _draw(draw, geom, color, x0, y0, s):
    for poly in _polys(geom):
        draw.polygon([(x0 + x * s, y0 - y * s) for x, y in poly.exterior.coords], fill=color)
        for hole in poly.interiors:
            draw.polygon([(x0 + x * s, y0 - y * s) for x, y in hole.coords], fill=None)


def _template_text(vision, card_id, variant):
    """vision.json の文字の絵（2 px/mm、64 × 44 mm）を 0〜255 の PIL.Image で"""
    import base64

    w, h = vision["size"]
    t = next(t for t in vision["templates"] if t["id"] == card_id and t["variant"] == variant)
    raw = np.frombuffer(base64.b64decode(t["text"]), dtype=np.uint8)
    a = np.empty(raw.size * 2, dtype=np.uint8)
    a[0::2], a[1::2] = raw >> 4, raw & 15
    return Image.fromarray((a[: w * h].reshape(h, w) * 17).astype(np.uint8))


def scene(cards, ids, font, *, s=5.0, joined=True, gap=30.0, rot=0.0, persp=0.0, light=0.0, cast=(1, 1, 1),
          bg="wood", noise=4.0, blur=0.8, jpeg=80, size=(1600, 1200), seed=0, legacy=False, wall=1.0,
          colors=None, text_tint=0.0, glare=0, shadow=0.0, clutter=0, lowres=1.0):
    """ids を左から右へならべた絵（RGB の PIL.Image）。s は 1 mm のドット数（写真の上で）。
    実物に近づけるための追加: colors（本体の色を変える）、text_tint（白い文字に本体の色がまざる割合）、
    glare（つやの照り返しの数）、shadow（影の濃さ）、clutter（まわりの色のついた物の数）、lowres（いったん縮めてから戻す）。
    font が None のときは、文字を puzzle/kit3d/vision.json のテンプレートから描く（フォントがなくても試せる）"""
    vision = None
    if font is None:
        import json

        vision = json.loads((ROOT / "puzzle" / "kit3d" / "vision.json").read_text(encoding="utf-8"))
    rnd = random.Random(seed)
    by_id = {c["id"]: c for c in cards}
    xs, x = [], 0.0
    for i in ids:
        xs.append(x)
        x += kit3d.W if joined else kit3d.W + gap
    total = x if joined else x - gap
    # 大きめのキャンバスに描いてから回す・ゆがめる
    W, H = size
    import math
    c, si = abs(math.cos(math.radians(rot))), abs(math.sin(math.radians(rot)))
    # 回したあとも絵におさまる大きさまで小さくする
    fit = min(W / ((total + 25) * c + 50 * si), H / ((total + 25) * si + 50 * c))
    s = min(s, 0.9 * fit)
    side = int(max(W, H) * 1.5)  # 回しても切れないよう、大きい正方形に描いてから回し、まんなかを切りだす
    big = Image.new("RGB", (side, side), BACKGROUNDS[bg])
    d = ImageDraw.Draw(big)
    if bg == "wood":
        for yy in range(0, side, 7):
            c = tuple(int(v * (0.9 + 0.12 * rnd.random())) for v in BACKGROUNDS[bg])
            d.rectangle([0, yy, side, yy + 3], fill=c)
    body_colors = dict(BODY, **(colors or {}))
    for _ in range(clutter):
        # ペン・ノート・手など（列にはふれない）
        cx, cy = rnd.uniform(0.1, 0.9) * side, rnd.choice([rnd.uniform(0.1, 0.38), rnd.uniform(0.62, 0.9)]) * side
        cw, chh = rnd.uniform(20, 150) * s, rnd.uniform(8, 60) * s
        col = rnd.choice([(40, 80, 200), (60, 170, 90), (230, 80, 140), (220, 170, 140), (240, 240, 240), (30, 30, 30)])
        d.rectangle([cx - cw / 2, cy - chh / 2, cx + cw / 2, cy + chh / 2], fill=col)
    ox = side / 2 - total * s / 2
    oy = side / 2 + kit3d.D * s / 2
    for i, x in zip(ids, xs):
        card = by_id[i]
        old = legacy and card["kind"] in ("value", "end")
        if font is None:
            body = kit3d.legacy_shape(card) if old else kit3d.outline(card)
            parts = []
        elif old:
            parts = kit3d.legacy_parts(card, font)
            body = [g for g, z0, _, role in parts if role == "body" and z0 > 0][0]
        else:
            parts = kit3d.parts(card, font)
            body = [g for g, z0, _, role in parts if role == "body" and z0 > 0][0]
        color = body_colors[card["kind"]]
        text_col = tuple(int(t * (1 - text_tint) + c * text_tint) for t, c in zip(TEXT, color))
        if shadow:
            _draw(d, body, tuple(int(v * (1 - shadow)) for v in BACKGROUNDS[bg]), ox + x * s + 3 * s, oy + 3 * s, s)
        # 側面（厚み 6 mm がすこし見える）
        dark = tuple(int(c * 0.6) for c in color)
        _draw(d, body, dark, ox + x * s + wall * s, oy + wall * s * 0.6, s)
        _draw(d, body, color, ox + x * s, oy, s)
        for g, _, _, role in parts:
            if role == "text":
                _draw(d, g, tuple(int(c * 0.55) for c in text_col), ox + x * s + 0.35 * s, oy + 0.25 * s, s)
                _draw(d, g, text_col, ox + x * s, oy, s)
        if vision is not None:
            mask = _template_text(vision, i, "legacy" if old else "v2")
            mask = mask.resize((round(kit3d.W * s), round(kit3d.D * s)), Image.BILINEAR)
            left, top = round(ox + x * s), round(oy - kit3d.D * s)
            big.paste(tuple(int(c * 0.55) for c in text_col), (left + round(0.35 * s), top + round(0.25 * s)), mask)
            big.paste(text_col, (left, top), mask)
    img = big.rotate(rot, resample=Image.BICUBIC, expand=False, fillcolor=BACKGROUNDS[bg])
    img = img.crop(((side - W) // 2, (side - H) // 2, (side - W) // 2 + W, (side - H) // 2 + H))
    if persp:
        # 上を少しせまくする（斜め上から撮った台形）
        w, h = img.size
        dx = persp * w
        src = [(0, 0), (w, 0), (w, h), (0, h)]
        dst = [(dx, 0), (w - dx, 0), (w, h), (0, h)]
        img = img.transform(img.size, Image.PERSPECTIVE, _coeffs(dst, src), Image.BICUBIC, fillcolor=BACKGROUNDS[bg])
    a = np.asarray(img, dtype=np.float32)
    if light:
        # 明るさのむら（片側が暗い）
        gx = np.linspace(1 - light, 1 + light * 0.3, a.shape[1])[None, :, None]
        gy = np.linspace(1 + light * 0.2, 1 - light * 0.4, a.shape[0])[:, None, None]
        a = a * gx * gy
    a = a * np.array(cast, dtype=np.float32)[None, None, :]
    if glare:
        # つやの照り返し: 白っぽいぼやけたしみ
        yy, xx = np.mgrid[0:a.shape[0], 0:a.shape[1]]
        for _ in range(glare):
            gx0, gy0 = rnd.uniform(0.3, 0.7) * a.shape[1], rnd.uniform(0.3, 0.7) * a.shape[0]
            rx, ry = rnd.uniform(15, 60) * s, rnd.uniform(4, 20) * s
            g = np.exp(-(((xx - gx0) / rx) ** 2 + ((yy - gy0) / ry) ** 2))[..., None]
            a = a * (1 - 0.6 * g) + 250 * 0.6 * g
    a = a + np.random.default_rng(seed).normal(0, noise, a.shape)
    img = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if blur:
        img = img.filter(ImageFilter.GaussianBlur(blur))
    if lowres < 1:
        small = img.resize((round(W * lowres), round(H * lowres)), Image.BILINEAR)
        img = small.resize((W, H), Image.BILINEAR)
    if jpeg:
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=jpeg)
        img = Image.open(io.BytesIO(buf.getvalue())).convert("RGB")
    return img


def _coeffs(pa, pb):
    m = []
    for (x, y), (u, v) in zip(pa, pb):
        m.append([x, y, 1, 0, 0, 0, -u * x, -u * y])
        m.append([0, 0, 0, x, y, 1, -v * x, -v * y])
    A = np.array(m, dtype=np.float64)
    B = np.array(pb, dtype=np.float64).reshape(8)
    return np.linalg.solve(A, B).tolist()
