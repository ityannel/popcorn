"""PopCorn のテスト実行（`popcorn test`）。

テストは、名前が `Test` で始まる、引数のない関数です。

    pop TestAdd:
        (1, 2) >> Add >> Expect(3).

テストファイルを読むと、まずファイル全体を、ふつうに実行します（関数の定義と、
いちばん外側の文）。そのあと、テスト関数を 1 つずつ、書いた順に呼びます。
1 つのテストが失敗しても、残りのテストは続けて実行します。
"""

from __future__ import annotations

import sys
from dataclasses import dataclass, field
from pathlib import Path

from .ast_nodes import FunctionCallNode, FunctionDefNode
from .environment import Environment
from .evaluator import Evaluator, EvaluatorError, PopCornError
from .i18n import t
from .lexer import Lexer, LexerError
from .parser import ParseError, Parser

TEST_FILE_SUFFIXES = ("_test.pop", "_test.popcorn")

PASSED = "passed"
FAILED = "failed"   # Expect・Assert・ExpectError が失敗した（AssertionError）
ERROR = "error"     # それ以外のエラーで止まった


def is_test_name(name: str) -> bool:
    """`TestAdd`、`Test_add`、`Test1` はテスト。`Test` だけや `Tester` はテストではない。"""
    if not name.startswith("Test") or len(name) == 4:
        return False
    following = name[4]
    return following.isupper() or following.isdigit() or following == "_"


@dataclass
class CaseResult:
    name: str
    status: str
    message: str = ""
    line: int | None = None


@dataclass
class FileResult:
    path: str
    cases: list[CaseResult] = field(default_factory=list)
    error: str | None = None      # ファイルそのものを実行できなかったとき
    error_line: int | None = None
    tap_lines: list[int] = field(default_factory=list)  # 消し忘れた `>?>` の行

    def count(self, status: str) -> int:
        return sum(1 for case in self.cases if case.status == status)

    @property
    def ok(self) -> bool:
        return self.error is None and all(case.status == PASSED for case in self.cases)


def _describe_error(exc: BaseException) -> tuple[str, str, int | None]:
    """(状態, メッセージ, 行番号) にする。"""
    from .cli import format_error

    if isinstance(exc, PopCornError):
        if exc.err_type == "AssertionError":
            return FAILED, exc.message, exc.line
        return ERROR, f"{exc.err_type}: {exc.message}", exc.line
    if isinstance(exc, (LexerError, ParseError, EvaluatorError, OSError)):
        return ERROR, format_error(exc), getattr(exc, "line", None)
    name = type(exc).__name__
    if name == "ReturnException":
        return ERROR, t("RuntimeError: Return は pop で定義した関数の中でのみ使用できます。", "RuntimeError: Return can only be used inside a function defined with pop."), None
    if name == "BreakException":
        return ERROR, t("RuntimeError: Break は Loop の中でのみ使用できます。", "RuntimeError: Break can only be used inside Loop."), None
    return ERROR, f"SystemError: {exc}", None


def find_test_functions(program) -> list[FunctionDefNode]:
    return [
        stmt for stmt in program.statements
        if isinstance(stmt, FunctionDefNode) and is_test_name(stmt.name)
    ]


async def run_defined_tests(evaluator: Evaluator, program) -> list[CaseResult]:
    """すでに `program` を実行した `evaluator` で、テスト関数を順に呼ぶ。"""
    results = []
    for func in find_test_functions(program):
        if func.params:
            results.append(CaseResult(
                func.name, ERROR,
                t("テスト関数は引数をとりません。「pop {0}:」のように書きます。", "Test functions take no arguments. Write \"pop {0}:\".").format(func.name),
                func.line,
            ))
            continue
        call_env = Environment(parent=evaluator.global_env)
        call_env.set_current(None)
        try:
            await evaluator.eval(FunctionCallNode(func.line, func.column, func.name), call_env)
        except BaseException as exc:  # Return / Break の使いまちがいも、テストの失敗として報告する
            if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                raise
            status, message, line = _describe_error(exc)
            results.append(CaseResult(func.name, status, message, line))
        else:
            results.append(CaseResult(func.name, PASSED))
    return results


