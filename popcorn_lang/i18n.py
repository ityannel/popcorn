"""PopCorn が自分で書く日本語のメッセージを、英語でも出せるようにする。

ふだんは日本語。英語版の Playground は `set_language("en")` を呼ぶ。
コマンドラインでは、環境変数 `POPCORN_LANG=en` で英語になる。
"""

from __future__ import annotations

import os

LANG = "en" if os.environ.get("POPCORN_LANG", "").lower().startswith("en") else "ja"


def set_language(lang: str) -> None:
    global LANG
    LANG = "en" if str(lang).lower().startswith("en") else "ja"


def t(ja: str, en: str) -> str:
    """いまの言語の方を返す。"""
    return en if LANG == "en" else ja
