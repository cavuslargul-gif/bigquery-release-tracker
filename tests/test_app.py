"""Unit and integration tests for the BigQuery Release Notes Flask app."""

from __future__ import annotations

import unittest
from unittest.mock import patch

import app as flask_app
from feed_parser import parse_feed_xml

SAMPLE_FEED_XML = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>BigQuery - Release notes</title>
  <updated>2026-12-10T00:00:00-08:00</updated>
  <entry>
    <title>December 10, 2026</title>
    <id>tag:google.com,2016:bigquery-release-notes#December_10_2026</id>
    <updated>2026-12-10T00:00:00-08:00</updated>
    <link rel="alternate" href="https://docs.cloud.google.com/bigquery/docs/release-notes#December_10_2026"/>
    <content type="html"><![CDATA[<h3>Feature</h3>
<p>Iceberg V3 tables support <code>GEOGRAPHY</code> columns. See <a href="https://docs.cloud.google.com/lakehouse/docs/geography">Geography docs</a>.</p>
<script>alert('xss')</script>
<h3>Security</h3>
<p>Fixed a vulnerability. See <a href="javascript:alert(1)">bad link</a> and <a href="/bigquery/docs/security">Security bulletin</a>.</p>
]]></content>
  </entry>
</feed>
"""


class FeedParserTests(unittest.TestCase):
    def test_splits_multiple_updates_and_sanitizes_html(self) -> None:
        parsed = parse_feed_xml(SAMPLE_FEED_XML)

        self.assertEqual(parsed["feed_title"], "BigQuery - Release notes")
        self.assertEqual(parsed["total_dates"], 1)
        self.assertEqual(parsed["total_updates"], 2)
        self.assertEqual(len(parsed["releases"]), 1)

        updates = parsed["releases"][0]["updates"]
        self.assertEqual(updates[0]["category"], "Feature")
        self.assertEqual(updates[1]["category"], "Security")

        # Verify script tag is stripped and safe link gets target=_blank
        self.assertNotIn("<script", updates[0]["html"])
        self.assertNotIn("alert('xss')", updates[0]["html"])
        self.assertIn('target="_blank"', updates[0]["html"])
        self.assertIn("<code>GEOGRAPHY</code>", updates[0]["html"])

        # Verify javascript: href is dropped while relative path is expanded
        self.assertNotIn("javascript:", updates[1]["html"])
        self.assertIn(
            "https://docs.cloud.google.com/bigquery/docs/security",
            updates[1]["html"],
        )
        self.assertEqual(
            updates[1]["links"],
            [
                {
                    "text": "Security bulletin",
                    "url": "https://docs.cloud.google.com/bigquery/docs/security",
                }
            ],
        )

    def test_invalid_xml_raises_value_error(self) -> None:
        with self.assertRaises(ValueError):
            parse_feed_xml("<feed><unclosed>")


class FlaskRoutesTests(unittest.TestCase):
    def setUp(self) -> None:
        flask_app.app.config["TESTING"] = True
        self.client = flask_app.app.test_client()

    def test_index_renders_html_with_refresh_and_tweet_ui(self) -> None:
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        body = response.get_data(as_text=True)
        self.assertIn("BigQuery Release Notes", body)
        self.assertIn('id="refresh-btn"', body)
        self.assertIn('id="tweet-now-btn"', body)

    @patch("app.get_release_notes")
    def test_api_release_notes_success(self, mock_get) -> None:
        mock_get.return_value = parse_feed_xml(SAMPLE_FEED_XML)
        response = self.client.get("/api/release-notes")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers.get("Cache-Control"), "no-store")
        data = response.get_json()
        self.assertEqual(data["total_updates"], 2)
        self.assertEqual(data["releases"][0]["date"], "December 10, 2026")

    @patch("app.get_release_notes", side_effect=RuntimeError("Upstream unavailable"))
    def test_api_release_notes_error_returns_502(self, _mock_get) -> None:
        response = self.client.get("/api/release-notes")
        self.assertEqual(response.status_code, 502)
        data = response.get_json()
        self.assertIn("Upstream unavailable", data["error"])


if __name__ == "__main__":
    unittest.main()
