"""`popcorn` コマンドがコンパイラ（popc）とインタプリタを使い分けることを確かめる。"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

from popcorn_lang import compiled
from popcorn_lang.cli import main

ROOT = Path(__file__).resolve().parents[1]
needs_popc = pytest.mark.skipif(compiled.find_popc() is None, reason="popc is not built")


@pytest.fixture
def program(tmp_path):
    path = tmp_path / "main.pop"
    path.write_text("Args >> Display.\n", encoding="utf-8")
    return path


@pytest.fixture
def fake_popc(monkeypatch):
    """popc の代わりに、決まった終了コードを返す。"""
    calls = []

    def install(code):
        def run(command):
            calls.append(command)
            return subprocess.CompletedProcess(command, code)

        monkeypatch.delenv("POPCORN_ENGINE")
        monkeypatch.setattr(compiled, "find_popc", lambda: Path("popc"))
        monkeypatch.setattr(compiled.subprocess, "run", run)
        return calls

    return install


def test_the_compiler_runs_the_program_and_its_exit_code_is_returned(program, fake_popc, capsys):
    calls = fake_popc(1)
    assert main([str(program), "a"]) == 1
    assert calls == [["popc", "run", "--fallback", str(program), "a"]]
    assert capsys.readouterr().out == ""


def test_unsupported_programs_fall_back_to_the_interpreter(program, fake_popc, capsys):
    fake_popc(compiled.EXIT_UNSUPPORTED)
    assert main([str(program), "a"]) == 0
    assert capsys.readouterr().out == '["a"]\n'


@pytest.mark.parametrize("name, value", [("POPCORN_ENGINE", "interpreter"), ("POPCORN_TRACE_FILE", "trace.jsonl")])
def test_engine_and_trace_settings_use_the_interpreter(program, fake_popc, monkeypatch, tmp_path, name, value):
    calls = fake_popc(0)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv(name, value)
    assert main([str(program)]) == 0
    assert calls == []


def test_missing_compiler_uses_the_interpreter(program, monkeypatch, capsys):
    monkeypatch.delenv("POPCORN_ENGINE")
    monkeypatch.setattr(compiled, "find_popc", lambda: None)
    assert main([str(program), "a"]) == 0
    assert capsys.readouterr().out == '["a"]\n'


@needs_popc
def test_real_compiler_through_the_popcorn_command(tmp_path):
    (tmp_path / "lib.pop").write_text("(n) >> pop Twice:\n    n * 2.\n", encoding="utf-8")
    script = tmp_path / "main.pop"
    script.write_text('"lib.pop" >> Use.\nArgs >> Display.\n21 >> Twice >> Display.\n1 / 0 >> Display.\n', encoding="utf-8")
    env = {k: v for k, v in os.environ.items() if k not in ("POPCORN_ENGINE", "POPCORN_TRACE_FILE")}
    done = subprocess.run(
        [sys.executable, str(ROOT / "popcorn.py"), str(script), "あ", "x"],
        capture_output=True, encoding="utf-8", env=env,
    )
    assert done.returncode == 1
    assert done.stdout == '["あ", "x"]\n42\nRuntimeError: Division by zero\n'
    assert "(line 4)" in done.stderr  # 行番号はコンパイラだけが出す
