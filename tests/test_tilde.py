import math

import pytest

from popcorn_lang.lexer import Lexer
from popcorn_lang.parser import ParseError
from tests.test_evaluator import expect_error, run_code


@pytest.mark.parametrize("code, expected", [
    ("7 ~/ 2", 3), ("-7 ~/ 2", -3), ("7 ~/ -2", -3), ("7.5 ~/ 2", 3),
    ("19.8 ~* 3", 59), ("1.5 ~+ 1.7", 3), ("5.5 ~- 1.7", 3), ("7.5 ~% 2", 1), ("10 ~^ 0.5", 3),
    ("~3.7", 3), ("~-3.7", -3), ("-~3.7", -3), ("~~3.7", 3), ("~(7 / 2)", 3),
])
def test_tilde_drops_the_fraction(code, expected):
    assert run_code(code + ".") == expected


def test_tilde_keeps_the_precedence_of_the_plain_operator():
    assert run_code("1 + 7 ~/ 2 * 2.") == 7
    assert run_code("100 ~/ 7 ~/ 2.") == 7
    assert run_code("2 ~^ 3 ^ 2.") == 512
    assert run_code("~7 / 2.") == 3.5
    assert run_code("~2.5 ^ 2.") == 6
    assert run_code("7 ~/ 2 == 3 and ~3.7 < 3.5.") is True
    assert run_code("5.5 ~-1.7.") == 3


def test_tilde_agrees_with_trunc_and_modulo_for_whole_numbers():
    for a in range(-12, 13):
        for b in (-5, -3, -1, 1, 2, 7):
            q = run_code(f"({a}) ~/ ({b}).")
            assert q == run_code(f"({a}) / ({b}) >> Trunc.")
            assert q * b + run_code(f"({a}) % ({b}).") == a


def test_tilde_never_returns_negative_zero():
    assert math.copysign(1.0, run_code("~-0.5.")) == 1.0
    assert math.copysign(1.0, run_code("-1 ~/ 2.")) == 1.0


def test_tilde_in_pipelines_and_interpolation():
    assert run_code("[1, 2, 5] >> ~Average.") == 2
    assert run_code("[1.5, 2.5] >> Map (~@).") == [1, 2]
    assert run_code("[5, 9] >> Map (@ ~/ 2).") == [2, 4]
    assert run_code('7 >> x. "{x ~/ 2} {~3.7}".') == "3 3"
    assert run_code("7 >> x. x ~/ 2 >> y. y.") == 3


def test_tilde_errors():
    expect_error("1 ~/ 0.", "RuntimeError")
    expect_error("1 ~% 0.", "RuntimeError")
    expect_error('~"a".', "TypeError")
    expect_error("~true.", "TypeError")
    expect_error('"a" ~+ "b".', "TypeError")
    expect_error("[1] ~+ [2].", "TypeError")
    for code in ("1 ~ 2.", "1 ~== 2.", "1 ~ / 2.", "(1 ~ 2).", "1 == 2 ~ 3."):
        with pytest.raises(ParseError, match="directly followed"):
            run_code(code)
    with pytest.raises(ParseError):
        run_code("~* 2.")


def test_removed_div_points_to_the_tilde():
    assert "~/" in expect_error("7 >> Div(2).", "NameError").message
    assert run_code("(a, b) >> pop Div:\n    a / b\n(7, 2) >> Div.") == 3.5


def test_tilde_before_a_comment_is_not_division():
    assert [t.value for t in Lexer("~// note\n3.7").tokenize()] == ["~", 3.7]
