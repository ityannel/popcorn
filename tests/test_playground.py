from pathlib import Path
from zipfile import ZipFile

from popcorn_lang.version import DISPLAY_VERSION
from tools.build_playground_runtime import build_archive


ROOT = Path(__file__).resolve().parents[1]


def test_release_identity_is_visible_to_the_playground():
    assert DISPLAY_VERSION == "PopCorn 1"
    assert DISPLAY_VERSION in (ROOT / "popcorn_specification.md").read_text(
        encoding="utf-8"
    )


def test_playground_runtime_archive_contains_every_python_module(tmp_path):
    output = tmp_path / "popcorn-runtime.zip"
    build_archive(output)
    expected = {
        path.relative_to(ROOT).as_posix()
        for path in (ROOT / "popcorn_lang").rglob("*.py")
    }
    with ZipFile(output) as archive:
        assert set(archive.namelist()) == expected


def test_playground_uses_the_current_runtime_and_specification():
    worker = (ROOT / "playground-worker.js").read_text(encoding="utf-8")
    application = (ROOT / "playground.js").read_text(encoding="utf-8")
    assert "popcorn-runtime.zip" in worker
    assert 'cache: "no-store"' in worker
    assert "popcorn_specification.md" in application
    assert 'cache: "no-store"' in application
    assert "handleLessonResult" in application
    assert '"lessons": public_lessons()' in worker
    assert '"gallery": public_gallery()' in worker
    assert "friendlySpecificationExamples" in application


def test_playground_worker_loads_every_python_module_without_the_archive():
    # popcorn-runtime.zip がないとき（ソースのまま配信）に読むファイルの一覧
    worker = (ROOT / "playground-worker.js").read_text(encoding="utf-8")
    for path in (ROOT / "popcorn_lang").glob("*.py"):
        if path.name in {"__main__.py"}:
            continue
        assert f'"{path.name}"' in worker, path.name


def test_playground_runs_with_every_file_for_use():
    worker = (ROOT / "playground-worker.js").read_text(encoding="utf-8")
    application = (ROOT / "playground.js").read_text(encoding="utf-8")
    assert "files: runFiles" in application
    assert "path=__popcorn_path" in worker
    assert "files=json.loads(__popcorn_files)" in worker


def test_playground_shows_images_instead_of_editing_their_bytes():
    application = (ROOT / "playground.js").read_text(encoding="utf-8")
    page = (ROOT / "playground" / "index.html").read_text(encoding="utf-8")
    icons = (ROOT / "popcorn-icons.js").read_text(encoding="utf-8")
    # 画像はテキストとして読まず、data URL で持つ
    assert "files[path] = await file.text();" not in application
    assert "bytesToDataUrl" in application
    for extension in ("png", "jpg", "gif", "webp", "svg"):
        assert f"{extension}:" in application
    # 画像やバイナリを開いている間は、エディターの中身をそのファイルへ書き戻さない
    assert "files[activeFile] !== undefined) files[activeFile] = getSource()" not in application
    assert "editorOwnsFile()" in application
    assert 'id="mediaView"' in page
    assert "image/*" in page
    assert '"file-media"' in icons and '"file-binary"' in icons


def test_playground_can_edit_images_with_undo():
    application = (ROOT / "playground.js").read_text(encoding="utf-8")
    icons = (ROOT / "popcorn-icons.js").read_text(encoding="utf-8")
    for action in ("rotate-left", "rotate-right", "flip-h", "flip-v", "crop", "resize", "convert", "undo", "redo"):
        assert f'button("{action}"' in application, action
    for name in ("crop", "resize", "mirror", "refresh", "discard", "redo", "export"):
        assert f'"{name}": [' in icons, name
    # 編集した画像も、取り込みと同じ大きさの上限で保存する
    assert "function storeImage" in application
    assert "MAX_BINARY_BYTES" in application.split("function storeImage", 1)[1].split("\n  }\n", 1)[0]
