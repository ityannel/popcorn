"""適合テスト集を作る。

仕様書・標準関数の例・ギャラリー・レッスン・examples・pytest が動かしたコード片を集め，
いまのインタプリタ（正解の処理系）で動かした結果を cases/ に保存する。

    python compiler/conformance/collect.py

cases/<名前>.pop がプログラム，cases/<名前>.out が期待する結果だ。.out の形：

    （Display などが出した文字。そのまま）
    --- result
    (型名) 最後の値
または
    --- error
    分類: メッセージ

乱数・時刻・通信・入力・ファイルを使うものは，結果が毎回変わるので入れない。
"""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import io
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
CASES = HERE / "cases"
sys.path.insert(0, str(ROOT))

from popcorn_lang.cli import format_error, parse_source  # noqa: E402
from popcorn_lang.evaluator import (  # noqa: E402
    Evaluator,
    EvaluatorError,
    PopCornError,
    format_popcorn_str,
    popcorn_type_name,
)
from popcorn_lang.lexer import LexerError  # noqa: E402
from popcorn_lang.parser import ParseError  # noqa: E402

# 結果が毎回変わる，または外とやりとりする処理
EFFECTS = re.compile(
    r"\b(Random|Shuffle|Sample|Now|Uuid|Fetch|PostFetch|HttpRequest|Ask|AskJson|Input|Sleep|"
    r"ReadFile|WriteFile|Env|Args|Use|Today|Clock)\b"
)
TIME_LIMIT = 10  # 秒


def spec_blocks():
    text = (ROOT / "popcorn_specification.md").read_text(encoding="utf-8")
    for i, m in enumerate(re.finditer(r"^```(\w*)\n(.*?)^```", text, re.M | re.S)):
        lang, body = m.group(1), m.group(2)
        if lang in ("", "popcorn"):
            yield f"spec-{i:03d}", body


def std_examples():
    import popcorn_lang.pop_stdlib as stdlib

    for doc in stdlib.DOCS:
        for j, (code, _answer) in enumerate(doc["ex"]):
            yield f"std-{doc['name']}-{j}", code + ("" if code.rstrip().endswith(".") else ".")


def gallery():
    from popcorn_lang.gallery import GALLERY

    for item in GALLERY:
        yield f"gallery-{item['id']}", item["code"]


def lessons():
    from popcorn_lang.lessons import LESSONS

    for item in LESSONS:
        yield f"lesson-{item['id']}", item["solution"]


def example_files():
    for path in sorted((ROOT / "examples").rglob("*.pop")):
        rel = path.relative_to(ROOT / "examples").with_suffix("")
        yield "example-" + "-".join(rel.parts), path.read_text(encoding="utf-8")


def pytest_snippets():
    """pytest を動かし，その間に字句解析されたコード（いちばん外側のものだけ）を集める。"""
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "snippets.jsonl"
        plugin = Path(tmp) / "record_snippets.py"
        plugin.write_text(
            "import json, os\n"
            "from popcorn_lang import lexer\n"
            "_orig = lexer.Lexer.__init__\n"
            "def _init(self, code, *a, line_offset=1, col_offset=1, **k):\n"
            "    if line_offset == 1 and col_offset == 1:\n"
            "        with open(os.environ['POPCORN_SNIPPETS'], 'a', encoding='utf-8') as f:\n"
            "            f.write(json.dumps(code, ensure_ascii=False) + '\\n')\n"
            "    _orig(self, code, *a, line_offset=line_offset, col_offset=col_offset, **k)\n"
            "lexer.Lexer.__init__ = _init\n",
            encoding="utf-8",
        )
        env = dict(os.environ, POPCORN_SNIPPETS=str(out), PYTHONPATH=f"{tmp}{os.pathsep}{ROOT}")
        names = (
            "test_evaluator.py", "test_language_improvements.py", "test_stdlib.py",
            "test_parser.py", "test_lexer.py", "test_testing.py",
        )
        # テスト機能（popcorn test）は消える予定なので，ないファイルは飛ばす
        tests = [str(ROOT / "tests" / n) for n in names if (ROOT / "tests" / n).exists()]
        subprocess.run(
            [sys.executable, "-m", "pytest", "-q", "-p", "record_snippets", "-p", "no:cacheprovider", *tests],
            cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False,
        )
        seen = []
        if out.exists():
            for line in out.read_text(encoding="utf-8").splitlines():
                code = json.loads(line)
                if code.strip() and code not in seen:
                    seen.append(code)
        for code in seen:
            digest = hashlib.sha1(code.encode("utf-8")).hexdigest()[:10]
            yield f"test-{digest}", code


class _Timeout(Exception):
    pass


def _alarm(_signum, _frame):
    raise _Timeout()


def run_reference(source: str) -> str | None:
    """インタプリタで動かした結果を .out の形で返す。時間切れは None。"""
    buf = io.StringIO()
    signal.signal(signal.SIGALRM, _alarm)
    signal.alarm(TIME_LIMIT)
    try:
        with contextlib.redirect_stdout(buf):
            try:
                program = parse_source(source)
                evaluator = Evaluator()
                value = asyncio.run(evaluator.eval(program, evaluator.global_env))
                tail = f"--- result\n({popcorn_type_name(value)}) {format_popcorn_str(value)}\n"
            except (LexerError, ParseError, PopCornError, EvaluatorError, OSError) as exc:
                tail = "--- error\n" + format_error(exc) + "\n"
    except _Timeout:
        return None
    except RecursionError:
        return None
    finally:
        signal.alarm(0)
    out = buf.getvalue()
    if out and not out.endswith("\n"):
        out += "\n"
    return out + tail


def main() -> int:
    CASES.mkdir(exist_ok=True)
    for old in CASES.glob("*"):
        old.unlink()
    sources = [spec_blocks, std_examples, gallery, lessons, example_files, pytest_snippets]
    seen_code: set[str] = set()
    counts: dict[str, int] = {}
    skipped = {"effects": 0, "timeout": 0, "duplicate": 0}
    for source in sources:
        for name, code in source():
            if not code.endswith("\n"):
                code += "\n"
            if code in seen_code:
                skipped["duplicate"] += 1
                continue
            seen_code.add(code)
            if EFFECTS.search(code):
                skipped["effects"] += 1
                continue
            expected = run_reference(code)
            if expected is None:
                skipped["timeout"] += 1
                continue
            safe = re.sub(r"[^A-Za-z0-9_-]", "_", name)
            (CASES / f"{safe}.pop").write_text(code, encoding="utf-8")
            (CASES / f"{safe}.out").write_text(expected, encoding="utf-8")
            kind = name.split("-")[0]
            counts[kind] = counts.get(kind, 0) + 1
    total = sum(counts.values())
    print(f"{total} cases: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    print("skipped: " + ", ".join(f"{k} {v}" for k, v in skipped.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
