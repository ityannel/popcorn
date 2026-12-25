"""コンパイラ（popc）でプログラムを動かす。

使う人が打つのは `popcorn` だけで、`popc` は中で動く部品。
使えないとき（popc がない・コンパイラがまだ扱えない・トレースが要る）は None を返し、
呼んだ側（cli.main）がインタプリタで動かす。

環境変数 `POPCORN_ENGINE=interpreter` で、いつもインタプリタで動かせる。
"""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
EXE_NAME = "popc.exe" if os.name == "nt" else "popc"
# popc が「まだ扱えない」ときの終了コード（compiler/popc/src/main.rs と同じ）。プログラムはまだ何も動いていない
EXIT_UNSUPPORTED = 75


def _checkout_binary() -> Path | None:
    """リポジトリの中で `cargo build --release` した popc。ソースより古ければ使わない。"""
    compiler = PACKAGE.parent / "compiler"
    binary = compiler / "target" / "release" / EXE_NAME
    if not binary.is_file():
        return None
    built = binary.stat().st_mtime
    for crate in ("popc", "poprt"):
        for source in (compiler / crate).glob("src/**/*.rs"):
            if source.stat().st_mtime > built:
                return None
    return binary


def find_popc() -> Path | None:
    bundled = PACKAGE / "_bin" / EXE_NAME
    return bundled if bundled.is_file() else _checkout_binary()


def run_compiled(path: str | Path, args: list[str]) -> int | None:
    """path をコンパイラで動かして終了コードを返す。インタプリタに任せるときは None。"""
    if os.environ.get("POPCORN_ENGINE", "").strip().lower() == "interpreter":
        return None
    # VS Code の「流れの表示」が使う途中の値は、インタプリタだけが書き出せる
    if os.environ.get("POPCORN_TRACE_FILE"):
        return None
    popc = find_popc()
    if popc is None:
        return None
    sys.stdout.flush()
    try:
        code = subprocess.run([str(popc), "run", "--fallback", str(path), *args]).returncode
    except KeyboardInterrupt:
        return 130
    except OSError:  # ちがう機種のファイルなどで、起動できない
        return None
    return None if code == EXIT_UNSUPPORTED else code