async def run_test_source(
    source: str,
    path: str = "<source>",
    args: list[str] | None = None,
    *,
    files: dict[str, str] | None = None,
) -> FileResult:
    result = FileResult(path)
    try:
        tokens = Lexer(source).tokenize()
        result.tap_lines = [tok.line for tok in tokens if tok.type == "STREAM_OP" and tok.value == ">?>"]
        program = Parser(tokens).parse()
    except (LexerError, ParseError) as exc:
        _, result.error, result.error_line = _describe_error(exc)
        return result

    evaluator = Evaluator()
    evaluator.script_args = list(args or [])
    evaluator.source_path = path
    if files is not None:  # Playground のファイル
        from .modules import VirtualModuleLoader

        evaluator.module_loader = VirtualModuleLoader(files)
    # Use で読み込むファイルは、テストファイルからの相対パスで探す（Use があるとき）
    module_loader = getattr(evaluator, "module_loader", None)
    if module_loader is not None and path != "<source>":
        evaluator.current_module = module_loader.resolve(path, None)
    try:
        await evaluator.eval(program, evaluator.global_env)
    except BaseException as exc:
        if isinstance(exc, (KeyboardInterrupt, SystemExit)):
            raise
        _, result.error, result.error_line = _describe_error(exc)
        return result

    result.cases = await run_defined_tests(evaluator, program)
    return result


def collect_test_files(targets: list[Path]) -> list[Path]:
    """フォルダは、中の `*_test.pop` を探す。ファイルは、名前に関係なくそのまま使う。"""
    files: list[Path] = []
    for target in targets or [Path(".")]:
        if target.is_dir():
            for path in sorted(target.rglob("*")):
                if path.is_file() and path.name.endswith(TEST_FILE_SUFFIXES):
                    if not any(part.startswith(".") for part in path.relative_to(target).parts):
                        files.append(path)
        else:
            files.append(target)
    return files


def _indent(text: str, prefix: str) -> str:
    return "\n".join(prefix + line for line in text.splitlines())


def format_case(case: CaseResult) -> str:
    where = t(f"（{case.line} 行目）", f" (line {case.line})") if case.line else ""
    if case.status == PASSED:
        return f"  ✓ {case.name}"
    mark = "✗" if case.status == FAILED else "!"
    return f"  {mark} {case.name}{where}\n{_indent(case.message, '      ')}"


def format_tap_warning(tap_lines: list[int]) -> str:
    lines = sorted(set(tap_lines))
    if t("ja", "en") == "en":
        where = ", ".join(str(line) for line in lines)
        return f"  ⚠ A >?> for checking is still here (line {where}). Change it back to >> when you are done"
    where = "、".join(f"{line} 行目" for line in lines)
    return f"  ⚠ 確認用の >?> が残っています（{where}）。確認が終わったら >> に戻しましょう"


def format_file_result(result: FileResult) -> str:
    lines = [result.path]
    if result.tap_lines:
        lines.append(format_tap_warning(result.tap_lines))
    if result.error is not None:
        where = t(f"（{result.error_line} 行目）", f" (line {result.error_line})") if result.error_line else ""
        lines.append(t(f"  ! ファイルを実行できませんでした{where}", f"  ! Could not run the file{where}"))
        lines.append(_indent(result.error, "      "))
        return "\n".join(lines)
    if not result.cases:
        lines.append(t("  テストが見つかりません（「pop TestAdd:」のように、名前が Test で始まる関数を書きます）", "  No tests found (write a function whose name starts with Test, like \"pop TestAdd:\")"))
    lines.extend(format_case(case) for case in result.cases)
    return "\n".join(lines)


def format_summary(results: list[FileResult]) -> str:
    total = sum(len(result.cases) for result in results)
    passed = sum(result.count(PASSED) for result in results)
    failed = sum(result.count(FAILED) for result in results)
    errors = sum(result.count(ERROR) for result in results)
    broken = sum(1 for result in results if result.error is not None)
    if t("ja", "en") == "en":
        parts = [f"{passed} of {total} passed"]
        if failed:
            parts.append(f"{failed} failed")
        if errors:
            parts.append(f"{errors} errors")
        if broken:
            parts.append(f"{broken} files could not run")
        verdict = "All passed 🎉" if total and passed == total and not broken else "Some things need fixing"
        return f"Result: {', '.join(parts)}. {verdict}"
    parts = [f"{total} 件中 {passed} 件成功"]
    if failed:
        parts.append(f"{failed} 件失敗")
    if errors:
        parts.append(f"{errors} 件エラー")
    if broken:
        parts.append(f"実行できなかったファイル {broken} 個")
    verdict = "すべて成功しました 🎉" if total and passed == total and not broken else "直すところがあります"
    return f"結果: {'、'.join(parts)}。{verdict}"


