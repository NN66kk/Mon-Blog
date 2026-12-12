from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from jinja2 import ChoiceLoader, DictLoader, Environment, FileSystemLoader

from hooks import post_metadata as metadata
from hooks.reading_paths import load_curation


ROOT = Path(__file__).resolve().parents[1]
CONFIG = {
    "docs_dir": str(ROOT / "tests" / "fixtures" / "reading-paths"),
    "site_url": "https://example.test/Mon-Blog/",
    "extra": {"collections": {"B": {
        "source_dir": "B-Notes", "index_src": "B-Notes/index.md",
        "index": "B-Notes/", "label": "笔记", "mark": "技",
    }}},
}


def note(name, html="", **meta):
    return SimpleNamespace(
        file=SimpleNamespace(src_uri=f"B-Notes/{name}.md"),
        url=f"B-Notes/{name}/", title=name, content=html, meta=meta,
    )


def discover(pages):
    nav = SimpleNamespace(pages=pages)
    metadata.on_nav(nav, CONFIG, [])
    metadata.on_env(None, CONFIG, [])
    return nav.blog


def render(template, page, blog):
    env = Environment(loader=ChoiceLoader([
        DictLoader({"main.html": "{% block content %}{% endblock %}"}),
        FileSystemLoader(ROOT / "docs/templates"),
    ]))
    env.filters["url"] = lambda value: "/Mon-Blog/" + value
    return env.get_template(template).render(page=page, blog=blog, config=CONFIG)


class ReadingPathTests(unittest.TestCase):
    def test_guides_keep_editorial_order_and_only_show_listed_members(self):
        first, last = note("first", tags=["AI"]), note("last", tags=["人工智能"])
        hidden = note("hidden", tags=["AI"], status="hidden")
        data = load_curation()
        data["guides"] = [{
            "id": "guide-example", "name": "轻松 <入门>", "description": "两篇开始",
            "posts": ["B-Notes/first.md", "B-Notes/hidden.md", "B-Notes/first.md",
                      "B-Notes/gone.md", "B-Notes/last.md"],
        }]
        with patch.object(metadata, "load_curation", return_value=data):
            blog = discover([last, hidden, first])
            self.assertEqual(blog["guides"][0]["posts"], [first, last])
            self.assertIs(first.blog_guide_next, last)
            self.assertEqual(first.blog_related_pages, [])
            self.assertIsNone(hidden.blog_guide)
            self.assertEqual(len(blog["topics"]), 1)
            html = render("topics.html", first, blog)
            self.assertIn(metadata._discovery_anchor("topic", "人工智能"), html)
            self.assertIn("轻松 &lt;入门&gt;", html)
            self.assertNotIn("B-Notes/hidden/", html)
            self.assertIn('href="/Mon-Blog/archive/?topic=AI"', html)
            self.assertNotIn("guide-example", render("topics.html", first, discover([first])))

    def test_cross_year_links_follow_the_exercise_and_preserve_series_anchors(self):
        def exam(year, n, status="published"):
            return note(f"003英语/英语一真题/{year}/Text{n}", series=f"{year} 考研英语一",
                        series_order=n, tags=["英语", "考研英语"], status=status)
        first, second, peer = exam(2003, 1), exam(2003, 2), exam(2004, 1)
        blog = discover([peer, exam(2005, 1, "private"), second, first])
        self.assertEqual(first.blog_exam_peers, [peer])
        self.assertEqual(first.blog_related_pages, [])
        self.assertIs(first.blog_series_next, second)
        self.assertEqual([r["year"] for r in blog["exam_rows"]], ["2003", "2004"])
        topics = render("topics.html", first, blog)
        self.assertIn(f'id="{first.blog_series["id"]}"', topics)
        self.assertIn("2004/Text1/", topics)
        article = render("post.html", first, blog)
        self.assertIn("跨年练习 · 阅读 1", article)
        self.assertLess(article.index("继续这个系列"), article.index("跨年练习"))
        self.assertNotIn("2005/Text1/", article)
        self.assertNotIn("相邻文章", article)
        self.assertLess(article.index("系列下一篇"), article.index("</details>"))

    def test_backlinks_use_body_links_once_with_site_prefix_and_encoded_names(self):
        target = note("中文", tags=["AI"])
        source = note("source", '<a href="../%E4%B8%AD%E6%96%87/#one">first</a>'
                      '<a href="/Mon-Blog/B-Notes/中文/index.html?x">same</a>'
                      '<a href="#self">self</a>', tags=["AI"])
        excluded = note("excluded", '<a href="../中文/">no</a>', status="draft")
        other = note("external", '<a href="https://other.test/Mon-Blog/B-Notes/中文/">no</a>')
        discover([source, excluded, other, target])
        self.assertEqual(target.blog_backlinks, [source])
        self.assertEqual(target.blog_related_pages, [])
        self.assertEqual(source.blog_backlinks, [])
        source.content = ""
        discover([target, source])
        self.assertEqual(target.blog_backlinks, [])
        self.assertEqual(target.blog_related_pages, [source])

    def test_revision_list_is_separate_from_first_publication_and_limited(self):
        pages = [note(str(hour), date="2026-01-01T00:00:00",
                      updated_at=f"2026-01-01T{hour:02d}:00:00") for hour in range(13)]
        undated = note("undated", updated_at="2026-12-01")
        new = note("new", date="2026-02-01")
        blog = discover(pages + [new, undated, note("hidden", status="hidden",
                                                   date="2025-01-01", updated_at="2026-11-01")])
        self.assertEqual(blog["recently_updated"], list(reversed(pages[3:])))
        self.assertIs(blog["posts"][0], new)
        self.assertIsNone(undated.blog_newer_page)

    def test_supplements_preserve_author_metadata_and_encode_multiword_topics(self):
        data = load_curation()
        data["supplements"] = {"B-Notes/a.md": {
            "tags": ["C#", "AI 编程"], "description": "fallback", "title": "fallback",
        }}
        first = note("a", title="My title", description="My excerpt", tags=["AI"])
        second = note("b", tags=["AI 编程", "C#"])
        with patch.object(metadata, "load_curation", return_value=data):
            blog = discover([first, second])
        metadata.on_page_markdown("Body", first, CONFIG, [])
        self.assertEqual(first.meta["title"], "My title")
        self.assertEqual(first.blog_description_text, "My excerpt")
        self.assertEqual(first.blog_topic_tags, ["AI", "C#", "AI 编程"])
        html = render("topics.html", first, blog)
        self.assertIn("archive/?topic=C%23", html)
        self.assertIn("archive/?topic=AI%20", html)

    def test_guide_ids_and_paths_are_stable(self):
        data = load_curation()
        ids = set()
        for guide in data["guides"]:
            self.assertRegex(guide["id"], r"^guide-[a-z0-9-]+$")
            self.assertNotIn(guide["id"], ids)
            ids.add(guide["id"])
            self.assertEqual(len(guide["posts"]), len(set(guide["posts"])))
            for path in guide["posts"]:
                self.assertTrue((ROOT / "docs" / path).is_file(), path)


if __name__ == "__main__":
    unittest.main()
