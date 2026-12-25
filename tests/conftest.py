import pytest


@pytest.fixture(autouse=True)
def interpreter_engine(monkeypatch):
    """手元に popc があっても、テストはインタプリタを確かめる（コンパイラは test_compiled.py）。"""
    monkeypatch.setenv("POPCORN_ENGINE", "interpreter")
