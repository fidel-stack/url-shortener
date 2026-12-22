"""Tests for docs/bridge.py, the glue the GitHub Pages demo runs in Pyodide."""

import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"


@pytest.fixture
def bridge(tmp_path):
    spec = importlib.util.spec_from_file_location("demo_bridge", DOCS / "bridge.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.start(str(tmp_path / "demo.db"))
    return module


def call(bridge, method, path, body=None):
    return json.loads(bridge.call(method, path, body))


def test_call_before_start_fails():
    spec = importlib.util.spec_from_file_location("fresh_bridge", DOCS / "bridge.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    with pytest.raises(RuntimeError):
        module.call("GET", "/health")


def test_shorten_redirect_and_stats(bridge):
    url = "https://example.com/a?b=1"
    created = call(bridge, "POST", "/shorten", json.dumps({"url": url}))
    assert created["status"] == 201
    code = json.loads(created["body"])["code"]

    again = call(bridge, "POST", "/shorten", json.dumps({"url": url}))
    assert again["status"] == 200
    assert json.loads(again["body"])["code"] == code

    hop = call(bridge, "GET", f"/{code}")
    assert hop["status"] == 302
    assert hop["location"] == url

    stats = call(bridge, "GET", f"/stats/{code}")
    assert json.loads(stats["body"]) == {"code": code, "url": url, "clicks": 1}


def test_api_errors_pass_through(bridge):
    bad_scheme = call(bridge, "POST", "/shorten", json.dumps({"url": "javascript:alert(1)"}))
    assert bad_scheme["status"] == 400
    assert json.loads(bad_scheme["body"]) == {"error": "url scheme must be http or https"}

    malformed = call(bridge, "POST", "/shorten", "{not json")
    assert malformed["status"] == 400

    missing = call(bridge, "GET", "/stats/nosuch1")
    assert missing["status"] == 404
    assert missing["location"] is None


def test_list_and_clear_links(bridge):
    assert json.loads(bridge.list_links()) == []
    for path in ("first", "second"):
        call(bridge, "POST", "/shorten", json.dumps({"url": f"https://example.com/{path}"}))
    links = json.loads(bridge.list_links())
    assert [link["url"] for link in links] == [
        "https://example.com/second",
        "https://example.com/first",
    ]
    assert all(link["clicks"] == 0 for link in links)

    bridge.clear_links()
    assert json.loads(bridge.list_links()) == []


def test_links_survive_a_restart(bridge, tmp_path):
    code = json.loads(
        call(bridge, "POST", "/shorten", json.dumps({"url": "https://example.com/x"}))["body"]
    )["code"]
    bridge.start(str(tmp_path / "demo.db"))
    assert call(bridge, "GET", f"/stats/{code}")["status"] == 200


def test_demo_page_never_uses_innerhtml():
    """The demo renders API data; it must only use textContent/createElement."""
    for name in ("index.html", "demo.js"):
        text = (DOCS / name).read_text(encoding="utf-8")
        assert "innerHTML" not in text, name
        assert "insertAdjacentHTML" not in text, name
        assert "document.write" not in text, name
