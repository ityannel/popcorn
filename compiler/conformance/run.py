"""適合テスト: cases/*.pop を popc で動かし，インタプリタの結果（.out）と比べる。

    python3 compiler/conformance/run.py [--popc PATH] [--show N] [名前の一部 ...]
"""
import argparse
import collections
import concurrent.futures
import pathlib
import re
import subprocess
import sys

HERE = pathlib.Path(__file__).resolve().parent
CASES = HERE / "cases"
DEFAULT_POPC = HERE.parent / "target" / "release" / "popc"


def run_case(popc, pop):
    try:
        p = subprocess.run([str(popc), "run", "--result", str(pop)], capture_output=True, timeout=20)
        out = p.stdout.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        out = "--- timeout\n"
    want = pop.with_suffix(".out").read_text(encoding="utf-8")
    return pop.stem, out, want


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--popc", default=str(DEFAULT_POPC))
    ap.add_argument("--show", type=int, default=0, help="show the first N failures")
    ap.add_argument("--list", action="store_true", help="list failing case names")
    ap.add_argument("filters", nargs="*")
    args = ap.parse_args()
    cases = sorted(CASES.glob("*.pop"))
    if args.filters:
        cases = [c for c in cases if any(f in c.stem for f in args.filters)]
    passed, failed = [], []
    reasons = collections.Counter()
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for name, out, want in ex.map(lambda c: run_case(args.popc, c), cases):
            if out == want:
                passed.append(name)
            else:
                failed.append((name, out, want))
                m = re.search(r"popc: (.*?) is not supported yet", out)
                if m:
                    reasons[m.group(1)] += 1
                elif "internal error" in out or out.startswith("popc:"):
                    reasons["internal error"] += 1
                else:
                    reasons["wrong output"] += 1
    total = len(cases)
    print(f"passed {len(passed)}/{total} ({100 * len(passed) / max(total, 1):.1f}%)")
    for r, n in reasons.most_common(25):
        print(f"  {n:4d}  {r}")
    if args.list:
        for name, _, _ in failed:
            print(name)
    for name, out, want in failed[: args.show]:
        print(f"\n=== {name}\n--- got:\n{out[:1500]}\n--- want:\n{want[:1500]}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
