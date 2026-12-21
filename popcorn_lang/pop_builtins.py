import asyncio
import datetime
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR, ROUND_HALF_UP, localcontext
import json
import math
import os
import random
import re
import sys
import time
from typing import Optional
import urllib.error
import urllib.request

from .evaluator import (
    BreakException,
    PopCornError,
    ReturnException,
    _as_whole_int,
    _contains_value,
    _is_number,
    _to_num,
    _values_equal,
    format_popcorn_str,
    popcorn_type_name,
)

BUILTIN_REGISTRY = {}


def _type_error(msg: str):
    raise PopCornError("TypeError", msg)


def _wrap_unexpected(fn_name: str, exc: Exception):
    if isinstance(exc, (PopCornError, ReturnException, BreakException)):
        raise exc
    raise PopCornError("RuntimeError", f"Error in {fn_name}: {exc}")


def _to_json_ready(value):
    if value is None or isinstance(value, (bool, str)):
        return value
    if _is_number(value):
        num = _to_num(value)
        if num == 0.0:
            return 0
        if num.is_integer() and abs(num) < 1e21:
            return int(num)
        return num
    if isinstance(value, list):
        return [_to_json_ready(v) for v in value]
    if isinstance(value, tuple):
        return [_to_json_ready(v) for v in value]
    if isinstance(value, dict):
        return {k: _to_json_ready(v) for k, v in value.items()}
    _type_error(f"Cannot convert {popcorn_type_name(value)} to JSON")


def _from_json_normalize(value):
    if value is None or isinstance(value, (bool, str)):
        return value
    if _is_number(value):
        return _to_num(value)
    if isinstance(value, list):
        return [_from_json_normalize(v) for v in value]
    if isinstance(value, dict):
        return {k: _from_json_normalize(v) for k, v in value.items()}
    return value


# --- Type built-ins ---


def builtin_Type(current, env, evaluator):
    return popcorn_type_name(current)


BUILTIN_REGISTRY["Type"] = builtin_Type


def builtin_Num(current, env, evaluator):
    if _is_number(current):
        return _to_num(current)
    if isinstance(current, str):
        if re.fullmatch(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)", current):
            return _to_num(float(current))
    shown = current if isinstance(current, str) else format_popcorn_str(current, nested=True)
    _type_error(f"Cannot cast '{shown}' ({popcorn_type_name(current)}) to Num")


BUILTIN_REGISTRY["Num"] = builtin_Num


def builtin_Str(current, env, evaluator):
    return format_popcorn_str(current)


BUILTIN_REGISTRY["Str"] = builtin_Str


def builtin_List(current, env, evaluator):
    if isinstance(current, list):
        return current
    if isinstance(current, tuple):
        return list(current)
    _type_error(f"Expected List or Tuple, got {popcorn_type_name(current)}")


BUILTIN_REGISTRY["List"] = builtin_List


def builtin_Dict(current, env, evaluator):
    if isinstance(current, dict):
        return current
    _type_error(f"Expected Dict, got {popcorn_type_name(current)}")


BUILTIN_REGISTRY["Dict"] = builtin_Dict


def builtin_Bool(current, env, evaluator):
    if isinstance(current, bool):
        return current
    if _is_number(current):
        num = _to_num(current)
        if num == 1.0:
            return True
        if num == 0.0:
            return False
    _type_error("Bool accepts only true, false, 1, or 0")


BUILTIN_REGISTRY["Bool"] = builtin_Bool


# --- Numeric built-ins ---


