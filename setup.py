"""wheel にコンパイラ（popc）を入れるためのビルド。ほかの設定は pyproject.toml にある。

cargo と wasm32-unknown-unknown があれば popc をビルドして popcorn_lang/_bin/ に入れる。
なければ、インタプリタだけの wheel になる（`popcorn` の使い方は同じで、遅いだけ）。

    POPCORN_BUILD_COMPILER=0  popc をビルドしない
    POPCORN_BUILD_COMPILER=1  ビルドできなければエラーにする
"""

import os
import shutil
import subprocess
from pathlib import Path

from setuptools import setup
from setuptools.command.bdist_wheel import bdist_wheel
from setuptools.command.build_py import build_py

ROOT = Path(__file__).resolve().parent
EXE_NAME = "popc.exe" if os.name == "nt" else "popc"
_popc = None  # 1 回のビルドで何度も聞かれるので、結果をとっておく


def build_popc():
    """popc をビルドしてパスを返す。ビルドしない・できないときは False。"""
    global _popc
    if _popc is None:
        _popc = _build_popc()
    return _popc


def _build_popc():
    mode = os.environ.get("POPCORN_BUILD_COMPILER", "")
    manifest = ROOT / "compiler" / "Cargo.toml"
    if mode == "0":
        return False
    try:
        subprocess.run(
            ["cargo", "build", "--release", "--locked", "-p", "popc",
             "--manifest-path", str(manifest), "--target-dir", str(ROOT / "compiler" / "target")],
            check=True,
        )
    except (OSError, subprocess.CalledProcessError) as exc:
        if mode == "1":
            raise
        print(f"popc was not built ({exc}); PopCorn will use the interpreter only")
        return False
    return ROOT / "compiler" / "target" / "release" / EXE_NAME


class BuildPy(build_py):
    def run(self):
        super().run()
        # `pip install -e` はリポジトリの popc をそのまま使うので、入れない
        if self.editable_mode:
            return
        popc = build_popc()
        if popc:
            target = Path(self.build_lib) / "popcorn_lang" / "_bin" / EXE_NAME
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(popc, target)


class BdistWheel(bdist_wheel):
    """popc は機種ごとにちがうが、Python のバージョンにはよらない。"""

    def finalize_options(self):
        super().finalize_options()
        editable = self.distribution.get_command_obj("editable_wheel", create=False)
        if not editable and build_popc():
            self.root_is_pure = False

    def get_tag(self):
        if self.root_is_pure:
            return super().get_tag()
        return "py3", "none", super().get_tag()[2]


setup(cmdclass={"build_py": BuildPy, "bdist_wheel": BdistWheel})
