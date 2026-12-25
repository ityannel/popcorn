#!/usr/bin/env python3
"""インタプリタとコンパイラ（popc）で同じプログラムを動かし，出力が同じか・何倍速いかを比べる。

    python3 compiler/bench/bench.py            # すべて
    python3 compiler/bench/bench.py sieve fib  # 名前で選ぶ
    python3 compiler/bench/bench.py --json     # 結果を JSON で出す（速度比較サイト用）
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
POPC = ROOT / "compiler" / "target" / "release" / "popc"


def run(cmd: list[str], **env: str) -> tuple[float, str]:
    start = time.perf_counter()
    p = subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT, env={**os.environ, **env})
    return time.perf_counter() - start, p.stdout + p.stderr


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    as_json = "--json" in sys.argv
    files = sorted(HERE.glob("*.pop"))
    if args:
        files = [f for f in files if f.stem in args]
    results = []
    bad = 0
    for f in files:
        ti, oi = run([sys.executable, str(ROOT / "popcorn.py"), str(f)], POPCORN_ENGINE="interpreter")
        tc, oc = run([str(POPC), "run", str(f)])
        same = oi == oc
        bad += not same
        results.append({"name": f.stem, "interpreter": ti, "compiler": tc, "same_output": same})
        if not as_json:
            mark = "同じ" if same else "ちがう"
            print(f"{f.stem:14} インタプリタ {ti:7.3f} 秒  コンパイラ {tc:7.3f} 秒  {ti / tc:7.1f} 倍  出力{mark}")
            if not same:
                print("--- インタプリタ\n" + oi[-600:] + "--- コンパイラ\n" + oc[-600:])
    if as_json:
        print(json.dumps(results, ensure_ascii=False, indent=2))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
