"""Python や JavaScript の書き方で書いたときのヒントと注意（popcorn_lang/migration_hints.py）。"""

import pytest

from popcorn_lang.cli import get_ast_json, get_warnings, main


def run(tmp_path, capsys, source, name="program.pop"):
    path = tmp_path / name
    path.write_text(source, encoding="utf-8")
    code = main([str(path)])
    captured = capsys.readouterr()
    return code, captured.out.strip(), captured.err.strip()


def hint_of(tmp_path, capsys, source):
    code, out, _ = run(tmp_path, capsys, source)
    assert code == 1, out
    lines = out.split("\n")
    assert len(lines) == 2, out
    assert lines[1].startswith("  ヒント: ")
    return lines[1]


@pytest.mark.parametrize(
    "source, expected",
    [
        ("x = 5.", "`5 >> x.`"),
        ("let total = 1 + 2.", "`1 + 2 >> total.`"),
        ("const name = \"Ada\";", "`\"Ada\" >> name.`"),
        ("1 >> x.\nx += 1.", "`x + 1 >> x.`"),
        ("[1] >> xs.\nxs[0] = 9.", "Set"),
        ("1 >> x.\nif x > 3:\n    1 >> Display.", "Check:"),
        ("for i in [1, 2]:\n    i >> Display.", "Map:"),
        ("while true:\n    1 >> Display.", "Loop:"),
        ("def add(a, b):\n    return a + b", "pop AddTwo:"),
        ("function add(a, b) { return a + b }", "pop AddTwo:"),
        ("class User:\n    1 >> x.", "クラス"),
        ("import math.", "Use."),
        ("try:\n    1 >> x.", "Try:"),
        ("1 === 1 >> Display.", "`==`"),
        ("true && false >> Display.", "`and`"),
        ("true || false >> Display.", "`or`"),
        ("!true >> Display.", "`not`"),
        ("[1, 2] >> Map(x => x * 2) >> Display.", "`@`"),
        ("[1, 2] >> Map(lambda x: x * 2) >> Display.", "`@`"),
        ("print(\"hi\").", "`値 >> Display.`"),
        ("console.log(\"hi\").", "`値 >> Display.`"),
        ("\"abc\".upper() >> Display.", "`値 >> Uppercase`"),
        ("f\"hi {1}\" >> Display.", "f は要りません"),
        ("{a: 1} >> Display.", "引用符"),
        ("# comment\n1 >> Display.", "`//`"),
        ("1 >> Display;", "`.`"),
    ],
)
def test_syntax_hints(tmp_path, capsys, source, expected):
    assert expected in hint_of(tmp_path, capsys, source)


def test_hint_is_not_taken_from_strings_or_comments(tmp_path, capsys):
    # 文字列やコメントの中の if・= は、ヒントの手がかりにしない
    code, out, _ = run(tmp_path, capsys, '"if x = 1" >> Display // for i in xs\n')
    assert code == 1
    assert "ヒント" not in out


@pytest.mark.parametrize(
    "source, expected",
    [
        ("True >> Display.", "`true`"),
        ("None >> Display.", "`null`"),
        ("none >> Display.", "`null`"),
        ("[1] >> Len >> Display.", "`Length`"),
        ("\"a\" >> Print.", "`Display`"),
        ("\"a\" >> Displya.", "もしかして `Display`"),
        ("\"a\" >> UpperCase >> Display.", "もしかして `Uppercase`"),
        ("(n) >> pop Double:\n    n * 2.\n2 >> Doubel >> Display.", "もしかして `Double`"),
        ("[1] >> items.\nitem >> Display.", "もしかして `items`"),
        ("\"\" >> Check:\n    when @: 1\n    else: 2\n>> Display.", "自動で false"),
        ("\"a\" + 1 >> Display.", "`n >> Str`"),
        ("\"a b\" >> Split >> Display.", "Split(\" \")"),
        ("3 >> Range >> Display.", "`(0, 3) >> Range`"),
    ],
)
def test_runtime_hints(tmp_path, capsys, source, expected):
    assert expected in hint_of(tmp_path, capsys, source)


def test_no_hint_when_nothing_is_close(tmp_path, capsys):
    code, out, _ = run(tmp_path, capsys, "1 >> Zzzqqq >> Display.")
    assert code == 1
    assert out == "NameError: Function 'Zzzqqq' is not defined."


def test_hint_for_a_file_read_with_use(tmp_path, capsys):
    (tmp_path / "lib.pop").write_text("x = 1.\n", encoding="utf-8")
    code, out, _ = run(tmp_path, capsys, '"lib.pop" >> Use.\n')
    assert code == 1
    assert "lib.pop: Unexpected character '='" in out
    assert "`1 >> x.`" in out


def test_ast_json_error_carries_the_hint():
    assert "ヒント: " in get_ast_json("x = 5.")


@pytest.mark.parametrize(
    "source, name, process",
    [
        ('"hi" >> print.', "print", "Display"),
        ('"hi" >> display.', "display", "Display"),
        ("[1, 2] >> len >> Display.", "len", "Length"),
        ('"hi" >> console.', "console", "Display"),
        ('"hi" >> uppercase >> Display.', "uppercase", "Uppercase"),
    ],
)
def test_silent_assignment_warning(source, name, process):
    warnings = get_warnings(source)
    assert warnings == [
        f"Warning: '>> {name}' only stores the value under the name '{name}'; "
        f"to call the process, write '>> {process}' at line 1, column {source.index(name) + 1}"
    ]


@pytest.mark.parametrize(
    "source",
    [
        '"hi" >> print.\nprint >> Display.',  # あとで読んでいるので、わざと付けた名前
        "[1, 2] >> Sum >> sum.",  # sum や items は、値の名前としてよく使う
        "[1, 2] >> items.",
        '"hi" >> greeting.',
    ],
)
def test_no_warning_for_ordinary_names(source):
    assert get_warnings(source) == []


def test_cli_prints_warning_to_stderr_and_still_runs(tmp_path, capsys):
    code, out, err = run(tmp_path, capsys, '"hi" >> print.\n"done" >> Display.')
    assert code == 0
    assert out == "done"
    assert err.startswith("Warning: '>> print' only stores the value")
