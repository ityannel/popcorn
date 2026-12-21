"""Build the English Playground (en/playground/index.html) from playground/index.html.

The Japanese page is the source. This script rewrites asset paths for the
/en/playground/ folder and replaces the Japanese texts with English, so both
pages keep the same structure. Run it after editing playground/index.html:

    python tools/build_en_playground.py

The words used inside the scripts live in playground.js and playground-shell.js
(``L(ja, en)``), the English samples in popcorn_lang/gallery.py (GALLERY_EN),
and the interpreter's own Japanese messages go through popcorn_lang/i18n.py.
The robot tutor (lesson panel) is hidden and stays Japanese.
"""

from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "playground" / "index.html"
OUTPUT = ROOT / "en" / "playground" / "index.html"

PATHS = [
    ('<html lang="ja"', '<html lang="en"'),
    ('href="../', 'href="../../'),
    ('src="../', 'src="../../'),
    (
        '<link rel="canonical" href="https://popcorn.itya.site/playground/">',
        '<link rel="canonical" href="https://popcorn.itya.site/en/playground/">',
    ),
    (
        '<meta property="og:url" content="https://popcorn.itya.site/playground/">',
        '<meta property="og:url" content="https://popcorn.itya.site/en/playground/">\n  <meta property="og:locale" content="en_US">',
    ),
    # The Japanese Playground on GitHub Pages moves to the Japanese page.
    ('new URL("https://popcorn.itya.site/playground/")', 'new URL("https://popcorn.itya.site/en/playground/")'),
]

# Texts are replaced only where they stand alone: between > and <, or as a
# whole attribute value. Longer texts are replaced first.
TEXT = {
    # head
    "PopCorn をブラウザで試せる公式 Playground": "The official PopCorn Playground: try PopCorn in your browser",
    "小さく、読みやすく、ポップする言語。ブラウザですぐに試せます。": "A small, readable language that pops. Try it right in your browser.",
    # header
    "エディターへ移動": "Skip to the editor",
    "PopCorn のサイトへ": "To the PopCorn site",
    "メニュー": "Menu",
    "ファイル": "File",
    "編集": "Edit",
    "表示": "View",
    "実行": "Run",
    "ヘルプ": "Help",
    "ファイルとコマンドを探す": "Search files and commands",
    "サイドバー（Ctrl+B）": "Sidebar (Ctrl+B)",
    "サイドバーの表示を切り替える": "Toggle the sidebar",
    "パネル（Ctrl+J）": "Panel (Ctrl+J)",
    "パネルの表示を切り替える": "Toggle the panel",
    # activity bar
    "ツール": "Tools",
    "エクスプローラー（Ctrl+Shift+E）": "Explorer (Ctrl+Shift+E)",
    "エクスプローラー": "Explorer",
    "サンプル": "Samples",
    "ロボット君": "Robot",
    "PopCorn のサイト": "The PopCorn site",
    "設定": "Settings",
    "レッスン、サンプル、リファレンス": "Lessons, samples and reference",
    # explorer
    "新しいファイル": "New File",
    "新しいフォルダー": "New Folder",
    "アップロード": "Upload",
    "ダウンロード": "Download",
    "フォルダーをすべて閉じる": "Collapse All Folders",
    "名前の変更（F2）": "Rename (F2)",
    "名前の変更": "Rename",
    "削除（Delete）": "Delete (Delete)",
    "削除": "Delete",
    "コード例を検索": "Search the examples",
    "検索": "Search",
    "仕様書から読み込み中…": "Loading…",
    # editor
    "サイドバーの幅を変更": "Resize the sidebar",
    "コードエディター": "Code editor",
    "その他の操作": "More actions",
    "その他": "More",
    " 整形": " Format",
    " コピー": " Copy",
    " 保存": " Save",
    " 読み込む": " Open",
    " 共有": " Share",
    "画面レイアウト": "Layout",
    "集中": "Focus",
    "試す": "Try",
    " 文字を小さく": " Zoom Out",
    " 文字を大きく": " Zoom In",
    " テーマを選ぶ": " Color Theme",
    "タブをすべて閉じる": "Close all tabs",
    "停止": "Stop",
    "実行（Ctrl+Enter）": "Run (Ctrl+Enter)",
    "場所": "Location",
    "PopCorn コード": "PopCorn code",
    "仕様書": "Specification",
    "ファイルの表示": "File viewer",
    # result panel
    "パネルの高さを変更": "Resize the panel",
    "実行結果": "Result",
    "結果棚を広げる": "Expand the panel",
    "結果棚を閉じる": "Close the panel",
    "出力": "Output",
    "\n            問題 ": "\n            Problems ",
    "構文木": "Syntax tree",
    "ターミナル": "Terminal",
    "コマンド": "Command",
    "popcorn main.pop 引数…": "popcorn main.pop args…",
    "コピー": "Copy",
    "表示内容をコピー": "Copy the output",
    "パネルを広げる": "Maximize the panel",
    "パネルを閉じる": "Close the panel",
    "実行結果はここに表示されます。": "Your program's output appears here.",
    "構文上の問題はありません。": "No syntax problems.",
    "実行後に構文木を表示します。": "The syntax tree appears after a run.",
    "入力": "Input",
    "入力を送信": "Send the input",
    "Enterで送信": "Press Enter to send",
    # status bar
    "状態": "Status",
    "問題を見る": "Show problems",
    "待機中": "Idle",
    "行へ移動": "Go to line",
    "行 1, 列 1": "Ln 1, Col 1",
    "0 文字": "0 chars",
    "自動保存": "Auto-save",
    "テーマを選ぶ": "Color Theme",
    # mobile dock
    "作業画面": "Workspace",
    "コード": "Code",
    "結果": "Result",
}

LESSON_PANEL = re.compile(r'<section id="lessonPanel".*?\n      </section>\n', re.S)
JAPANESE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uff01-\uff5e]")


def build(source: str) -> str:
    html = source
    for old, new in PATHS:
        if old not in html:
            raise SystemExit(f"Path not found in {SOURCE.name}: {old}")
        html = html.replace(old, new)

    # Keep the hidden lesson panel as it is.
    lesson = LESSON_PANEL.search(html)
    placeholder = "\0LESSON\0"
    if lesson:
        html = html[: lesson.start()] + placeholder + html[lesson.end():]

    for ja in sorted(TEXT, key=len, reverse=True):
        en = TEXT[ja]
        if ja.startswith((" ", "\n")):
            pattern = re.compile(r"(?<=>)" + re.escape(ja) + r"(?=<)|" + re.escape(ja) + r"(?=<)")
        else:
            pattern = re.compile(r'(?<=[">])' + re.escape(ja) + r'(?=["<])')
        html, count = pattern.subn(en, html)
        if not count:
            raise SystemExit(f"Text not found in {SOURCE.name}: {ja!r}")

    left = sorted({line.strip() for line in html.splitlines() if JAPANESE.search(line)})
    if left:
        raise SystemExit("Japanese text left in the English page:\n  " + "\n  ".join(left))
    if lesson:
        html = html.replace(placeholder, lesson.group(0))
    return html


def main() -> None:
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(build(SOURCE.read_text(encoding="utf-8")), encoding="utf-8")
    print(f"Wrote {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
