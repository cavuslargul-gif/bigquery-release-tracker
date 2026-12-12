"""Fetch and parse the Google Cloud BigQuery release notes Atom feed."""

from __future__ import annotations

from datetime import datetime, timezone
from html import escape
from html.parser import HTMLParser
import re
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

FEED_URL = "https://docs.cloud.google.com/feeds/bigquery-release-notes.xml"
ATOM_NS = {"atom": "http://www.w3.org/2005/Atom"}

ALLOWED_TAGS = {
    "p",
    "br",
    "ul",
    "ol",
    "li",
    "code",
    "pre",
    "strong",
    "b",
    "em",
    "i",
    "a",
    "span",
    "h4",
    "h5",
    "h6",
    "blockquote",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
}
VOID_TAGS = {"br"}
SKIP_CONTENT_TAGS = {"script", "style", "iframe", "object", "embed"}


class _SafeHTMLSanitizer(HTMLParser):
    """Sanitize release note HTML and extract plain text and links."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._html_parts: list[str] = []
        self._text_parts: list[str] = []
        self._links: list[dict[str, str]] = []
        self._current_link_url: str | None = None
        self._current_link_text: list[str] = []
        self._skip_depth = 0
        self._open_tags: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_lower = tag.lower()
        if tag_lower in SKIP_CONTENT_TAGS:
            self._skip_depth += 1
            return
        if self._skip_depth > 0:
            return

        if tag_lower in {"p", "li", "br", "tr", "h4", "h5", "h6", "blockquote"}:
            self._text_parts.append(" ")

        if tag_lower not in ALLOWED_TAGS:
            return

        attr_str = ""
        if tag_lower == "a":
            href = ""
            for name, value in attrs:
                if name.lower() == "href" and value:
                    candidate = value.strip()
                    if candidate.startswith(("https://", "http://")):
                        href = candidate
                    elif candidate.startswith("/"):
                        href = f"https://docs.cloud.google.com{candidate}"
                    break
            if href:
                safe_href = escape(href, quote=True)
                attr_str = (
                    f' href="{safe_href}" target="_blank" rel="noopener noreferrer"'
                )
                self._current_link_url = href
                self._current_link_text = []

        self._html_parts.append(f"<{tag_lower}{attr_str}>")
        if tag_lower not in VOID_TAGS:
            self._open_tags.append(tag_lower)

    def handle_endtag(self, tag: str) -> None:
        tag_lower = tag.lower()
        if tag_lower in SKIP_CONTENT_TAGS:
            if self._skip_depth > 0:
                self._skip_depth -= 1
            return
        if self._skip_depth > 0:
            return

        if tag_lower == "a" and self._current_link_url is not None:
            link_text = _normalize_whitespace("".join(self._current_link_text))
            self._links.append(
                {"text": link_text or self._current_link_url, "url": self._current_link_url}
            )
            self._current_link_url = None
            self._current_link_text = []

        if tag_lower in {"p", "li", "tr", "h4", "h5", "h6", "blockquote"}:
            self._text_parts.append(" ")

        if tag_lower in ALLOWED_TAGS and tag_lower not in VOID_TAGS:
            if tag_lower in self._open_tags:
                while self._open_tags:
                    popped = self._open_tags.pop()
                    self._html_parts.append(f"</{popped}>")
                    if popped == tag_lower:
                        break

    def handle_data(self, data: str) -> None:
        if self._skip_depth > 0:
            return
        self._html_parts.append(escape(data))
        self._text_parts.append(data)
        if self._current_link_url is not None:
            self._current_link_text.append(data)

    def get_result(self) -> tuple[str, str, list[dict[str, str]]]:
        while self._open_tags:
            self._html_parts.append(f"</{self._open_tags.pop()}>")
        clean_html = "".join(self._html_parts).strip()
        plain_text = _normalize_whitespace("".join(self._text_parts))
        # Deduplicate links while preserving order
        seen: set[str] = set()
        unique_links: list[dict[str, str]] = []
        for link in self._links:
            if link["url"] not in seen:
                seen.add(link["url"])
                unique_links.append(link)
        return clean_html, plain_text, unique_links


def _normalize_whitespace(text: str) -> str:
    collapsed = re.sub(r"\s+", " ", text).strip()
    # Fix spacing before punctuation produced by tag boundaries
    collapsed = re.sub(r"\s+([.,;:!?])", r"\1", collapsed)
    collapsed = re.sub(r"\(\s+", "(", collapsed)
    collapsed = re.sub(r"\s+\)", ")", collapsed)
    return collapsed


def _extract_first_sentence(text: str, max_len: int = 180) -> str:
    if len(text) <= max_len:
        return text
    match = re.search(r"^(.{40,}?[.!?])(?:\s|$)", text)
    if match and len(match.group(1)) <= max_len:
        return match.group(1)
    cut = text[:max_len].rsplit(" ", 1)[0].rstrip(",;:-")
    return f"{cut}…"


def _split_entry_updates(raw_html: str) -> list[tuple[str, str]]:
    """Split an Atom entry's HTML body into (category, html_fragment) pairs."""
    if not raw_html or not raw_html.strip():
        return []

    heading_pattern = re.compile(r"<h3[^>]*>(.*?)</h3>", re.IGNORECASE | re.DOTALL)
    matches = list(heading_pattern.finditer(raw_html))

    if not matches:
        return [("Update", raw_html.strip())]

    sections: list[tuple[str, str]] = []
    leading = raw_html[: matches[0].start()].strip()
    if leading:
        sections.append(("Update", leading))

    for idx, match in enumerate(matches):
        category_raw = re.sub(r"<[^>]+>", "", match.group(1))
        category = _normalize_whitespace(category_raw) or "Update"
        start = match.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(raw_html)
        body_html = raw_html[start:end].strip()
        if body_html:
            sections.append((category, body_html))

    return sections


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", value).strip("-").lower()
    return slug or "release"


