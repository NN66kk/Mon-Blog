"""Editorial reading paths and relationships between public MkDocs pages."""
from __future__ import annotations

from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path
import re
from urllib.parse import unquote, urljoin, urlsplit

import yaml


CURATION = Path(__file__).with_suffix(".yml")
EXAM_PATH = re.compile(r"B-Notes/003英语/英语一真题/(\d{4})/(Text[1-5]|Trans)\.md")
EXAM_PARTS = {
    "Text1": "阅读 1", "Text2": "阅读 2", "Text3": "阅读 3", "Text4": "阅读 4",
    "Text5": "新题型", "Trans": "翻译",
}


def load_curation():
    # Reload on live rebuilds so a changed list cannot retain a hidden member.
    data = yaml.safe_load(CURATION.read_text(encoding="utf-8"))
    data["aliases"] = {k.casefold(): v for k, v in data["aliases"].items()}
    return data


def build_guides(posts, definitions):
    """Resolve editorial order only against the current public article set."""
    by_path = {p.blog_src_uri: p for p in posts}
    guides = []
    for definition in definitions:
        members = [by_path[path] for path in dict.fromkeys(definition["posts"]) if path in by_path]
        if len(members) < 2:
            continue
        guide = {**definition, "posts": members}
        guides.append(guide)
        for i, page in enumerate(members):
            # A note may be listed in several guides. Offer a single next step.
            if page.blog_guide is None:
                page.blog_guide = guide
                page.blog_guide_position = i + 1
                page.blog_guide_next = members[i + 1] if i + 1 < len(members) else None
    return guides


def build_exam_index(series):
    """Use paper year for study navigation only, never as publication time."""
    rows = []
    for group in series:
        matches = [EXAM_PATH.fullmatch(page.blog_src_uri) for page in group["posts"]]
        if not all(matches) or len({m[1] for m in matches}) != 1:
            continue
        year = matches[0][1]
        parts = {match[2]: page for match, page in zip(matches, group["posts"])}
        group["exam_year"] = year
        rows.append({"id": group["id"], "year": year, "parts": parts})
        for key, page in parts.items():
            page.blog_exam_part = EXAM_PARTS[key]
            page.blog_exam_year = year
    rows.sort(key=lambda row: row["year"])
    for key in EXAM_PARTS:
        peers = [row["parts"][key] for row in rows if key in row["parts"]]
        for page in peers:
            page.blog_exam_peers = [peer for peer in peers if peer is not page]
    return rows


def connect_articles(posts):
    """Prefer specific shared topics and close publication dates on ties."""
    by_tag = defaultdict(set)
    for i, page in enumerate(posts):
        for tag in page.blog_topic_tags:
            by_tag[tag.casefold()].add(i)
    for i, page in enumerate(posts):
        # The paper index provides direct cross-year links for the same exercise.
        if page.blog_exam_part:
            continue
        shared = defaultdict(list)
        for tag in page.blog_topic_tags:
            for j in by_tag[tag.casefold()]:
                if j == i or posts[j] is page.blog_guide_next:
                    continue
                if page.blog_series and posts[j].blog_series is page.blog_series:
                    continue
                shared[j].append(tag)

        def rank(j):
            specificity = sum(1 / len(by_tag[tag.casefold()]) for tag in shared[j])
            return (-len(shared[j]), -specificity,
                    posts[j].blog_collection_key != page.blog_collection_key, abs(i - j), j)

        indices = sorted(shared, key=rank)[:3]
        page.blog_related_pages = [posts[j] for j in indices]
        page.blog_related_topics = {posts[j].blog_src_uri: shared[j] for j in indices}


class _Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = set()

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            href = dict(attrs).get("href")
            if href and not href.startswith("#"):
                self.hrefs.add(href)


def _article_key(url):
    parts = urlsplit(url)
    path = unquote(parts.path).removesuffix("/index.html").rstrip("/")
    return parts.scheme, parts.netloc, path


def connect_backlinks(posts, site_url):
    """Resolve Markdown and Wiki links after rendering, before templates add navigation."""
    base = (site_url or "https://local.invalid").rstrip("/") + "/"
    by_url = {_article_key(urljoin(base, p.url)): p for p in posts}
    for page in posts:
        page.blog_backlinks = []
    for page in posts:
        parser = _Links()
        parser.feed(page.content or "")
        parser.close()
        source = urljoin(base, page.url)
        seen = set()
        for href in parser.hrefs:
            try:
                key = _article_key(urljoin(source, href))
            except ValueError:
                continue
            target = by_url.get(key)
            if target is None or target is page or key in seen:
                continue
            seen.add(key)
            target.blog_backlinks.append(page)
    # A manual link already explains a relationship better than a tag match.
    for page in posts:
        linked = {p.blog_src_uri for p in page.blog_backlinks}
        page.blog_related_pages = [
            p for p in page.blog_related_pages if p.blog_src_uri not in linked
        ]
