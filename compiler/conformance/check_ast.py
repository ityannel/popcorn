"""popc の構文解析が Python 版と同じ構文木（とエラーメッセージ）を出すかを確かめる。

    cargo build --release --manifest-path compiler/Cargo.toml
    python compiler/conformance/check_ast.py [-v]
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

from popcorn_lang.cli import get_ast_json  # noqa: E402

POPC = ROOT / "compiler" / "target" / "release" / "popc"


def main() -> int:
    verbose = "-v" in sys.argv
    cases = sorted((HERE / "cases").glob("*.pop"))
    failed = []
    for path in cases:
        source = path.read_text(encoding="utf-8")
        expected = json.loads(get_ast_json(source))
        proc = subprocess.run([str(POPC), "ast", str(path)], capture_output=True, text=True)
        try:
            actual = json.loads(proc.stdout)
        except json.JSONDecodeError:
            actual = {"crash": proc.stderr[-500:]}
        if actual != expected:
            failed.append((path.name, expected, actual))
    print(f"AST: {len(cases) - len(failed)}/{len(cases)} match")
    for name, expected, actual in failed[: (50 if verbose else 10)]:
        print(f"  {name}")
        if verbose:
            print("    expected:", json.dumps(expected, ensure_ascii=False)[:400])
            print("    actual:  ", json.dumps(actual, ensure_ascii=False)[:400])
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
