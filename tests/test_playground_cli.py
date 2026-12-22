"""Playground のターミナル（popcorn コマンドと同じ使い方）。"""

import asyncio

from popcorn_lang.playground_cli import PlaygroundRepl, run_command

FILES = {
    "main.pop": 'Args >> Display.\n"lib/hi.pop" >> Use.\nHi.\n',
    "lib/hi.pop": 'pop Hi:\n    "hi" >> Display.\n',
    "tests/add_test.pop": "pop TestAdd:\n    (1, 2) >> Add >> Expect(3).\n",
    "broken.pop": "1 >> Nope.\n",
    "logo.png": "data:image/png;base64,AAAA",
}


def run(argv, capsys, files=FILES):
    result = asyncio.run(run_command(argv, dict(files)))
    return result, capsys.readouterr().out


def test_runs_a_file_with_args_and_use(capsys):
    result, out = run(["main.pop", "a", "b c"], capsys)
    assert result == {"code": 0}
    assert out.splitlines() == ['["a", "b c"]', "hi"]


def test_reports_errors_like_the_cli(capsys):
    result, _ = run(["broken.pop"], capsys)
    assert result["code"] == 1 and result["error"].startswith("NameError")
    result, _ = run(["missing.pop"], capsys)
    assert result["code"] == 1 and "No such file" in result["error"]
    result, _ = run(["logo.png"], capsys)
    assert result["code"] == 1 and "テキストのファイルではありません" in result["error"]


def test_bad_options_and_help_do_not_exit_the_page(capsys):
    result, out = run(["--nope"], capsys)
    assert result == {"code": 2}
    result, out = run(["--help"], capsys)
    assert result == {"code": 0} and "usage: popcorn" in out
    result, out = run(["--version"], capsys)
    assert result == {"code": 0} and out.startswith("PopCorn")


def test_ast_and_migrate(capsys):
    result, out = run(["--ast", "lib/hi.pop"], capsys)
    assert result == {"code": 0} and '"FunctionDefNode"' in out
    result, out = run(["--migrate", "lib/hi.pop"], capsys)
    assert result == {"code": 0} and "no '{ }' blocks" in out


def test_test_command_reads_playground_files(capsys):
    result, out = run(["test"], capsys)
    assert result == {"code": 0}
    assert "tests/add_test.pop" in out and "✓ TestAdd" in out
    result, out = run(["test", "tests/add_test.pop"], capsys)
    assert result == {"code": 0}
    result, out = run(["test", "nowhere"], capsys)
    assert result == {"code": 1} and "nowhere" in out
    result, out = run(["test", "lib"], capsys)
    assert result == {"code": 1} and "テストファイルが見つかりません" in out


def test_no_file_starts_the_repl(capsys):
    result, _ = run([], capsys)
    assert result == {"code": 0, "repl": True}


def test_repl_keeps_variables_and_waits_for_blocks(capsys):
    async def session():
        repl = PlaygroundRepl()
        replies = [await repl.feed_line(line, FILES) for line in [
            "3 >> x.",
            "x >> Display.",
            "pop Twice:",
            "    @ * 2.",
            "",
            "x >> Twice >> Display.",
            ":quit",
        ]]
        return replies

    replies = asyncio.run(session())
    assert capsys.readouterr().out.splitlines() == ["3", "6"]
    assert replies[2] == {"prompt": "   "}
    assert replies[-1] == {"quit": True}


def test_repl_can_quit_or_cancel_in_the_middle_of_a_statement(capsys):
    async def session():
        repl = PlaygroundRepl()
        first = await repl.feed_line("mkdir", FILES)
        cancelled = await repl.feed_line("", FILES, cancel=True)
        await repl.feed_line("1 >> Display.", FILES)
        await repl.feed_line("half", FILES)
        quit = await repl.feed_line(":quit", FILES)
        return first, cancelled, quit, repl.buffer

    first, cancelled, quit, buffer = asyncio.run(session())
    assert first == {"prompt": "   "}
    assert cancelled == {"prompt": ">> "}
    assert quit == {"quit": True} and buffer == []
    assert capsys.readouterr().out.splitlines() == ["1"]


def test_paths_are_relative_to_the_terminal_folder(capsys):
    result = asyncio.run(run_command(["hi.pop"], dict(FILES), cwd="lib"))
    assert result == {"code": 0}
    result = asyncio.run(run_command(["../main.pop", "x"], dict(FILES), cwd="lib"))
    assert result == {"code": 0}
    assert capsys.readouterr().out.splitlines() == ['["x"]', "hi"]
    result = asyncio.run(run_command(["test"], dict(FILES), cwd="tests"))
    assert result == {"code": 0} and "tests/add_test.pop" in capsys.readouterr().out
    result = asyncio.run(run_command(["test"], dict(FILES), cwd="lib"))
    assert result == {"code": 1}
