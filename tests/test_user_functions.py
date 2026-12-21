"""ユーザー関数を、標準関数と同じ水準で作れること（ブロック引数・節・省略できる引数・[rest]）。"""

import pytest

from popcorn_lang.lexer import Lexer
from popcorn_lang.parser import ParseError, Parser
from tests.test_evaluator import expect_error, run_code


def parse_error(code):
    with pytest.raises(ParseError) as info:
        Parser(Lexer(code).tokenize()).parse()
    return str(info.value)


MY_FILTER = """
(xs, Keep) >> pop MyFilter:
    xs >> Filter Keep
"""


# ---- `:` のブロックで処理引数を渡す ------------------------------------------

def test_block_argument_with_alias():
    assert run_code(MY_FILTER + "[1, 2, 3, 4] >> MyFilter as x:\n    x > 2\n>> r.\nr.") == [3, 4]


def test_block_argument_without_alias_uses_at():
    assert run_code(MY_FILTER + "[1, 2, 3] >> MyFilter:\n    @ < 2\n>> r.\nr.") == [1]


def test_parenthesized_process_argument_still_works():
    assert run_code(MY_FILTER + "[1, 2, 3, 4] >> MyFilter(@ % 2 == 0).") == [2, 4]


def test_block_argument_destructuring_alias():
    code = """
(pairs, Body) >> pop EachPair:
    pairs >> Map Body
[[1, 2], [3, 4]] >> EachPair as (a, b):
    a * b
>> r.
r.
"""
    assert run_code(code) == [2, 12]


def test_block_argument_at_statement_start():
    code = """
(x, Body) >> pop Twice:
    x >> Body >> Body
3 >> Twice:
    @ * 2
>> a.
5 >> n.
Twice:
    (@ >> Default(n)) + 1
>> b.
[a, b].
"""
    assert run_code(code) == [12, 7]


def test_block_sees_the_callers_names():
    code = MY_FILTER + """
2 >> limit.
[1, 2, 3] >> MyFilter as x:
    x > limit
>> r.
r.
"""
    assert run_code(code) == [3]


# ---- 複数の処理引数を、名前ごとの節で渡す -------------------------------------

ATTEMPT = """
(x, Body, Fallback) >> pop Attempt:
    x >> Try:
        Body.
    Catch as err:
        err >> Fallback.
"""


def test_sections_fill_process_parameters_by_name():
    call = """
{value} >> Attempt:
    Body:
        @ >> Num
    Fallback as e:
        "失敗: {{e::type}}"
>> r.
r.
"""
    assert run_code(ATTEMPT + call.format(value='"12"')) == 12
    assert run_code(ATTEMPT + call.format(value='"abc"')) == "失敗: TypeError"


def test_sections_can_come_in_any_order_and_use_inline_bodies():
    code = ATTEMPT + """
"x" >> Attempt:
    Fallback: "だめ"
    Body: @ >> Num
>> r.
r.
"""
    assert run_code(code) == "だめ"


def test_missing_section_without_default_is_an_error():
    code = ATTEMPT + """
"1" >> Attempt:
    Body: @ >> Num
>> r.
"""
    # 節にならないので、ブロック全体が Body になり、Fallback が足りない
    err = expect_error(code, "RuntimeError")
    assert "Attempt" in err.message


# ---- 省略できる引数 -----------------------------------------------------------

def test_default_value():
    code = """
(x, 0 >> digits) >> pop R:
    x >> Round(digits)
[3.14159 >> R, 3.14159 >> R(2)].
"""
    assert run_code(code) == [3, 3.14]


def test_default_can_use_earlier_parameters():
    code = """
(xs, (xs >> Length) >> n) >> pop Firsts:
    xs >> Take(n)
[[5, 6, 7] >> Firsts, [5, 6, 7] >> Firsts(1)].
"""
    assert run_code(code) == [[5, 6, 7], [5]]


def test_process_parameter_default_lets_the_body_be_omitted():
    code = """
(xs, @ >> Key) >> pop MySort:
    xs >> Sort Key
[[3, 1, 2] >> MySort, ["bb", "a", "ccc"] >> MySort(Length)].
"""
    assert run_code(code) == [[1, 2, 3], ["a", "bb", "ccc"]]


def test_section_with_default_can_be_left_out():
    code = """
(x, Body, (null) >> Fallback) >> pop Attempt:
    x >> Try:
        Body.
    Catch as err:
        err >> Fallback.

"abc" >> Attempt:
    Body: @ >> Num
>> r.
r.
"""
    assert run_code(code) is None


def test_too_many_values_with_defaults():
    code = "(x, 1 >> y) >> pop F:\n    x\n(1, 2, 3) >> F."
    assert "expects 1 to 2 values, got 3" in expect_error(code, "RuntimeError").message


# ---- [rest]: 数の決まらない引数 ------------------------------------------------

def test_rest_parameter_collects_values():
    code = """
(first, [rest]) >> pop Total:
    first + (rest >> Sum)
[1 >> Total, (1, 2, 3, 4) >> Total, 1 >> Total(2, 3)].
"""
    assert run_code(code) == [1, 10, 6]


def test_rest_parameter_is_a_list():
    assert run_code("(x, [more]) >> pop F:\n    more\n1 >> F.") == []


# ---- Return / Break は、ブロックを書いた側を抜ける -------------------------------

def test_return_in_block_argument_returns_from_the_caller():
    code = """
(xs, Body) >> pop Each:
    xs >> Map Body.
    "Each の最後"

(xs) >> pop FindNeg:
    xs >> Each as v:
        v >> Return when v < 0.
        v
    "なし"
[[1, -5, 3] >> FindNeg, [1, 2] >> FindNeg].
"""
    assert run_code(code) == [-5, "なし"]


def test_break_in_block_argument_breaks_the_callers_loop():
    code = """
(xs, Body) >> pop Each:
    xs >> Map Body
0 >> Loop as i:
    "抜けた" >> Break when i == 2.
    [1] >> Each:
        "中で抜けた" >> Break when i == 1.
        @
    i + 1
>> r.
r.
"""
    assert run_code(code) == "中で抜けた"


# ---- まちがい -----------------------------------------------------------------

def test_builtin_does_not_take_a_block():
    assert "'Sum' does not take a ':' block" in expect_error("[1] >> Sum as x:\n    x\n", "TypeError").message


def test_block_needs_an_open_process_parameter():
    code = "(x, K) >> pop F:\n    x\n1 >> F(@) as v:\n    v\n"
    assert "no process parameter left" in expect_error(code, "TypeError").message


@pytest.mark.parametrize("code, message", [
    ("(x, [r], y) >> pop F:\n    x\n", "must be the last parameter"),
    ("(x, 1 >> y, z) >> pop F:\n    x\n", "needs a default"),
    ("(x, 1 >> y, [r]) >> pop F:\n    x\n", "cannot have both"),
    ("(x, x) >> pop F:\n    x\n", "written twice"),
    ("(x, 1 + 2) >> pop F:\n    x\n", "'value >> name'"),
])
def test_parameter_list_errors(code, message):
    assert message in parse_error(code)


def test_check_condition_with_bare_user_function_is_not_a_block():
    code = """
(n) >> pop IsBig:
    n > 5
7 >> Check:
    when IsBig: "big"
    else: "small"
"""
    assert run_code(code) == "big"
