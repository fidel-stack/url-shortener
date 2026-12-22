"""Glue between the live demo page and the real Flask app.

The demo page (docs/index.html) runs Python in the browser with Pyodide,
downloads the project's own app/ package, and loads this file. Every request
the page makes goes through Flask's test client, so the validation, short-code
generation, SQLite storage, redirects and click counting are exactly the code
in app/, not a copy.

This file is also imported by tests/test_demo_bridge.py with normal CPython.
"""

import json
import sqlite3

from app import create_app

_app = None
_client = None
_db_path = None


def start(db_path: str) -> None:
    """Build the app on the given SQLite file and keep a test client."""
    global _app, _client, _db_path
    _db_path = db_path
    _app = create_app(database=db_path)
    _client = _app.test_client()


def call(method: str, path: str, body: str | None = None) -> str:
    """Send one request to the app and return the response as JSON text.

    ``body`` is sent as-is with a JSON content type, so the page can also
    send malformed JSON and see how the API answers.
    """
    if _client is None:
        raise RuntimeError("start() has not been called")
    kwargs = {"method": method}
    if body is not None:
        kwargs["data"] = body
        kwargs["content_type"] = "application/json"
    resp = _client.open(path, **kwargs)
    return json.dumps(
        {
            "status": resp.status_code,
            "location": resp.headers.get("Location"),
            "body": resp.get_data(as_text=True),
        }
    )


def list_links(limit: int = 50) -> str:
    """Return the newest stored links (code, url, clicks) as JSON text.

    The API has no "list" endpoint, so the demo reads the table directly.
    """
    conn = sqlite3.connect(_db_path)
    try:
        rows = conn.execute(
            "SELECT code, url, clicks FROM urls ORDER BY rowid DESC LIMIT ?",
            (limit,),
        ).fetchall()
    finally:
        conn.close()
    return json.dumps([{"code": c, "url": u, "clicks": n} for c, u, n in rows])


def clear_links() -> None:
    """Delete every stored link (the demo's "Clear" button)."""
    conn = sqlite3.connect(_db_path)
    try:
        conn.execute("DELETE FROM urls")
        conn.commit()
    finally:
        conn.close()
