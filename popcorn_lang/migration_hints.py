"""Python や JavaScript の書き方で書いたときに、PopCorn での書き方を教えるヒント。

3 つの場面で使う。

* 文法エラー（`x = 5.`、`if x > 3:`、`def f(a):` など）に、PopCorn での書き方を 1 行足す。
* 名前のエラー（`Len`、`True`、`Displya` など）に、「もしかして」の候補を足す。
* エラーにはならないが、意図とちがう動きをする書き方（`"hi" >> print.` は、表示ではなく
  `print` という名前への代入になる）に、注意を出す。

ヒントは日本語で書く（テストの失敗の「ヒント:」と同じ）。エラーの本文は英語のまま。
"""

from __future__ import annotations

import dataclasses
import difflib
import re
from typing import Any, Iterable, Optional

from .language_meta import SPECIAL_FORMS

HINT_PREFIX = "ヒント: "

# ---------------------------------------------------------------------------
# 他の言語の関数名・メソッド名と、PopCorn の標準処理の対応
# ---------------------------------------------------------------------------

# 小文字で比べる。値は (PopCorn の処理名, 説明に使う元の書き方)
FOREIGN_FUNCTIONS = {
    "print": ("Display", "print()"),
    "println": ("Display", "println()"),
    "printf": ("Display", "printf()"),
    "puts": ("Display", "puts"),
    "echo": ("Display", "echo"),
    "log": ("Display", "console.log()"),
    "console": ("Display", "console.log()"),
    "alert": ("Display", "alert()"),
    "len": ("Length", "len()"),
    "size": ("Length", ".size()"),
    "upper": ("Uppercase", ".upper()"),
    "touppercase": ("Uppercase", ".toUpperCase()"),
    "toupper": ("Uppercase", "toupper()"),
    "lower": ("Lowercase", ".lower()"),
    "tolowercase": ("Lowercase", ".toLowerCase()"),
    "tolower": ("Lowercase", "tolower()"),
    "strip": ("Trim", ".strip()"),
    "int": ("Num", "int()"),
    "float": ("Num", "float()"),
    "parseint": ("Num", "parseInt()"),
    "parsefloat": ("Num", "parseFloat()"),
    "number": ("Num", "Number()"),
    "string": ("Str", "String()"),
    "tostring": ("Str", ".toString()"),
    "sorted": ("Sort", "sorted()"),
    "reversed": ("Reverse", "reversed()"),
    "push": ("Append", ".push()"),
    "mean": ("Average", "mean()"),
    "avg": ("Average", "avg()"),
    "includes": ("Contains", ".includes()"),
    "indexof": ("IndexOf", ".indexOf()"),
    "startswith": ("StartsWith", ".startswith()"),
    "endswith": ("EndsWith", ".endswith()"),
    "items": ("Entries", ".items()"),
    "enumerate": ("Enumerate", "enumerate()"),
    "zip": ("Zip", "zip()"),
    "json": ("ToJson", "json.dumps()"),
    "stringify": ("ToJson", "JSON.stringify()"),
    "dumps": ("ToJson", "json.dumps()"),
    "loads": ("FromJson", "json.loads()"),
    "parse": ("FromJson", "JSON.parse()"),
}

# 大文字で書いた値の名前（`True >> Display.` は関数の呼び出しとして読まれる）
VALUE_NAMES = {
    "true": "true",
    "false": "false",
    "none": "null",
    "null": "null",
    "nil": "null",
    "undefined": "null",
}


def _builtin_names() -> list[str]:
    from .pop_builtins import BUILTIN_REGISTRY

    return sorted(set(BUILTIN_REGISTRY) | set(SPECIAL_FORMS))


def _code(text: str) -> str:
    return f"`{text}`"


# ---------------------------------------------------------------------------
# 名前のエラー（「もしかして」）
# ---------------------------------------------------------------------------


def unknown_function_hint(name: str, user_functions: Iterable[str] = ()) -> Optional[str]:
    """`Function 'Len' is not defined.` に付けるヒント。"""
    lower = name.lower()
    if lower in VALUE_NAMES:
        return _value_name_hint(name)
    builtins = _builtin_names()
    candidates = sorted(set(builtins) | set(user_functions))
    # 大文字・小文字だけがちがう（`UpperCase` → `Uppercase`）
    for candidate in candidates:
        if candidate.lower() == lower and candidate != name:
            return f"もしかして {_code(candidate)} ですか？ 大文字と小文字は区別されます。"
    if lower in FOREIGN_FUNCTIONS:
        target, original = FOREIGN_FUNCTIONS[lower]
        return f"{original} にあたる PopCorn の処理は {_code(target)} です（例: {_code('値 >> ' + target)}）。"
    close = difflib.get_close_matches(name, candidates, n=1, cutoff=0.75)
    if close:
        return f"もしかして {_code(close[0])} ですか？"
    return None