async def run_test_paths(targets: list[Path], out=None) -> int:
    """`popcorn test` の本体。終了コード（すべて成功なら 0）を返す。"""
    out = out or sys.stdout
    files = collect_test_files(targets)
    if not files:
        print(no_test_files(), file=out)
        return 1

    async def run(path: Path) -> FileResult:
        try:
            source = path.read_text(encoding="utf-8")
        except OSError as exc:
            return FileResult(str(path), error=f"IOError: {exc}")
        return await run_test_source(source, str(path))

    return await _report(files, run, out)


def no_test_files() -> str:
    return t(
        "テストファイルが見つかりません。名前が _test.pop で終わるファイルを作るか、ファイルを指定してください。",
        "No test files found. Create a file whose name ends with _test.pop, or name a file.",
    )


def collect_virtual_test_files(targets: list[str], files: dict[str, str]) -> list[str] | str:
    """Playground 版の collect_test_files。見つからないパスがあれば、そのパスを返す。"""
    import posixpath

    names = sorted(name for name, source in files.items() if isinstance(source, str))
    found: list[str] = []
    for target in targets or ["."]:
        key = posixpath.normpath(target.lstrip("/"))
        if key in files:
            found.append(key)
            continue
        prefix = "" if key == "." else key + "/"
        inside = [name for name in names if name.startswith(prefix)]
        if not inside:
            return target
        found.extend(
            name for name in inside
            if name.endswith(TEST_FILE_SUFFIXES)
            and not any(part.startswith(".") for part in name[len(prefix):].split("/"))
        )
    return found


async def run_virtual_test_paths(targets: list[str], files: dict[str, str], out=None) -> int:
    """Playground の `popcorn test`。ディスクの代わりに files（パス -> 中身）から読む。"""
    out = out or sys.stdout
    found = collect_virtual_test_files(targets, files)
    if isinstance(found, str):
        print(t(f"IOError: '{found}' というファイルもフォルダーもありません", f"IOError: no file or folder named '{found}'"), file=out)
        return 1
    if not found:
        print(no_test_files(), file=out)
        return 1

    async def run(path: str) -> FileResult:
        source = files[path]
        if not isinstance(source, str) or source.startswith("data:"):
            return FileResult(path, error=t("IOError: テキストのファイルではありません", "IOError: not a text file"))
        return await run_test_source(source, path, files=files)

    return await _report(found, run, out)


async def _report(paths, run, out) -> int:
    results = []
    for index, path in enumerate(paths):
        result = await run(path)
        results.append(result)
        if index:
            print(file=out)
        print(format_file_result(result), file=out)

    print(file=out)
    print(format_summary(results), file=out)
    total = sum(len(result.cases) for result in results)
    return 0 if total and all(result.ok for result in results) else 1


async def run_tests_after_program(evaluator: Evaluator, source: str, path: str | None) -> dict | None:
    """Playground の実行ボタン用。`*_test.pop` を実行したあと、続けてテストして、報告を表示する。

    名前が `_test.pop` で終わらないファイルでは、`popcorn ファイル名` と同じく、テスト関数を呼ばない
    （`TestScore` のような、テストではない関数を、名前だけで呼んでしまわないため）。

    テストのファイルでないときと、テスト関数がないときは None。あれば {"passed": …, "total": …, "error": …} を返す
    （すべて成功なら error は None）。
    """
    if path is None or not path.endswith(TEST_FILE_SUFFIXES):
        return None
    tokens = Lexer(source).tokenize()
    program = Parser(tokens).parse()
    if not find_test_functions(program):
        return None
    result = FileResult(t("テスト", "Tests"))
    result.tap_lines = [tok.line for tok in tokens if tok.type == "STREAM_OP" and tok.value == ">?>"]
    result.cases = await run_defined_tests(evaluator, program)
    print()
    print(format_file_result(result))
    print(format_summary([result]))
    total = len(result.cases)
    passed = result.count(PASSED)
    error = None
    if passed != total:
        error = t(
            f"AssertionError: テストが {total - passed} 件、成功しませんでした（{total} 件中 {passed} 件成功）",
            f"AssertionError: {total - passed} test{'s' if total - passed != 1 else ''} did not pass ({passed} of {total} passed)",
        )
    return {"passed": passed, "total": total, "error": error}
