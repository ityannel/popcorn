"""/read の「写真で読む」（read/vision.js）を、ピースを上から撮ったような絵で確かめる。

絵は tests/read_vision_synth.py が作る（ピースの形は STL と同じ計算、文字は vision.json のテンプレート）。
ななめ・少しの台形・明るさのむら・色かぶり・ぼけ・JPEG・机の色を変えても、
- つないだ列は、どのピースがどの順かを正しく読む
- 読めないときは id を出さない（まちがったピースを出さない）
node（read/vision.js を動かす）と shapely（ピースの形）がないときはとばす。
"""

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
VISION = ROOT / "puzzle" / "kit3d" / "vision.json"

REAL_COLORS = dict(value=(40, 150, 120), tool=(225, 70, 95), end=(70, 160, 90))

CASES = [
    # (ならび, 写し方)
    (["KV1", "KT1", "KT3", "KT6", "KT7", "D"], {}),
    (["KV2", "KT3", "KT4", "KT8", "KT9", "D"], dict(rot=12, light=0.3, s=3.5)),
    (["KV3", "KT11", "KT12", "KT13", "KT7", "D"], dict(rot=-170, persp=0.06, bg="white", cast=(1.1, 1.0, 0.85))),
    (["KV3", "KT11", "KT12", "KT13", "KT7", "D"], dict(rot=84, light=0.25, size=(1080, 1920), bg="white", persp=0.03)),
    (["KT5"], dict(s=8, rot=40, bg="gray")),
    (["KT12"], dict(s=7, rot=-177, persp=0.04, bg="white", light=0.23)),
    (["KV4", "KT3", "KT4", "KT8", "D"], dict(s=3.0, bg="dark", light=0.4, blur=1.2, noise=8, jpeg=60)),
    (["KV1", "KT9", "KT1", "KT2", "D"], dict(joined=False, s=3.5, rot=5)),
    (["KV3", "KT10", "KT14", "D"], dict(legacy=True, rot=88, bg="beige")),
    (["KV2", "KT8", "KT9", "KT1", "KT2", "D"], dict(rot=22, light=0.27, cast=(0.91, 1.09, 0.97), bg="beige")),
    (["KV4", "KT3", "D"], dict(rot=35, persp=0.06, cast=(1.05, 1.07, 0.97), bg="gray", noise=8, jpeg=55)),
    (["KV4", "KT3", "KT4", "KT5", "KT2", "KT9", "D"], dict(s=2.0, rot=16, light=0.2, size=(1920, 1080))),
    # 実物の写真に近いもの: 道具はピンク・値とおわりは緑、青い机に紫っぽい照明、まわりに物、つやの照り返し、
    # 文字に本体の色が少しまざる、ななめから
    (["KV3", "KT11", "KT12", "KT13", "D"], dict(s=5.0, rot=-8, persp=0.08, bg="navy", cast=(1.08, 0.9, 1.1), light=0.3,
                                               colors=REAL_COLORS, text_tint=0.15, glare=1, shadow=0.3, clutter=3,
                                               size=(1200, 1600), wall=2.5)),
    (["KV2", "KT8", "KT9", "D"], dict(s=4.0, rot=170, persp=0.05, bg="navy", colors=REAL_COLORS, text_tint=0.25,
                                     clutter=1, jpeg=60, lowres=0.7, size=(1080, 1920))),
    (["KT1"], dict(s=5.2, rot=-7, bg="beige", colors=REAL_COLORS, text_tint=0.3, clutter=1, noise=9, jpeg=50,
                   size=(720, 1280), wall=1.1, shadow=0.5)),
]


def recognize(tmp_path, images):
    args = []
    for n, img in enumerate(images):
        p = tmp_path / f"{n}.rgba"
        p.write_bytes(img.convert("RGBA").tobytes())
        args += [str(p), str(img.width), str(img.height)]
    out = subprocess.run(["node", str(ROOT / "tests" / "read_vision_run.cjs"), str(VISION), *args],
                         capture_output=True, text=True, check=True, timeout=300).stdout
    return json.loads(out)


@pytest.fixture(scope="module")
def synth():
    pytest.importorskip("shapely")
    pytest.importorskip("PIL")
    if not shutil.which("node"):
        pytest.skip("node がない")
    import read_vision_synth

    return read_vision_synth


def test_reads_rows_and_single_pieces(synth, tmp_path):
    kit = json.loads((ROOT / "puzzle" / "kit3d" / "kit.json").read_text(encoding="utf-8"))
    images = [synth.scene(kit["cards"], ids, None, seed=n, **kw) for n, (ids, kw) in enumerate(CASES)]
    results = recognize(tmp_path, images)
    for (ids, kw), r in zip(CASES, results):
        assert r["ids"] == ids, (ids, kw, r["pieces"])


def test_empty_table_finds_nothing(synth, tmp_path):
    from PIL import Image

    images = [Image.new("RGB", (1280, 720), c) for c in synth.BACKGROUNDS.values()]
    for r in recognize(tmp_path, images):
        assert r["ids"] == []


@pytest.mark.skipif(not os.environ.get("POPCORN_FONTS"), reason="POPCORN_FONTS（DotGothic16 のあるフォルダ）がない")
def test_vision_json_is_up_to_date(tmp_path):
    """vision.json が kit.json と STL の文字から作りなおしたものと同じか（kit.json を変えたら作りなおす）"""
    pytest.importorskip("shapely")
    out = tmp_path / "vision.json"
    subprocess.run(["python", str(ROOT / "tools" / "build_read_vision.py"), "--fonts", os.environ["POPCORN_FONTS"], "--out", str(out)],
                   check=True, capture_output=True)
    assert out.read_text(encoding="utf-8") == VISION.read_text(encoding="utf-8")