def unknown_variable_hint(name: str, variables: Iterable[str] = ()) -> Optional[str]:
    """`Variable 'x' is not defined.` に付けるヒント。"""
    lower = name.lower()
    if lower in VALUE_NAMES and name != VALUE_NAMES[lower]:
        return _value_name_hint(name)
    close = difflib.get_close_matches(name, sorted(set(variables)), n=1, cutoff=0.75)
    if close:
        return f"もしかして {_code(close[0])} ですか？"
    if name[:1].islower():
        target = _process_for_lowercase(name)
        if target:
            return f"処理として使うなら、大文字で始めて {_code('>> ' + target)} と書きます。"
    return None


def _value_name_hint(name: str) -> str:
    value = VALUE_NAMES[name.lower()]
    if value == "null":
        return f"「値がない」ことは {_code('null')} と書きます（{name} の代わり）。"
    return f"真偽値は小文字で {_code(value)} と書きます。"


# 実行時エラーのメッセージ（の始まり）と、他の言語から来た人に向けたヒント
_MESSAGE_HINTS = (
    (
        re.compile(r"(?:Check predicate|Filter block|Count block|when condition) must return Bool"),
        "PopCorn では、空の文字列・0・空のリストが自動で false になることはありません。"
        + _code('@ != ""') + " や " + _code("@ > 0") + " のように、true か false になる式で書きます。",
    ),
    (
        re.compile(r"^\+ requires Num values, two Str values"),
        "数と文字列は + でつなげません。" + _code('"{n} 個"') + " のように埋め込むか、"
        + _code("n >> Str") + " で文字列にしてからつなぎます。",
    ),
    (
        re.compile(r"^Split requires \(Str, Str\)"),
        "区切り文字は省略できません。空白で分けるなら " + _code('"a b" >> Split(" ")') + " と書きます。",
    ),
    (
        re.compile(r"^Range requires \(start, end\)"),
        "Range は始まりと終わりの 2 つを渡します。0 から 2 までなら " + _code("(0, 3) >> Range") + " と書きます。",
    ),
)


def message_hint(message: str) -> Optional[str]:
    for pattern, hint in _MESSAGE_HINTS:
        if pattern.search(message):
            return hint
    return None


def _process_for_lowercase(name: str) -> Optional[str]:
    lower = name.lower()
    for candidate in _builtin_names():
        if candidate.lower() == lower:
            return candidate
    if lower in FOREIGN_FUNCTIONS:
        return FOREIGN_FUNCTIONS[lower][0]
    return None


# ---------------------------------------------------------------------------
# 文法エラー
# ---------------------------------------------------------------------------

_POSITION = re.compile(r"\b(?:at|on) line (\d+), column (\d+)")
_ASSIGNMENT = re.compile(
    r"^\s*(?:let\s+|const\s+|var\s+)?([A-Za-z_]\w*(?:\[[^\]]*\])?)\s*=(?!=)\s*(.*?)\s*[.;]?\s*$"
)
_COMPOUND = re.compile(r"^\s*([A-Za-z_]\w*)\s*([-+*/%])=\s*(.*?)\s*[.;]?\s*$")
_METHOD_CALL = re.compile(r"\.\s*([A-Za-z_]\w*)\s*\(")
_PLAIN_CALL = re.compile(r"(?<![\w.>])\s*([a-z_]\w*)\s*\(")


def _mask(line: str) -> str:
    """文字列の中身を空白にし、`//` のコメントを落とす（キーワードを、文字列の中で拾わないため）。"""
    out = []
    quote = None
    index = 0
    while index < len(line):
        ch = line[index]
        if quote:
            if ch == "\\" and quote != "`" and index + 1 < len(line):
                out.append("  ")
                index += 2
                continue
            if ch == quote:
                quote = None
                out.append(ch)
            else:
                out.append(" ")
        elif ch in "\"'`":
            quote = ch
            out.append(ch)
        elif line.startswith("//", index):
            break
        else:
            out.append(ch)
        index += 1
    return "".join(out)


def _first_word(code: str) -> str:
    match = re.match(r"\s*([A-Za-z_]\w*)", code)
    return match.group(1) if match else ""


