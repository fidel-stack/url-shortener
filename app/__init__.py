"""Application factory for the URL shortener API."""

import os

from flask import Flask, jsonify

# Largest request body accepted. A valid /shorten body is about 2 KB (the URL
# cap is 2048 characters), so this leaves plenty of room while stopping huge
# bodies before they are read and parsed. Larger bodies get a JSON 413.
MAX_BODY_BYTES = 16 * 1024

from .db import init_db
from .routes import bp as shortener_bp


def create_app(database: str | None = None) -> Flask:
    """Build a configured app instance.

    ``database`` overrides the SQLite path (tests pass a tmp file);
    otherwise ``URLSHORT_DB`` or ``shortener.db`` is used.
    """
    app = Flask(__name__)
    app.config["DATABASE"] = database or os.environ.get("URLSHORT_DB") or "shortener.db"
    app.config["MAX_CONTENT_LENGTH"] = MAX_BODY_BYTES

    if app.config["DATABASE"] == ":memory:":
        # Every request opens its own connection, and each new ":memory:"
        # connection is a brand-new empty database, so the schema would be
        # missing on every request. Fail at startup with a clear message.
        raise ValueError(
            "':memory:' is not supported as the database; use a file path "
            "(for tests, a file in a temporary directory)"
        )

    init_db(app.config["DATABASE"])
    # The blueprint installs app-wide 404/405/413/500 JSON handlers via
    # bp.app_errorhandler, so routing-level errors are JSON too.
    app.register_blueprint(shortener_bp)

    @app.get("/health")
    def health():
        return jsonify({"status": "ok"})

    return app