def fetch_feed_xml(url: str = FEED_URL, timeout: int = 15) -> str:
    """Download the raw Atom XML feed."""
    request = Request(
        url,
        headers={
            "User-Agent": "BigQueryReleaseNotesViewer/1.0 (+Flask)",
            "Accept": "application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
        },
    )
    try:
        with urlopen(request, timeout=timeout) as response:
            charset = response.headers.get_content_charset() or "utf-8"
            return response.read().decode(charset, errors="replace")
    except HTTPError as exc:
        raise RuntimeError(
            f"Feed server returned HTTP {exc.code} ({exc.reason})."
        ) from exc
    except URLError as exc:
        raise RuntimeError(
            f"Unable to reach BigQuery release notes feed: {exc.reason}."
        ) from exc
    except TimeoutError as exc:
        raise RuntimeError("Request to BigQuery release notes feed timed out.") from exc


def parse_feed_xml(xml_text: str, source_url: str = FEED_URL) -> dict[str, Any]:
    """Parse Atom XML text into structured releases and individually selectable updates."""
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError as exc:
        raise ValueError(f"Invalid XML received from feed: {exc}") from exc

    feed_title = (root.findtext("atom:title", default="", namespaces=ATOM_NS) or "").strip()
    if not feed_title:
        feed_title = "BigQuery - Release notes"
    feed_updated = (root.findtext("atom:updated", default="", namespaces=ATOM_NS) or "").strip()

    releases: list[dict[str, Any]] = []
    category_counts: dict[str, int] = {}
    total_updates = 0

    for entry_index, entry in enumerate(root.findall("atom:entry", ATOM_NS)):
        date_title = (
            entry.findtext("atom:title", default="", namespaces=ATOM_NS) or ""
        ).strip()
        entry_id = (
            entry.findtext("atom:id", default="", namespaces=ATOM_NS) or f"entry-{entry_index}"
        ).strip()
        entry_updated = (
            entry.findtext("atom:updated", default="", namespaces=ATOM_NS) or ""
        ).strip()

        link_el = entry.find("atom:link[@rel='alternate']", ATOM_NS)
        if link_el is None:
            link_el = entry.find("atom:link", ATOM_NS)
        entry_url = (link_el.attrib.get("href", "") if link_el is not None else "").strip()
        if not entry_url:
            entry_url = "https://docs.cloud.google.com/bigquery/docs/release-notes"

        raw_content = entry.findtext("atom:content", default="", namespaces=ATOM_NS) or ""
        sections = _split_entry_updates(raw_content)

        updates: list[dict[str, Any]] = []
        date_slug = _slugify(date_title or entry_id)

        for idx, (category, section_html) in enumerate(sections):
            sanitizer = _SafeHTMLSanitizer()
            sanitizer.feed(section_html)
            sanitizer.close()
            clean_html, plain_text, links = sanitizer.get_result()
            if not plain_text:
                continue

            update_id = f"{date_slug}-{idx}"
            category_counts[category] = category_counts.get(category, 0) + 1
            total_updates += 1

            updates.append(
                {
                    "id": update_id,
                    "date": date_title or entry_updated[:10],
                    "updated": entry_updated,
                    "category": category,
                    "html": clean_html,
                    "text": plain_text,
                    "snippet": _extract_first_sentence(plain_text),
                    "entry_url": entry_url,
                    "links": links,
                }
            )

        if updates:
            releases.append(
                {
                    "id": entry_id,
                    "date": date_title or entry_updated[:10],
                    "updated": entry_updated,
                    "url": entry_url,
                    "updates": updates,
                }
            )

    sorted_categories = sorted(
        category_counts.items(), key=lambda item: (-item[1], item[0].lower())
    )

    return {
        "feed_title": feed_title,
        "feed_updated": feed_updated,
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "source_url": source_url,
        "total_dates": len(releases),
        "total_updates": total_updates,
        "categories": [
            {"name": name, "count": count} for name, count in sorted_categories
        ],
        "releases": releases,
    }


def get_release_notes(url: str = FEED_URL) -> dict[str, Any]:
    """Fetch and parse the latest BigQuery release notes."""
    xml_text = fetch_feed_xml(url=url)
    return parse_feed_xml(xml_text, source_url=url)
