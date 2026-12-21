"""Playground のコマンドライン。`popcorn` コマンドと同じ使い方で、ブラウザの中のファイルを動かす。

    popcorn main.pop a b c        main.pop を実行する（Args は ["a", "b", "c"]）
    popcorn test [ファイルかフォルダー]   テストを実行する
    popcorn --ast main.pop        構文木を JSON で出す
    popcorn --migrate main.pop    古い { } ブロックを : と字下げに書きかえる
    popcorn --version / --help
    popcorn                       REPL を始める

ディスクの代わりに files（パス -> 中身の辞書）を読み書きする。
"""

from __future__ import annotations

import posixpath

from .cli import ReplSession, build_parser, build_test_parser, evaluate, format_error, get_ast_json
from .lexer import LexerError
from .migrate import MigrationError, migrate_braces
from .parser import ParseError
from .evaluator import EvaluatorError, PopCornError
from .i18n import t
from .testing import run_virtual_test_paths


def normalize_path(path: str, cwd: str = "") -> str:
    """ターミナルのいまのフォルダー（cwd）から見たパスを，Playground のパスにする。"""
    text = str(path)
    joined = text.lstrip("/") if text.startswith("/") else posixpath.join(cwd, text)
    parts: list[str] = []
    for part in joined.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if parts:
                parts.pop()
        else:
            parts.append(part)
    return "/".join(parts) or "."


def _parse(parser, argv: list[str]):
    """argparse は、まちがいや --help のときに終了しようとする。そのときは終了コードを返す。"""
    try:
        return parser.parse_args(argv), None
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else (0 if exc.code is None else 1)
        return None, code


async def run_command(argv: list[str], files: dict[str, str], cwd: str = "") -> dict:
    """`popcorn` に続く引数（argv）を実行する。

    返す辞書:
      code   終了コード（0 なら成功）
      error  実行中のエラー（format_error の形。表示は Playground が日本語にする）
      files  書きかえたファイル（--migrate）
      repl   True なら REPL を始める
    """
    argv = [str(item) for item in argv]
    cwd = normalize_path(cwd).strip(".")
    if argv and argv[0] == "test" and normalize_path("test", cwd) not in files:
        options, code = _parse(build_test_parser(), argv[1:])
        if options is None:
            return {"code": code}
        targets = [normalize_path(str(path), cwd) for path in options.paths] or [cwd or "."]
        return {"code": await run_virtual_test_paths(targets, files)}

    options, code = _parse(build_parser(), argv)
    if options is None:
        return {"code": code}
    if options.file is None:
        return {"code": 0, "repl": True}

    path = normalize_path(options.file.as_posix(), cwd)
    source = files.get(path)
    if not isinstance(source, str):
        return {"code": 1, "error": f"IOError: [Errno 2] No such file or directory: '{options.file}'"}
    if source.startswith("data:"):
        return {"code": 1, "error": t(f"IOError: '{path}' はテキストのファイルではありません", f"IOError: '{path}' is not a text file")}

    try:
        if options.migrate:
            migrated = migrate_braces(source)
            if migrated == source:
                print(f"{path}: no '{{ }}' blocks to rewrite")
                return {"code": 0}
            print(f"{path}: rewrote '{{ }}' blocks to ':' and indentation")
            return {"code": 0, "files": {path: migrated}}
        if options.ast:
            print(get_ast_json(source))
            return {"code": 0}
        await evaluate(source, args=options.args, path=path, files=files)
        return {"code": 0}
    except MigrationError as exc:
        return {"code": 1, "error": f"SyntaxError: {exc}"}
    except (OSError, LexerError, ParseError, PopCornError, EvaluatorError) as exc:
        return {"code": 1, "error": format_error(exc)}
    except Exception as exc:  # Playground では、Python の思わぬエラーも表示して終える
        return {"code": 1, "error": format_error(exc)}


class PlaygroundRepl(ReplSession):
    """Playground の REPL。1 行ずつ受け取り、書き終わった文を実行する。"""

    async def feed_line(self, line: str, files: dict[str, str], *, cancel: bool = False) -> dict:
        if line.strip() in {":quit", "exit"}:  # 書きかけの文があっても終われる
            self.buffer.clear()
            return {"quit": True}
        if cancel:  # Ctrl+C：書きかけの文を捨てる
            self.buffer.clear()
            return {"prompt": self.prompt}
        source = self.feed(line)
        if source is not None:
            await self.run(source, files=files)
        return {"prompt": self.prompt}
