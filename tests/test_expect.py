"""結果を確かめる標準関数（Expect・Assert・ExpectError）のテスト。"""

import pytest

from popcorn_lang.cli import main
from popcorn_lang.evaluator import PopCornError
from test_evaluator import run_code


def assertion_message(code):
    with pytest.raises(PopCornError) as info:
        run_code(code)
    assert info.value.err_type == "AssertionError"
    return info.value.message


# --- Expect --------------------------------------------------------------

def test_expect_returns_the_value_when_equal():
    assert run_code("(1, 2) >> Add >> Expect(3).") == 3
    assert run_code("[1, 2.0] >> Expect([1.0, 2]).") == [1, 2.0]
    assert run_code('{"a": 1, "b": 2} >> Expect({"b": 2, "a": 1}) >> Keys.') == ["a", "b"]


def test_expect_reports_expected_and_actual_values():
    message = assertion_message("3 >> Expect(4).")
    assert "期待した値: 4" in message
    assert "実際の値:   3" in message


def test_expect_hints_at_type_float_space_and_position_differences():
    assert "型がちがいます" in assertion_message('42 >> Str >> Expect(42).')
    assert '実際の値:   "42"' in assertion_message('42 >> Str >> Expect(42).')
    assert "小数の計算" in assertion_message("0.1 + 0.2 >> Expect(0.3).")
    assert "Trim" in assertion_message('"abc " >> Expect("abc").')
    assert "添字 1 の要素" in assertion_message("[1, 2, 3] >> Expect([1, 5, 3]).")
    assert "要素の数" in assertion_message("[1, 2] >> Expect([1, 2, 3]).")
    assert 'キー "age" がありません' in assertion_message('{"name": "A"} >> Expect({"name": "A", "age": 1}).')
    assert 'キー "name" の値' in assertion_message('{"name": "A"} >> Expect({"name": "B"}).')


def test_expect_message_comes_first():
    assert assertion_message('1 >> Expect(2, "足し算がおかしい").').startswith("足し算がおかしい\n")


def test_expect_needs_an_expected_value():
    with pytest.raises(PopCornError) as info:
        run_code("1 >> Expect.")
    assert info.value.err_type == "TypeError"


# --- Assert --------------------------------------------------------------

def test_assert():
    assert run_code("1 < 2 >> Assert.") is True
    assert "true になりませんでした" in assertion_message("1 > 2 >> Assert.")
    assert assertion_message('1 > 2 >> Assert("1 は 2 より小さい").') == "1 は 2 より小さい"


def test_assert_requires_bool():
    with pytest.raises(PopCornError) as info:
        run_code("1 >> Assert.")
    assert info.value.err_type == "TypeError"


# --- ExpectError ---------------------------------------------------------

def test_expect_error_returns_the_error_dict():
    assert run_code("0 >> ExpectError(10 / @).") == {
        "type": "RuntimeError",
        "message": "Division by zero",
    }
    assert run_code('0 >> ExpectError(10 / @, "RuntimeError") >> Get("type").') == "RuntimeError"


def test_expect_error_sees_variables_where_it_is_written():
    assert run_code('[1] >> xs.\n5 >> ExpectError(xs[@]) >> Get("type").') == "IndexError"


def test_expect_error_fails_without_an_error_or_with_another_type():
    assert "エラーになりませんでした" in assertion_message("2 >> ExpectError(10 / @).")
    message = assertion_message('0 >> ExpectError(10 / @, "TypeError").')
    assert "期待したエラー: TypeError" in message
    assert "RuntimeError" in message


def test_expect_error_can_check_assertion_errors():
    assert run_code('1 >> ExpectError(@ >> Expect(2), "AssertionError") >> Get("type").') == "AssertionError"


def test_expect_error_needs_the_expression_in_parentheses():
    with pytest.raises(PopCornError) as info:
        run_code("(0, 1) >> ExpectError.")
    assert info.value.err_type == "TypeError"


def test_user_function_named_expect_wins_over_the_builtin():
    assert run_code("(a, b) >> pop Expect:\n    a + b\n1 >> Expect(2).") == 3


def test_assertion_errors_can_be_caught():
    code = "1 >> Try:\n    @ >> Expect(2).\nCatch as err:\n    err::type.\n"
    assert run_code(code) == "AssertionError"


# --- なくなった popcorn test -----------------------------------------------

def test_removed_test_command_points_to_expect(tmp_path, capsys, monkeypatch):
    monkeypatch.chdir(tmp_path)
    for argv in (["test"], ["test", "calc_test.pop"]):
        assert main(argv) == 2
        out = capsys.readouterr().out
        assert "なくなりました" in out and "Expect(3)" in out


def test_a_file_named_test_still_runs(tmp_path, capsys, monkeypatch):
    monkeypatch.chdir(tmp_path)
    (tmp_path / "test").write_text('"hi" >> Display.\n', encoding="utf-8")
    assert main(["test"]) == 0
    assert capsys.readouterr().out == "hi\n"


def test_a_failed_check_stops_the_program(tmp_path, capsys):
    path = tmp_path / "calc.pop"
    path.write_text('1 + 1 >> Expect(2).\n1 + 1 >> Expect(3).\n"after" >> Display.\n', encoding="utf-8")
    assert main([str(path)]) == 1
    out = capsys.readouterr().out
    assert out.startswith("AssertionError: ") and "after" not in out


def test_checking_functions_are_documented():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    spec = (root / "popcorn_specification.md").read_text(encoding="utf-8")
    hover = (root / "vscode-popcorn" / "language-features.js").read_text(encoding="utf-8")
    for name in ("Expect", "Assert", "ExpectError"):
        assert f"| `{name}` |" in spec
        assert f"    {name}: {{ description:" in hover
    assert "| `AssertionError` |" in spec