def syntax_hint(source: str, message: str) -> Optional[str]:
    """文法エラーのメッセージと、エラーの行から、PopCorn での書き方を探す。"""
    position = _POSITION.search(message)
    if not position:
        return None
    line_no, column = int(position.group(1)), int(position.group(2))
    lines = source.splitlines()
    if not 1 <= line_no <= len(lines):
        return None
    raw = lines[line_no - 1]
    code = _mask(raw)
    word = _first_word(code)
    at = raw[column - 1 : column + 2] if column >= 1 else ""

    # 行のはじめのキーワード
    if word in ("if", "elif") or re.match(r"\s*else\s+if\b", code):
        return (
            "PopCorn に if 文はありません。分岐は "
            f"{_code('値 >> Check:')} の中に {_code('when 条件: 結果')} と {_code('else: 結果')} を並べて書きます。"
        )
    if word in ("for", "while", "foreach"):
        return (
            "PopCorn に for や while はありません。リストの要素ごとの処理は "
            f"{_code('xs >> Map:')}（変換）や {_code('Filter')}（絞り込み）、"
            f"くり返しは {_code('Loop:')} と {_code('Break')} で書きます。"
        )
    if word in ("def", "function", "func", "fn", "fun"):
        return (
            "関数は "
            f"{_code('(a, b) >> pop AddTwo:')} のように、引数を左、名前を右に書き、本体を次の行から字下げします。"
            "関数名は大文字で始めます。"
        )
    if word == "return":
        return (
            "関数の結果は、本体の最後の式がそのまま返ります。"
            f"途中で抜けるときは {_code('値 >> Return.')} と書きます。"
        )
    if word in ("class", "struct", "interface"):
        return (
            "PopCorn にクラスはありません。データは辞書 "
            + _code('{"name": "Ada"}') + " で表し、処理は pop で定義した関数で書きます。"
        )
    if word in ("import", "from", "require", "include", "using"):
        return "ほかのファイルの関数は " + _code('"lib/math.pop" >> Use.') + " で読み込みます。"
    if word in ("try", "except", "catch", "finally"):
        return f"エラーの受け止めは、大文字の {_code('Try:')} と {_code('Catch:')} で書きます。"

    # 記号
    if at.startswith("#"):
        return f"コメントは {_code('//')} で書きます。"
    if at.startswith(";"):
        return f"文の終わりは {_code(';')} ではなく {_code('.')} です。"
    if at.startswith("&&") or at.startswith("&"):
        return f"「かつ」は {_code('&&')} ではなく {_code('and')} と書きます。"
    if at.startswith("||") or at.startswith("|"):
        return f"「または」は {_code('||')} ではなく {_code('or')} と書きます。"
    if "===" in code or "!==" in code:
        return f"比較は {_code('==')} と {_code('!=')} です（型もいっしょに比べるので、=== は要りません）。"
    if at.startswith("!") and not at.startswith("!="):
        return f"「〜でない」は {_code('!')} ではなく {_code('not')} と書きます。"
    if "=>" in code:
        return (
            "PopCorn にアロー関数はありません。"
            f"{_code('Map (@ * 2)')} のように、{_code('@')}（いま流れてきた値）を使って書きます。"
        )
    if re.search(r"\blambda\b", code):
        return (
            "PopCorn に lambda はありません。"
            f"{_code('Map (@ * 2)')} のように、{_code('@')}（いま流れてきた値）を使って書きます。"
        )

    compound = _COMPOUND.match(code)
    if compound and at.startswith("="):
        name, op, value = compound.groups()
        value = raw[compound.start(3) : compound.end(3)] or "1"
        return f"PopCorn に {op}= はありません。{_code(f'{name} {op} {value} >> {name}.')} のように、計算してから名前を付けなおします。"
    assignment = _ASSIGNMENT.match(code)
    if assignment and "=" in at[:1]:
        name = raw[assignment.start(1) : assignment.end(1)]
        value = raw[assignment.start(2) : assignment.end(2)] or "値"
        if "[" in name:
            return (
                "PopCorn の値は書きかえません。リストや辞書の一部を変えるときは "
                f"{_code('xs >> Set(0, 99) >> xs.')} や {_code('Update')} で新しい値を作ります。"
            )
        return f"PopCorn に = の代入はありません。名前は右に書きます: {_code(f'{value} >> {name}.')}"
    if at.startswith("="):
        return f"代入は {_code('値 >> 名前.')}、等しいかどうかは {_code('==')} で書きます。"

    if re.search(r"(?<![\w\"'`])f[\"']", code):
        return "二重引用符の文字列 " + _code('"合計は {total}"') + " は、そのまま値を埋め込めます。f は要りません。"
    if "${" in raw:
        return "値の埋め込みは " + _code('"合計は {total}"') + " のように、二重引用符の中の " + _code("{ }") + " で書きます。"

    if re.search(r"Expected a string, but got '[A-Za-z_]\w*'", message) and "{" in code:
        return "辞書のキーは文字列です。" + _code('{"name": "Ada"}') + " のように引用符で囲みます。"

    if re.search(r"\b(?:print|console\s*\.\s*log|puts|echo)\s*\(", code):
        return f"表示は {_code('値 >> Display.')} と書きます。"
    method = _METHOD_CALL.search(code)
    if method:
        target = FOREIGN_FUNCTIONS.get(method.group(1).lower(), (None,))[0] or _process_for_lowercase(
            method.group(1)
        )
        example = f"値 >> {target}" if target else "値 >> 処理名"
        return f"PopCorn に {_code('.method()')} の呼び出しはありません。パイプでつなぎます: {_code(example)}"
    call = _PLAIN_CALL.search(code)
    if call and "(" in message + at:
        target = _process_for_lowercase(call.group(1))
        if target:
            return f"処理は {_code('値 >> ' + target)} のように、>> の右に大文字で書きます。"
    return None


