"""Flask web application for browsing and tweeting BigQuery release notes."""

from __future__ import annotations

import os
from flask import Flask, jsonify, render_template

from feed_parser import FEED_URL, get_release_notes

app = Flask(__name__)


@app.route("/")
def index():
    """Serve the main single-page BigQuery Release Notes viewer."""
    return render_template("index.html", feed_url=FEED_URL)


@app.route("/api/release-notes")
def api_release_notes():
    """Fetch and return the latest parsed BigQuery release notes as JSON."""
    try:
        payload = get_release_notes()
    except (RuntimeError, ValueError) as exc:
        response = jsonify({"error": str(exc)})
        response.status_code = 502
        response.headers["Cache-Control"] = "no-store"
        return response

    response = jsonify(payload)
    response.headers["Cache-Control"] = "no-store"
    return response


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    debug = os.environ.get("FLASK_DEBUG", "1") == "1"
    app.run(host="127.0.0.1", port=port, debug=debug)
