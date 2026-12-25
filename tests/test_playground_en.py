"""英語版の Playground（/en/playground/）。

- en/playground/index.html は、tools/build_en_playground.py が playground/index.html から作る。手で直さない。
- 実行環境が自分で書く日本語のメッセージは、popcorn_lang/i18n.py で英語にもなる。
"""

import asyncio
import re
from pathlib import Path

import pytest

from popcorn_lang import i18n
from popcorn_lang.cli import evaluate
from popcorn_lang.playground_cli import run_command
from popcorn_lang.evaluator import PopCornError
from tools.build_en_playground import OUTPUT, SOURCE, build

ROOT = Path(__file__).resolve().parents[1]
JAPANESE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")


@pytest.fixture
def english():
    i18n.set_language("en")
    yield
    i18n.set_language("ja")


def test_english_playground_is_up_to_date():
    assert OUTPUT.read_text(encoding="utf-8") == build(SOURCE.read_text(encoding="utf-8")), (
        "Run: python tools/build_en_playground.py"
    )


def test_english_playground_loads_assets_from_the_site_root():
    page = OUTPUT.read_text(encoding="utf-8")
    assert '<html lang="en"' in page
    assert '<script src="../../playground.js"></script>' in page
    assert '<link rel="canonical" href="https://popcorn.itya.site/en/playground/">' in page
    assert 'src="../playground.js"' not in page


def test_playground_scripts_choose_the_language_from_the_page():
    for name in ("playground.js", "playground-shell.js"):
        script = (ROOT / name).read_text(encoding="utf-8")
        assert 'const EN = document.documentElement.lang === "en";' in script
    assert 'playground-worker.js${EN ? "?lang=en" : ""}' in (ROOT / "playground.js").read_text(encoding="utf-8")


def test_expect_failure_is_english(english):
    with pytest.raises(PopCornError) as caught:
        asyncio.run(evaluate('"3" >> Expect(3).'))
    message = caught.value.message
    assert "The actual value is not the expected value." in message
    assert "hint: The types differ" in message
    assert not JAPANESE.search(message)


def test_expect_failure_stays_japanese_by_default():
    with pytest.raises(PopCornError) as caught:
        asyncio.run(evaluate('"3" >> Expect(3).'))
    assert "期待した値と、実際の値がちがいます。" in caught.value.message


def test_removed_test_command_is_explained_in_english(english, capsys):
    assert asyncio.run(run_command(["test"], {})) == {"code": 2}
    out = capsys.readouterr().out
    assert "has been removed" in out and not JAPANESE.search(out)