def builtin_Add(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        left, right = current
        if _is_number(left) and _is_number(right):
            return _to_num(float(left) + float(right))
        if isinstance(left, str) and isinstance(right, str):
            return left + right
        if isinstance(left, list) and isinstance(right, list):
            return left + right
    _type_error("Add requires (left, right) of Num values, Str values, or List values")


BUILTIN_REGISTRY["Add"] = builtin_Add


def builtin_Div(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        left = _as_whole_int(current[0], "Div requires two whole Num values")
        right = _as_whole_int(current[1], "Div requires two whole Num values")
        if right == 0:
            raise PopCornError("RuntimeError", "Division by zero")
        q = abs(left) // abs(right)
        res = -q if (left < 0) ^ (right < 0) else q
        return _to_num(res)
    _type_error("Div requires (left, right) of two whole Num values")


BUILTIN_REGISTRY["Div"] = builtin_Div


def _items_of(current):
    """List、または値リスト（`(3, 5) >> Max`、`3 >> Max(5)`）を、要素の List にする。"""
    if isinstance(current, tuple):
        return list(current)
    return current


def builtin_Sum(current, env, evaluator):
    current = _items_of(current)
    if not isinstance(current, list) or not all(_is_number(item) for item in current):
        _type_error("Sum requires a List of Num values")
    total = 0.0
    for item in current:
        total = _to_num(total + float(item))
    return total


BUILTIN_REGISTRY["Sum"] = builtin_Sum


def builtin_Average(current, env, evaluator):
    current = _items_of(current)
    if not isinstance(current, list) or not all(_is_number(item) for item in current):
        _type_error("Average requires a List of Num values")
    if not current:
        raise PopCornError("RuntimeError", "Average requires a non-empty List")
    total = 0.0
    for item in current:
        total = _to_num(total + float(item))
    return _to_num(total / len(current))


BUILTIN_REGISTRY["Average"] = builtin_Average


def builtin_Max(current, env, evaluator):
    current = _items_of(current)
    if not isinstance(current, list):
        _type_error("Max requires a List of Num or Str values")
    if not current:
        raise PopCornError("RuntimeError", "Max requires a non-empty List")
    if all(_is_number(item) for item in current):
        return _to_num(max(current))
    if all(isinstance(item, str) for item in current):
        return max(current)
    _type_error("Max requires a List of Num or Str values")


BUILTIN_REGISTRY["Max"] = builtin_Max


def builtin_Min(current, env, evaluator):
    current = _items_of(current)
    if not isinstance(current, list):
        _type_error("Min requires a List of Num or Str values")
    if not current:
        raise PopCornError("RuntimeError", "Min requires a non-empty List")
    if all(_is_number(item) for item in current):
        return _to_num(min(current))
    if all(isinstance(item, str) for item in current):
        return min(current)
    _type_error("Min requires a List of Num or Str values")


BUILTIN_REGISTRY["Min"] = builtin_Min


_MAX_ROUND_DIGITS = 308


def _round_to_digits(current, name: str, rounding):
    """Round / Floor / Ceil の共通処理。

    `x >> Round` は整数へ、`x >> Round(2)` は小数第2位まで、
    `x >> Round(-2)` は百の位までに丸めます（入力は `(x, digits)` の組）。
    """
    if isinstance(current, tuple) and len(current) == 2 and all(_is_number(v) for v in current):
        num = _to_num(current[0])
        digits = _to_num(current[1])
        if not digits.is_integer():
            _type_error(f"{name} digits must be a whole number (Num)")
        digits = int(digits)
    elif _is_number(current):
        num = _to_num(current)
        digits = 0
    else:
        _type_error(f"{name} requires Num or (Num, digits)")
    if digits > _MAX_ROUND_DIGITS:
        # float の精度より細かい桁は、丸めても値が変わりません。
        return num
    digits = max(digits, -_MAX_ROUND_DIGITS)
    with localcontext() as ctx:
        ctx.prec = 2 * _MAX_ROUND_DIGITS + 20
        rounded = Decimal(repr(num)).quantize(Decimal(1).scaleb(-digits), rounding=rounding)
    return _to_num(rounded)


def builtin_Round(current, env, evaluator):
    return _round_to_digits(current, "Round", ROUND_HALF_UP)


BUILTIN_REGISTRY["Round"] = builtin_Round


def builtin_Abs(current, env, evaluator):
    if _is_number(current):
        return _to_num(abs(float(current)))
    _type_error("Abs requires Num")


BUILTIN_REGISTRY["Abs"] = builtin_Abs


def builtin_Random(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        minimum = _as_whole_int(current[0], "Random requires two whole Num values")
        maximum = _as_whole_int(current[1], "Random requires two whole Num values")
        if minimum > maximum:
            raise PopCornError("RuntimeError", "Random requires minimum <= maximum")
        return _to_num(random.randint(minimum, maximum))
    _type_error("Random requires (minimum, maximum) of two whole Num values")


BUILTIN_REGISTRY["Random"] = builtin_Random


def builtin_Range(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        start = _as_whole_int(current[0], "Range requires two whole Num values")
        end = _as_whole_int(current[1], "Range requires two whole Num values")
        if start > end:
            return []
        return [float(x) for x in range(start, end + 1)]
    _type_error("Range requires (start, end) of two whole Num values")


BUILTIN_REGISTRY["Range"] = builtin_Range


# --- String built-ins ---


def builtin_Uppercase(current, env, evaluator):
    if isinstance(current, str):
        return current.upper()
    _type_error("Uppercase requires Str")


BUILTIN_REGISTRY["Uppercase"] = builtin_Uppercase


def builtin_Lowercase(current, env, evaluator):
    if isinstance(current, str):
        return current.lower()
    _type_error("Lowercase requires Str")


BUILTIN_REGISTRY["Lowercase"] = builtin_Lowercase


def builtin_Split(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        text, delimiter = current
        if isinstance(text, str) and isinstance(delimiter, str):
            if delimiter == "":
                return list(text)
            return text.split(delimiter)
    _type_error("Split requires (Str, Str)")


BUILTIN_REGISTRY["Split"] = builtin_Split


def builtin_Replace(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 3:
        target, old, new = current
        if isinstance(target, str) and isinstance(old, str) and isinstance(new, str):
            return target.replace(old, new)
    _type_error("Replace requires (Str, Str, Str)")


BUILTIN_REGISTRY["Replace"] = builtin_Replace


def builtin_Join(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        items, delimiter = current
        if isinstance(items, list) and isinstance(delimiter, str):
            return delimiter.join(format_popcorn_str(x) for x in items)
    _type_error("Join requires (List, Str)")


BUILTIN_REGISTRY["Join"] = builtin_Join


def builtin_Fixed(current, env, evaluator):
    """`3.1 >> Fixed(2)` は "3.10"。小数第 digits 位まで四捨五入し、足りない桁を 0 で補った Str。"""
    if not (isinstance(current, tuple) and len(current) == 2 and all(_is_number(v) for v in current)):
        _type_error("Fixed requires (Num, digits): 'x >> Fixed(2)'")
    num = _to_num(current[0])
    digits = _to_num(current[1])
    if not digits.is_integer() or digits < 0 or digits > 100:
        _type_error("Fixed digits must be a whole number from 0 to 100")
    digits = int(digits)
    with localcontext() as ctx:
        ctx.prec = 2 * _MAX_ROUND_DIGITS + 20
        rounded = Decimal(repr(num)).quantize(Decimal(1).scaleb(-digits), rounding=ROUND_HALF_UP)
    text = format(rounded, "f")
    if rounded == 0 and text.startswith("-"):
        text = text[1:]  # -0.00 は 0.00 にする
    return text


BUILTIN_REGISTRY["Fixed"] = builtin_Fixed


_FORMAT_PLACEHOLDER = re.compile(r"\{\{|\}\}|\{([0-9]+)\}")


def builtin_Format(current, env, evaluator):
    if isinstance(current, tuple) and len(current) >= 2 and isinstance(current[0], str):
        template = current[0]
        values = [format_popcorn_str(v) for v in current[1:]]

        def fill(match):
            text = match.group(0)
            if text == "{{":
                return "{"
            if text == "}}":
                return "}"
            index = int(match.group(1))
            if index >= len(values):
                raise PopCornError(
                    "IndexError",
                    f"Format has no value for {{{index}}} ({len(values)} value(s) given)",
                )
            return values[index]

        return _FORMAT_PLACEHOLDER.sub(fill, template)
    _type_error("Format requires (template, value, ...)")


BUILTIN_REGISTRY["Format"] = builtin_Format


# --- Collection built-ins ---


def builtin_Length(current, env, evaluator):
    if isinstance(current, (list, dict, str, tuple)):
        return _to_num(len(current))
    _type_error(f"Cannot get length of {popcorn_type_name(current)}")


BUILTIN_REGISTRY["Length"] = builtin_Length


def builtin_Reverse(current, env, evaluator):
    if isinstance(current, list):
        return list(reversed(current))
    if isinstance(current, str):
        return current[::-1]
    _type_error("Reverse requires List or Str")


BUILTIN_REGISTRY["Reverse"] = builtin_Reverse


def builtin_Get(current, env, evaluator):
    if isinstance(current, tuple) and len(current) in (2, 3):
        target = current[0]
        key = current[1]
        has_default = len(current) == 3
        default = current[2] if has_default else None

        if isinstance(target, (list, tuple)):
            whole_key = _as_whole_int(key, "List indices must be whole Num values")
            pos = whole_key + len(target) if whole_key < 0 else whole_key  # 負の添字は、うしろから
            if 0 <= pos < len(target):
                return target[pos]
            if has_default:
                return default
            raise PopCornError("IndexError", f"Index {whole_key} out of bounds")

        if isinstance(target, dict):
            if not isinstance(key, str):
                _type_error("Dict keys must be Str")
            if key in target:
                return target[key]
            if has_default:
                return default
            raise PopCornError("KeyError", f"Key '{key}' not found in dict")

        if isinstance(target, str):
            whole_key = _as_whole_int(key, "Str indices must be whole Num values")
            pos = whole_key + len(target) if whole_key < 0 else whole_key
            if 0 <= pos < len(target):
                return target[pos]
            if has_default:
                return default
            raise PopCornError("IndexError", f"Index {whole_key} out of bounds")

        if target is None and has_default:
            return default

        shown = key if isinstance(key, str) else format_popcorn_str(key, nested=True)
        _type_error(f"Cannot get '{shown}' from {popcorn_type_name(target)}")
    _type_error("Get requires (target, key) or (target, key, default)")


BUILTIN_REGISTRY["Get"] = builtin_Get


def builtin_Set(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 3:
        target, key, value = current
        if isinstance(target, dict):
            if not isinstance(key, str):
                _type_error("Dict keys must be Str")
            res = dict(target)
            res[key] = value
            return res
        if isinstance(target, list):
            whole_key = _as_whole_int(key, "List indices must be whole Num values")
            pos = whole_key + len(target) if whole_key < 0 else whole_key  # 負の添字は、うしろから
            if pos < 0 or pos >= len(target):
                raise PopCornError("IndexError", f"Index {whole_key} out of bounds")
            res = list(target)
            res[pos] = value
            return res
        _type_error("Set target must be List or Dict")
    _type_error("Set requires (target, key, value)")


BUILTIN_REGISTRY["Set"] = builtin_Set


def builtin_Remove(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        target, key = current
        if isinstance(target, dict) and isinstance(key, str):
            res = dict(target)
            res.pop(key, None)
            return res
        if isinstance(target, list):
            # List は、添字の位置の要素を取り除く（負の添字はうしろから）
            whole_key = _as_whole_int(key, "List indices must be whole Num values")
            pos = whole_key + len(target) if whole_key < 0 else whole_key
            if pos < 0 or pos >= len(target):
                raise PopCornError("IndexError", f"Index {whole_key} out of bounds")
            return target[:pos] + target[pos + 1:]
    _type_error("Remove requires (Dict, Str) or (List, index)")


BUILTIN_REGISTRY["Remove"] = builtin_Remove


def builtin_Keys(current, env, evaluator):
    if isinstance(current, dict):
        return list(current.keys())
    _type_error("Keys requires Dict")


BUILTIN_REGISTRY["Keys"] = builtin_Keys


def builtin_Values(current, env, evaluator):
    if isinstance(current, dict):
        return list(current.values())
    _type_error("Values requires Dict")


BUILTIN_REGISTRY["Values"] = builtin_Values


def builtin_Entries(current, env, evaluator):
    if isinstance(current, dict):
        return [[k, v] for k, v in current.items()]
    _type_error("Entries requires Dict")


BUILTIN_REGISTRY["Entries"] = builtin_Entries


def builtin_Merge(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        d1, d2 = current
        if isinstance(d1, dict) and isinstance(d2, dict):
            res = dict(d1)
            res.update(d2)
            return res
    _type_error("Merge requires (Dict, Dict)")


BUILTIN_REGISTRY["Merge"] = builtin_Merge


def builtin_Contains(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        target, item = current
        return _contains_value(target, item)
    _type_error("Contains requires (target, item)")


BUILTIN_REGISTRY["Contains"] = builtin_Contains


def builtin_Append(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        target_list, item = current
        if isinstance(target_list, list):
            new_list = list(target_list)
            new_list.append(item)
            return new_list
    _type_error("Append requires (List, item)")


BUILTIN_REGISTRY["Append"] = builtin_Append


def builtin_Slice(current, env, evaluator):
    if isinstance(current, tuple) and len(current) in (2, 3):
        target = current[0]
        if not isinstance(target, (list, str)):
            _type_error("Slice target must be List or Str")
        if len(current) == 2:
            start = 0
            end = _as_whole_int(current[1], "Slice indices must be whole Num values")
        else:
            start = _as_whole_int(current[1], "Slice indices must be whole Num values")
            end = _as_whole_int(current[2], "Slice indices must be whole Num values")
        # 負の添字は、うしろから数える（-1 は最後の要素の位置）。xs >> Slice(-1) は、最後の 1 つを除いたもの
        size = len(target)
        norm_start = start + size if start < 0 else start
        norm_end = end + size if end < 0 else end
        if norm_start > norm_end:
            raise PopCornError(
                "IndexError",
                f"Invalid Slice range ({start}, {end}): start comes after end",
            )
        # 範囲が長さをはみ出したぶんは、ない要素として扱う（"abc" >> Slice(0, 10) は "abc"）
        norm_start = min(max(norm_start, 0), size)
        norm_end = min(max(norm_end, 0), size)
        return target[norm_start:norm_end]
    _type_error("Slice requires (target, end) or (target, start, end)")


BUILTIN_REGISTRY["Slice"] = builtin_Slice


def builtin_Array(current, env, evaluator):
    if _is_number(current):
        dims = [_as_whole_int(current, "Array dimensions must be whole Num values")]
    elif isinstance(current, list):
        dims = [
            _as_whole_int(d, "Array dimensions must be whole Num values")
            for d in current
        ]
    else:
        _type_error("Array requires a non-negative whole Num or List of whole Nums")
    if not dims or any(dimension < 0 for dimension in dims):
        _type_error("Array dimensions must be non-negative whole Num values")

    def make_array(dimensions):
        if len(dimensions) == 1:
            return [0.0 for _ in range(dimensions[0])]
        return [make_array(dimensions[1:]) for _ in range(dimensions[0])]

    return make_array(dims)


BUILTIN_REGISTRY["Array"] = builtin_Array


def builtin_Zip(current, env, evaluator):
    if (
        isinstance(current, tuple)
        and len(current) >= 1
        and all(isinstance(item, list) for item in current)
    ):
        return [list(row) for row in zip(*current)]
    _type_error("Zip requires a non-empty Tuple of Lists")


BUILTIN_REGISTRY["Zip"] = builtin_Zip


# --- JSON built-ins ---


def builtin_ToJson(current, env, evaluator):
    try:
        return json.dumps(_to_json_ready(current), ensure_ascii=False, allow_nan=False)
    except PopCornError:
        raise
    except Exception as exc:
        raise PopCornError("TypeError", f"ToJson failed: {exc}")


BUILTIN_REGISTRY["ToJson"] = builtin_ToJson


def builtin_FromJson(current, env, evaluator):
    if not isinstance(current, str):
        _type_error("FromJson requires Str")
    try:
        return _from_json_normalize(json.loads(current))
    except PopCornError:
        raise
    except Exception as exc:
        raise PopCornError("RuntimeError", f"FromJson failed: {exc}")


BUILTIN_REGISTRY["FromJson"] = builtin_FromJson


# --- Time built-ins ---


def builtin_Now(current, env, evaluator):
    now = datetime.datetime.now()
    return {
        "year": float(now.year),
        "month": float(now.month),
        "day": float(now.day),
        "hour": float(now.hour),
        "minute": float(now.minute),
        "second": float(now.second),
        "millisecond": float(now.microsecond // 1000),
        # 曜日は 0（日曜）から 6（土曜）
        "weekday": float((now.weekday() + 1) % 7),
        # 1970-01-01 00:00 UTC からの秒数（小数つき）。かかった時間を測るときに使う
        "timestamp": _to_num(time.time()),
    }


BUILTIN_REGISTRY["Now"] = builtin_Now


def builtin_Sleep(current, env, evaluator):
    # `value >> Sleep(1)` は、1 秒待ってから value をそのまま返す（パイプラインの途中に挟める）
    if isinstance(current, tuple) and len(current) == 2:
        result, seconds_value = current
    else:
        result, seconds_value = current, current
    if not _is_number(seconds_value):
        _type_error("Sleep requires Num seconds: 'seconds >> Sleep' or 'value >> Sleep(seconds)'")
    seconds = _to_num(seconds_value)
    if seconds < 0:
        raise PopCornError("RuntimeError", "Sleep requires a non-negative number of seconds")
    time.sleep(seconds)
    return result


BUILTIN_REGISTRY["Sleep"] = builtin_Sleep


# --- I/O & Network built-ins ---


def builtin_Display(current, env, evaluator):
    print(format_popcorn_str(current))
    return current


BUILTIN_REGISTRY["Display"] = builtin_Display


async def builtin_Input(current, env, evaluator):
    if not isinstance(current, str):
        _type_error("Input requires a Str prompt")
    try:
        if "pyodide" in sys.modules:
            from js import globalThis

            return await globalThis.waitForTerminalInput(current)
        return await asyncio.to_thread(input, current)
    except Exception as exc:
        _wrap_unexpected("Input", exc)


BUILTIN_REGISTRY["Input"] = builtin_Input


def builtin_Debug(current, env, evaluator):
    print(f"[DEBUG] ({popcorn_type_name(current)}) {format_popcorn_str(current)}")
    return current


BUILTIN_REGISTRY["Debug"] = builtin_Debug


def builtin_ReadFile(current, env, evaluator):
    if not isinstance(current, str):
        _type_error("ReadFile requires a Str file path")
    try:
        with open(current, "r", encoding="utf-8") as f:
            return f.read()
    except Exception as exc:
        raise PopCornError("IOError", f"ReadFile failed for '{current}': {exc}")


BUILTIN_REGISTRY["ReadFile"] = builtin_ReadFile


def builtin_WriteFile(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2:
        content, path = current
        if not isinstance(path, str):
            _type_error("WriteFile path must be Str")
        try:
            text = content if isinstance(content, str) else format_popcorn_str(content)
            with open(path, "w", encoding="utf-8") as f:
                f.write(text)
            return content
        except Exception as exc:
            raise PopCornError("IOError", f"WriteFile failed for '{path}': {exc}")
    _type_error("WriteFile requires (content, path)")


BUILTIN_REGISTRY["WriteFile"] = builtin_WriteFile


def _validate_headers(headers) -> dict[str, str]:
    if not isinstance(headers, dict) or not all(
        isinstance(k, str) and isinstance(v, str) for k, v in headers.items()
    ):
        _type_error("HTTP headers must be a Dict with Str keys and Str values")
    return dict(headers)


def in_browser() -> bool:
    """Playground（Pyodide）で動いているか。そこでは urllib が通信できないので，ブラウザの fetch を使う。"""
    return "pyodide" in sys.modules


async def browser_http(method: str, url: str, headers: dict, body, name: str):
    """ブラウザの fetch で送り，(status, headers, body) を返す。通信できないときは NetworkError。"""
    from pyodide.http import pyfetch

    options = {"method": method.upper(), "headers": dict(headers)}
    if isinstance(body, str) and body != "" and method.upper() not in ("GET", "HEAD"):
        options["body"] = body
    try:
        response = await pyfetch(url, **options)
        text = await response.string()
    except Exception as exc:
        raise PopCornError(
            "NetworkError",
            f"{name} could not reach '{url}' from the browser (the site may not allow requests from web pages): {exc}",
        )
    return int(response.status), dict(response.headers), text


async def _browser_body(method, url, headers, body, name):
    status, _, text = await browser_http(method, url, headers, body, name)
    if status >= 400:
        raise PopCornError("NetworkError", f"{name} failed: HTTP Error {status}: {text.strip()[:200]}")
    return text


def builtin_Fetch(current, env, evaluator):
    if not isinstance(current, str):
        _type_error("Fetch requires a URL Str")
    if not (current.startswith("http://") or current.startswith("https://")):
        raise PopCornError("NetworkError", f"Fetch requires an http:// or https:// URL: '{current}'")
    if in_browser():
        return _browser_body("GET", current, {}, None, "Fetch")
    try:
        req = urllib.request.Request(current, headers={"User-Agent": "PopCorn/1"})
        with urllib.request.urlopen(req) as response:
            return response.read().decode("utf-8", errors="replace")
    except Exception as exc:
        raise PopCornError("NetworkError", f"Fetch failed for '{current}': {exc}")


BUILTIN_REGISTRY["Fetch"] = builtin_Fetch


def builtin_PostFetch(current, env, evaluator):
    if isinstance(current, tuple) and len(current) in (2, 3):
        body = current[0]
        url = current[1]
        headers = _validate_headers(current[2]) if len(current) == 3 else {}
        if not isinstance(url, str):
            _type_error("PostFetch URL must be Str")
        if not isinstance(body, str):
            _type_error("PostFetch body must be Str")
        if not (url.startswith("http://") or url.startswith("https://")):
            raise PopCornError("NetworkError", f"PostFetch requires an http:// or https:// URL: '{url}'")
        if in_browser():
            return _browser_body("POST", url, headers, body, "PostFetch")
        try:
            req = urllib.request.Request(
                url,
                data=body.encode("utf-8"),
                headers=headers,
                method="POST",
            )
            with urllib.request.urlopen(req) as response:
                return response.read().decode("utf-8", errors="replace")
        except Exception as exc:
            raise PopCornError("NetworkError", f"PostFetch failed: {exc}")
    _type_error("PostFetch requires (body, url) or (body, url, headers)")


BUILTIN_REGISTRY["PostFetch"] = builtin_PostFetch


def builtin_HttpRequest(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 4:
        method, url, headers, body = current
        if not isinstance(method, str):
            _type_error("HttpRequest method must be Str")
        if not isinstance(url, str):
            _type_error("HttpRequest URL must be Str")
        hdrs = _validate_headers(headers)
        if body is not None and not isinstance(body, str):
            _type_error("HttpRequest body must be Str or Null")
        if not (url.startswith("http://") or url.startswith("https://")):
            raise PopCornError("NetworkError", f"HttpRequest requires an http:// or https:// URL: '{url}'")
        if in_browser():
            return _browser_request(method, url, hdrs, body)
        data = body.encode("utf-8") if isinstance(body, str) and body != "" else None
        req = urllib.request.Request(url, data=data, headers=hdrs, method=method.upper())
        try:
            with urllib.request.urlopen(req) as response:
                resp_headers = {k: v for k, v in response.headers.items()}
                return {
                    "status": float(response.status),
                    "headers": resp_headers,
                    "body": response.read().decode("utf-8", errors="replace"),
                }
        except urllib.error.HTTPError as err:
            resp_headers = {k: v for k, v in err.headers.items()} if err.headers else {}
            return {
                "status": float(err.code),
                "headers": resp_headers,
                "body": err.read().decode("utf-8", errors="replace"),
            }
        except Exception as exc:
            raise PopCornError("NetworkError", f"HttpRequest failed: {exc}")
    _type_error("HttpRequest requires (method, url, headers, body)")


async def _browser_request(method, url, headers, body):
    status, resp_headers, text = await browser_http(method, url, headers, body, "HttpRequest")
    return {"status": float(status), "headers": resp_headers, "body": text}


BUILTIN_REGISTRY["HttpRequest"] = builtin_HttpRequest


# --- Control & Error built-ins ---


def builtin_Return(current, env, evaluator):
    scope = env
    while scope:
        if scope.function_scope:
            raise ReturnException(current)
        scope = scope.parent
    raise PopCornError("RuntimeError", "Return can only be used inside a pop function")


BUILTIN_REGISTRY["Return"] = builtin_Return


def builtin_Break(current, env, evaluator):
    scope = env
    while scope:
        if scope.loop_scope:
            raise BreakException(current)
        scope = scope.parent
    raise PopCornError("RuntimeError", "Break can only be used inside Loop")


BUILTIN_REGISTRY["Break"] = builtin_Break


def builtin_Throw(current, env, evaluator):
    raise PopCornError("UserError", format_popcorn_str(current))


BUILTIN_REGISTRY["Throw"] = builtin_Throw
# ================================================================
# 数学・文字列・コレクション・環境の標準関数（PopCorn 1 の追加分）
# ================================================================

def _num_input(current, name: str) -> float:
    if not _is_number(current):
        _type_error(f"{name} requires Num")
    return _to_num(current)


def _math_result(name: str, compute):
    """計算が定まらない・大きすぎるときは、RuntimeError にする。"""
    try:
        return _to_num(compute())
    except OverflowError:
        raise PopCornError("RuntimeError", "Numeric result is NaN or Infinity")
    except (ValueError, ZeroDivisionError):
        raise PopCornError("RuntimeError", f"{name} is undefined for this value")


def builtin_Floor(current, env, evaluator):
    return _round_to_digits(current, "Floor", ROUND_FLOOR)


def builtin_Ceil(current, env, evaluator):
    return _round_to_digits(current, "Ceil", ROUND_CEILING)


def builtin_Sqrt(current, env, evaluator):
    x = _num_input(current, "Sqrt")
    if x < 0:
        raise PopCornError("RuntimeError", "Sqrt requires a non-negative Num")
    return _to_num(math.sqrt(x))


def builtin_Pow(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2 and all(_is_number(v) for v in current):
        base, exponent = (_to_num(v) for v in current)
        return _math_result("Pow", lambda: math.pow(base, exponent))
    _type_error("Pow requires (base, exponent) of two Num values")


def builtin_Exp(current, env, evaluator):
    x = _num_input(current, "Exp")
    return _math_result("Exp", lambda: math.exp(x))


def builtin_Log(current, env, evaluator):
    if isinstance(current, tuple) and len(current) == 2 and all(_is_number(v) for v in current):
        x, base = (_to_num(v) for v in current)
        if x <= 0:
            raise PopCornError("RuntimeError", "Log requires a positive Num")
        if base <= 0 or base == 1:
            raise PopCornError("RuntimeError", "Log base must be positive and not 1")
        return _to_num(math.log(x) / math.log(base))
    x = _num_input(current, "Log")
    if x <= 0:
        raise PopCornError("RuntimeError", "Log requires a positive Num")
    return _to_num(math.log(x))


def builtin_Sin(current, env, evaluator):
    return _to_num(math.sin(_num_input(current, "Sin")))


def builtin_Cos(current, env, evaluator):
    return _to_num(math.cos(_num_input(current, "Cos")))


def builtin_Tan(current, env, evaluator):
    return _to_num(math.tan(_num_input(current, "Tan")))


def builtin_Pi(current, env, evaluator):
    return math.pi  # 入力は使わない


def builtin_E(current, env, evaluator):
    return math.e  # 入力は使わない


def builtin_Trim(current, env, evaluator):
    if isinstance(current, str):
        return current.strip()  # 全角の空白も取り除く
    _type_error("Trim requires Str")


def builtin_Unique(current, env, evaluator):
    if isinstance(current, (list, tuple)):
        result = []
        for item in current:
            if not any(_values_equal(item, seen) for seen in result):
                result.append(item)
        return result
    _type_error("Unique requires List")


def builtin_Flatten(current, env, evaluator):
    if isinstance(current, (list, tuple)):
        result = []
        for item in current:
            if isinstance(item, (list, tuple)):
                result.extend(item)
            else:
                result.append(item)
        return result
    _type_error("Flatten requires List")


def builtin_Enumerate(current, env, evaluator):
    if isinstance(current, (list, tuple)):
        return [[_to_num(index), item] for index, item in enumerate(current)]
    _type_error("Enumerate requires List")


def builtin_FromEntries(current, env, evaluator):
    if isinstance(current, (list, tuple)):
        result = {}
        for entry in current:
            if not (isinstance(entry, (list, tuple)) and len(entry) == 2):
                _type_error("FromEntries requires a List of [key, value] pairs")
            key, value = entry
            if not isinstance(key, str):
                _type_error("FromEntries keys must be Str")
            result[key] = value
        return result
    _type_error("FromEntries requires a List of [key, value] pairs")


def builtin_GetPath(current, env, evaluator):
    if isinstance(current, tuple) and len(current) in (2, 3):
        target, path = current[0], current[1]
        default = current[2] if len(current) == 3 else None
        if not isinstance(path, (list, tuple)):
            _type_error("GetPath requires (target, path) where path is a List of keys and indices")
        node = target
        for key in path:
            if isinstance(node, dict) and isinstance(key, str) and key in node:
                node = node[key]
            elif isinstance(node, (list, tuple)) and _is_number(key):
                index = _to_num(key)
                if index.is_integer() and 0 <= index < len(node):
                    node = node[int(index)]
                else:
                    return default
            else:
                return default
        return node
    _type_error("GetPath requires (target, path) or (target, path, default)")


# ブラウザの Playground には環境変数がない。代わりに，設定の「秘密の値」を実行のたびにここへ入れる。
# CLI では None のままで，ふつうの環境変数を読む。
BROWSER_ENV: Optional[dict] = None


def env_value(name: str) -> Optional[str]:
    """環境変数（Playground では秘密の値）を読む。なければ None。"""
    if BROWSER_ENV is not None:
        value = BROWSER_ENV.get(name)
        return value if isinstance(value, str) else None
    if sys.platform == "emscripten":
        return None
    return os.environ.get(name)


def builtin_Env(current, env, evaluator):
    if not isinstance(current, str):
        _type_error("Env requires Str (the variable name)")
    return env_value(current)


def builtin_Args(current, env, evaluator):
    return list(getattr(evaluator, "script_args", []))  # 入力は使わない


# --- 文字列・コレクションの小さな道具（PopCorn 1 の追加分） ---


def _pair(current, name: str, usage: str):
    if isinstance(current, tuple) and len(current) == 2:
        return current
    _type_error(f"{name} requires {usage}")


def builtin_StartsWith(current, env, evaluator):
    text, prefix = _pair(current, "StartsWith", "(Str, Str)")
    if not (isinstance(text, str) and isinstance(prefix, str)):
        _type_error("StartsWith requires (Str, Str)")
    return text.startswith(prefix)


def builtin_EndsWith(current, env, evaluator):
    text, suffix = _pair(current, "EndsWith", "(Str, Str)")
    if not (isinstance(text, str) and isinstance(suffix, str)):
        _type_error("EndsWith requires (Str, Str)")
    return text.endswith(suffix)


def builtin_IndexOf(current, env, evaluator):
    """最初に見つかった位置（0 から数える）。見つからなければ null（-1 は、うしろからの添字と紛らわしいため）。"""
    target, item = _pair(current, "IndexOf", "(List, item) or (Str, Str)")
    if isinstance(target, list):
        for index, element in enumerate(target):
            if _values_equal(element, item):
                return _to_num(index)
        return None
    if isinstance(target, str):
        if not isinstance(item, str):
            _type_error("IndexOf on Str requires a Str to find")
        pos = target.find(item)
        return None if pos < 0 else _to_num(pos)
    _type_error("IndexOf requires (List, item) or (Str, Str)")


def builtin_Prepend(current, env, evaluator):
    items, item = _pair(current, "Prepend", "(List, item)")
    if not isinstance(items, list):
        _type_error("Prepend requires (List, item)")
    return [item] + items


def builtin_Insert(current, env, evaluator):
    if not (isinstance(current, tuple) and len(current) == 3 and isinstance(current[0], list)):
        _type_error("Insert requires (List, index, item)")
    items, index, item = current
    whole = _as_whole_int(index, "List indices must be whole Num values")
    pos = whole + len(items) + 1 if whole < 0 else whole  # -1 は末尾（Append と同じ位置）
    if pos < 0 or pos > len(items):
        raise PopCornError("IndexError", f"Index {whole} out of bounds")
    return items[:pos] + [item] + items[pos:]


def _first_or_last(current, name: str, pick):
    if isinstance(current, (list, str, tuple)):
        if not current:
            raise PopCornError("IndexError", f"{name} requires a non-empty List or Str")
        return pick(current)
    _type_error(f"{name} requires List or Str")


def builtin_First(current, env, evaluator):
    return _first_or_last(current, "First", lambda items: items[0])


def builtin_Last(current, env, evaluator):
    return _first_or_last(current, "Last", lambda items: items[-1])


def builtin_Repeat(current, env, evaluator):
    target, times = _pair(current, "Repeat", "(Str or List, count)")
    count = _as_whole_int(times, "Repeat count must be a whole Num")
    if count < 0:
        raise PopCornError("RuntimeError", "Repeat count must not be negative")
    if isinstance(target, str):
        return target * count
    if isinstance(target, list):
        return target * count
    _type_error("Repeat requires (Str or List, count)")


def _pad(current, name: str, at_start: bool):
    if isinstance(current, tuple) and len(current) in (2, 3):
        text, width = current[0], current[1]
        fill = current[2] if len(current) == 3 else " "
        if isinstance(text, str) and isinstance(fill, str):
            size = _as_whole_int(width, f"{name} width must be a whole Num")
            if len(fill) != 1:
                _type_error(f"{name} fill must be one character")
            padding = fill * max(size - len(text), 0)
            return padding + text if at_start else text + padding
        if not isinstance(text, str):
            _type_error(f"{name} requires Str; convert first: 'value >> Str >> {name}(…)'")
    _type_error(f"{name} requires (Str, width) or (Str, width, fill)")


def builtin_PadStart(current, env, evaluator):
    return _pad(current, "PadStart", True)


def builtin_PadEnd(current, env, evaluator):
    return _pad(current, "PadEnd", False)


def _compile_pattern(pattern, name: str):
    if not isinstance(pattern, str):
        _type_error(f"{name} pattern must be Str")
    try:
        return re.compile(pattern)
    except re.error as exc:
        raise PopCornError("RuntimeError", f"Invalid regular expression for {name}: {exc}")


def builtin_Match(current, env, evaluator):
    text, pattern = _pair(current, "Match", "(Str, pattern)")
    if not isinstance(text, str):
        _type_error("Match requires (Str, pattern)")
    return _compile_pattern(pattern, "Match").search(text) is not None


def builtin_FindAll(current, env, evaluator):
    text, pattern = _pair(current, "FindAll", "(Str, pattern)")
    if not isinstance(text, str):
        _type_error("FindAll requires (Str, pattern)")
    return [m.group(0) for m in _compile_pattern(pattern, "FindAll").finditer(text)]


_GROUP_REFERENCE = re.compile(r"\$\$|\$([0-9]+)")


def builtin_ReplaceAll(current, env, evaluator):
    if not (isinstance(current, tuple) and len(current) == 3):
        _type_error("ReplaceAll requires (Str, pattern, replacement)")
    text, pattern, replacement = current
    if not (isinstance(text, str) and isinstance(replacement, str)):
        _type_error("ReplaceAll requires (Str, pattern, replacement)")
    compiled = _compile_pattern(pattern, "ReplaceAll")

    def substitute(match):
        def group_ref(ref):
            if ref.group(0) == "$$":
                return "$"
            index = int(ref.group(1))
            if index > compiled.groups:
                raise PopCornError(
                    "IndexError", f"ReplaceAll has no group ${index} in the pattern"
                )
            return match.group(index) or ""

        return _GROUP_REFERENCE.sub(group_ref, replacement)

    return compiled.sub(substitute, text)


for _name, _fn in (
    ("StartsWith", builtin_StartsWith), ("EndsWith", builtin_EndsWith), ("IndexOf", builtin_IndexOf),
    ("Prepend", builtin_Prepend), ("Insert", builtin_Insert), ("First", builtin_First),
    ("Last", builtin_Last), ("Repeat", builtin_Repeat), ("PadStart", builtin_PadStart),
    ("PadEnd", builtin_PadEnd), ("Match", builtin_Match), ("FindAll", builtin_FindAll),
    ("ReplaceAll", builtin_ReplaceAll),
):
    BUILTIN_REGISTRY[_name] = _fn


for _name, _fn in (
    ("Floor", builtin_Floor), ("Ceil", builtin_Ceil), ("Sqrt", builtin_Sqrt), ("Pow", builtin_Pow),
    ("Exp", builtin_Exp), ("Log", builtin_Log), ("Sin", builtin_Sin), ("Cos", builtin_Cos),
    ("Tan", builtin_Tan), ("Pi", builtin_Pi), ("E", builtin_E), ("Trim", builtin_Trim),
    ("Unique", builtin_Unique), ("Flatten", builtin_Flatten), ("Enumerate", builtin_Enumerate),
    ("FromEntries", builtin_FromEntries), ("GetPath", builtin_GetPath), ("Env", builtin_Env),
    ("Args", builtin_Args),
):
    BUILTIN_REGISTRY[_name] = _fn


# ================================================================
# テスト用の標準関数（Expect・Assert・ExpectError）
# ================================================================
# 失敗は AssertionError です。学ぶ人が読むものなので、メッセージは日本語で書きます。

# 補助引数を、計算しないまま「処理」として受け取る標準関数と、その位置（1 から数える）
BUILTIN_PROCESS_ARGUMENTS = {"ExpectError": {1}}


from .i18n import t as _t  # noqa: E402


def _assertion_error(message: str):
    raise PopCornError("AssertionError", message)


def _show_value(value) -> str:
    """失敗の報告に出す値の書き方。文字列は引用符つきにして、3 と "3" を見分けられるようにする。"""
    try:
        text = format_popcorn_str(value, nested=True)
    except PopCornError:
        text = repr(value)
    if len(text) > 200:
        text = text[:197] + "..."
    return text


def _difference_hint(expected, actual) -> str | None:
    """どこがちがうのかの手がかり。見つからなければ None。"""
    expected_type = popcorn_type_name(expected)
    actual_type = popcorn_type_name(actual)
    if expected_type != actual_type:
        hint = _t(
            f"型がちがいます（期待した型: {expected_type}、実際の型: {actual_type}）。",
            f"The types differ (expected type: {expected_type}, actual type: {actual_type}). ",
        )
        if {expected_type, actual_type} == {"Num", "Str"}:
            hint += _t(
                "数と文字列は、見た目が同じでも別の値です。Num や Str で型をそろえてから比べましょう。",
                "A number and a string are different values even when they look the same. Convert with Num or Str before comparing.",
            )
        elif {expected_type, actual_type} == {"List", "Tuple"}:
            hint += _t(
                "値リスト (…) と List […] は別の値です。List で List に変換できます。",
                "A value list (…) and a List […] are different values. Convert with List.",
            )
        return hint
    if expected_type == "Num":
        expected_num, actual_num = float(expected), float(actual)
        if abs(expected_num - actual_num) <= 1e-9 * max(1.0, abs(expected_num), abs(actual_num)):
            return _t(
                "小数の計算では、ごく小さな誤差が出ることがあります。"
                "Round で桁をそろえてから比べましょう（例: @ >> Round(2)）。",
                "Decimal arithmetic can leave a tiny error. "
                "Round both values before comparing (for example @ >> Round(2)).",
            )
        return None
    if expected_type == "Str":
        if expected.strip() == actual.strip():
            return _t("前やうしろの空白や改行がちがいます。Trim で取り除けます。", "Leading or trailing spaces or newlines differ. Trim removes them.")
        if expected.lower() == actual.lower():
            return _t("大文字と小文字がちがいます。", "Upper and lower case differ.")
        return None
    if expected_type in ("List", "Tuple"):
        if len(expected) != len(actual):
            return _t(
                f"要素の数がちがいます（期待: {len(expected)} 個、実際: {len(actual)} 個）。",
                f"The number of items differs (expected: {len(expected)}, actual: {len(actual)}).",
            )
        for index, (want, got) in enumerate(zip(expected, actual)):
            if not _values_equal(want, got):
                return _t(
                    f"添字 {index} の要素がちがいます"
                    f"（期待: {_show_value(want)}、実際: {_show_value(got)}）。",
                    f"The item at index {index} differs"
                    f" (expected: {_show_value(want)}, actual: {_show_value(got)}).",
                )
        return None
    if expected_type == "Dict":
        missing = [key for key in expected if key not in actual]
        extra = [key for key in actual if key not in expected]
        if missing:
            return _t(
                "キー " + "、".join(f'"{key}"' for key in missing) + " がありません。",
                "Missing key " + ", ".join(f'"{key}"' for key in missing) + ".",
            )
        if extra:
            return _t(
                "期待していないキー " + "、".join(f'"{key}"' for key in extra) + " があります。",
                "Unexpected key " + ", ".join(f'"{key}"' for key in extra) + ".",
            )
        for key in expected:
            if not _values_equal(expected[key], actual[key]):
                return _t(
                    f'キー "{key}" の値がちがいます'
                    f"（期待: {_show_value(expected[key])}、実際: {_show_value(actual[key])}）。",
                    f'The value of key "{key}" differs'
                    f" (expected: {_show_value(expected[key])}, actual: {_show_value(actual[key])}).",
                )
    return None


def builtin_Expect(current, env, evaluator):
    """actual >> Expect(expected): 2 つの値が == で等しければ、actual をそのまま返す。"""
    if not isinstance(current, tuple) or len(current) not in (2, 3):
        _type_error("Expect requires (actual, expected) or (actual, expected, message)")
    actual, expected = current[0], current[1]
    note = current[2] if len(current) == 3 else None
    if note is not None and not isinstance(note, str):
        _type_error("Expect message must be Str")
    if _values_equal(actual, expected):
        return actual
    lines = []
    if note:
        lines.append(note)
    lines.append(_t("期待した値と、実際の値がちがいます。", "The actual value is not the expected value."))
    lines.append(_t(f"  期待した値: {_show_value(expected)}", f"  expected: {_show_value(expected)}"))
    lines.append(_t(f"  実際の値:   {_show_value(actual)}", f"  actual:   {_show_value(actual)}"))
    hint = _difference_hint(expected, actual)
    if hint:
        lines.append(_t(f"  ヒント: {hint}", f"  hint: {hint}"))
    _assertion_error("\n".join(lines))


def builtin_Assert(current, env, evaluator):
    """condition >> Assert または condition >> Assert("説明"): true でなければ失敗。"""
    note = None
    condition = current
    if isinstance(current, tuple):
        if len(current) != 2:
            _type_error("Assert requires a Bool, or (condition, message)")
        condition, note = current
        if not isinstance(note, str):
            _type_error("Assert message must be Str")
    if not isinstance(condition, bool):
        _type_error(
            f"Assert requires Bool, got {popcorn_type_name(condition)}; "
            "compare values (==, <, in …) before Assert"
        )
    if condition:
        return True
    _assertion_error(note or _t("条件が true になりませんでした（false でした）。", "The condition was not true (it was false)."))


async def builtin_ExpectError(current, env, evaluator):
    """value >> ExpectError(式) / ExpectError(式, "TypeError"): 式がエラーになることを確かめる。

    式は計算しないまま受け取り、value を @ にして計算します。エラーになれば、
    Catch と同じ {"type": …, "message": …} の Dict を返します。
    """
    from .environment import Environment
    from .evaluator import EvaluatorError, ProcessArgument

    if not isinstance(current, tuple) or len(current) not in (2, 3):
        _type_error("ExpectError requires an expression in parentheses: '>> ExpectError(…)'")
    value, body = current[0], current[1]
    wanted = current[2] if len(current) == 3 else None
    if not isinstance(body, ProcessArgument):
        _type_error("Pass the expression of ExpectError in parentheses: '>> ExpectError(…)'")
    if wanted is not None and not isinstance(wanted, str):
        _type_error("ExpectError error type must be Str (for example \"TypeError\")")

    body_env = Environment(parent=body.env)
    body_env.set_current(value)
    try:
        result = await evaluator.eval(body.expr, body_env)
    except PopCornError as exc:
        error = {"type": exc.err_type, "message": exc.message}
    except EvaluatorError as exc:
        error = {"type": "RuntimeError", "message": str(exc)}
    except OSError as exc:
        error = {"type": "IOError", "message": str(exc)}
    else:
        lines = [_t("エラーになるはずでしたが、エラーになりませんでした。", "Expected an error, but there was none.")]
        if wanted:
            lines.append(_t(f"  期待したエラー: {wanted}", f"  expected error: {wanted}"))
        lines.append(_t(f"  実際の結果:     {_show_value(result)}", f"  actual result:  {_show_value(result)}"))
        _assertion_error("\n".join(lines))

    if wanted and error["type"] != wanted:
        _assertion_error(_t(
            "エラーにはなりましたが、エラーの分類がちがいます。\n"
            f"  期待したエラー: {wanted}\n"
            f"  実際のエラー:   {error['type']}: {error['message']}",
            "It raised an error, but of a different type.\n"
            f"  expected error: {wanted}\n"
            f"  actual error:   {error['type']}: {error['message']}",
        ))
    return error


for _name, _fn in (
    ("Expect", builtin_Expect), ("Assert", builtin_Assert), ("ExpectError", builtin_ExpectError),
):
    BUILTIN_REGISTRY[_name] = _fn

from . import pop_stdlib  # noqa: E402,F401