def attach_syntax_hint(exc: BaseException, source: str) -> BaseException:
    """文法エラーの例外に、ヒント（あれば）を exc.hint として付ける。"""
    if getattr(exc, "hint", None) is None:
        try:
            exc.hint = syntax_hint(source, str(exc))  # type: ignore[attr-defined]
        except Exception:  # ヒントは手助けなので、ここで失敗しても、もとのエラーを出す
            exc.hint = None  # type: ignore[attr-defined]
    return exc


def with_hint(text: str, exc: BaseException) -> str:
    """エラーの表示 text に、ヒントの行（あれば）を足す。"""
    hint = getattr(exc, "hint", None)
    if hint is None and getattr(exc, "message", None):
        hint = message_hint(exc.message)  # type: ignore[attr-defined]
    return f"{text}\n  {HINT_PREFIX}{hint}" if hint else text


# ---------------------------------------------------------------------------
# 静かな代入の注意（`"hi" >> print.`）
# ---------------------------------------------------------------------------


# 処理のつもりで書かれやすい名前（表示・長さ・文字列の変換など）
_ACTION_NAMES = {
    "print", "println", "printf", "puts", "echo", "log", "console", "alert", "len",
    "upper", "lower", "strip", "push", "tostring", "touppercase", "tolowercase",
}
# 標準処理の小文字のうち、処理のつもりで書かれやすいもの（動詞）。
# `lines`・`date`・`sum` のような、値の名前としてよく使う名前は入れない
_VERB_PROCESSES = (
    "Display", "Debug", "Length", "Uppercase", "Lowercase", "Capitalize", "Trim", "Split", "Join",
    "Replace", "ReplaceAll", "Reverse", "Sort", "SortDesc", "Map", "Filter", "Reduce", "Round",
    "Floor", "Ceil", "Sqrt", "Append", "Prepend", "Insert", "Remove", "Unique", "Flatten",
    "Shuffle", "ToJson", "FromJson", "ReadFile", "WriteFile", "Fetch", "Sleep", "Throw",
)


def _assignment_mistake(name: str) -> Optional[str]:
    """`>> name.` が、処理を呼ぶつもりの書きまちがいらしいとき、その処理名。"""
    lower = name.lower()
    if lower in _ACTION_NAMES:
        return FOREIGN_FUNCTIONS[lower][0]
    if name != lower:
        return None
    for process in _VERB_PROCESSES:
        if process.lower() == lower:
            return process
    return None


def _walk(node: Any, binds: list, reads: set) -> None:
    from .ast_nodes import BindNode, DestructuringBindNode, VariableNode

    if isinstance(node, BindNode):
        target = node.target
        if isinstance(target, VariableNode):
            binds.append(target)
        else:
            _walk(target, binds, reads)
        return
    if isinstance(node, DestructuringBindNode):
        return
    if isinstance(node, VariableNode):
        reads.add(node.name)
        return
    if dataclasses.is_dataclass(node):
        for field in dataclasses.fields(node):
            _walk(getattr(node, field.name), binds, reads)
    elif isinstance(node, (list, tuple)):
        for item in node:
            _walk(item, binds, reads)


def assignment_warnings(program: Any) -> list[str]:
    """表示や計算のつもりで、処理名を小文字で書いたとき（そして、その名前をあとで使っていないとき）の注意。"""
    binds: list = []
    reads: set = set()
    _walk(program, binds, reads)
    warnings = []
    for target in binds:
        if target.name in reads:
            continue  # あとで読んでいるので、わざと付けた名前
        process = _assignment_mistake(target.name)
        if not process:
            continue
        warnings.append(
            f"Warning: '>> {target.name}' only stores the value under the name '{target.name}'; "
            f"to call the process, write '>> {process}' "
            f"at line {target.line}, column {target.column}"
        )
    return warnings
