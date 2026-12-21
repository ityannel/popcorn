import asyncio

from popcorn_lang.cli import evaluate, parse_source
from popcorn_lang.gallery import GALLERY, public_gallery


def test_gallery_names_are_unique_and_consistent():
    titles = [example["title"] for example in GALLERY]
    assert len(titles) == len(set(titles))
    assert all("｜" in title for title in titles)


def test_every_gallery_program_parses():
    for example in GALLERY:
        parse_source(example["code"])


def test_non_interactive_gallery_programs_run():
    for example in GALLERY:
        if not example["interactive"]:
            asyncio.run(evaluate(example["code"]))


def test_public_gallery_is_json_safe_shape():
    gallery = public_gallery()
    assert len(gallery) == len(GALLERY)
    assert all(
        {"id", "category", "title", "description", "interactive", "code"}
        <= example.keys()
        for example in gallery
    )


JAPANESE = __import__("re").compile(r"[\u3040-\u30ff\u3400-\u9fff\uff01-\uff5e]")


def test_every_gallery_example_has_english_texts():
    english = public_gallery("en")
    assert [example["id"] for example in english] == [example["id"] for example in GALLERY]
    for example in english:
        label, _, title = example["title"].partition("｜")
        assert title, example["id"]
        for text in (label, title, example["category"], example["description"], example["code"]):
            assert not JAPANESE.search(text), (example["id"], text)


def test_english_gallery_programs_parse_and_run():
    for example in public_gallery("en"):
        parse_source(example["code"])
        if not example["interactive"]:
            asyncio.run(evaluate(example["code"]))
