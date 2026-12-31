from pathlib import Path
from types import SimpleNamespace
from tempfile import TemporaryDirectory
from datetime import date, datetime, timezone
from html.parser import HTMLParser
import importlib.util
import unittest

from jinja2 import ChoiceLoader, DictLoader, Environment, FileSystemLoader


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location(
    "post_metadata", ROOT / "hooks/post_metadata.py"
)
POST_METADATA = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(POST_METADATA)


class HeadingParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.headings = []

    def handle_starttag(self, tag, attrs):
        if tag in {"h1", "h2"}:
            self.headings.append((tag, dict(attrs)))


def render_page_template(template_name, page):
    env = Environment(loader=ChoiceLoader([
        DictLoader({"main.html": "{% block content %}{% endblock %}"}),
        FileSystemLoader(ROOT / "docs/templates"),
    ]))
    env.filters["url"] = lambda value: value
    return env.get_template(template_name).render(page=page, blog={
        "recent": [], "collections": [], "posts_by_collection": {},
        "posts": [], "count": 0,
    })


def blog_config(docs_dir):
    return {
        "docs_dir": str(docs_dir),
        "extra": {
            "about_page": "about.md",
            "collection_order": ["B"],
            "collections": {
                "B": {
                    "mark": "技",
                    "label": "格物札记",
                    "description": "技术与学习笔记。",
                    "index": "B-Notes/000000学习笔记目录/",
                    "index_src": "B-Notes/000000学习笔记目录.md",
                    "source_dir": "B-Notes",
                    "legacy_tag": "学习笔记",
                }
            },
        },
    }


class PostMetadataTests(unittest.TestCase):
    def test_extracts_a_clean_description_from_markdown(self):
        with TemporaryDirectory() as temp_dir:
            path = Path(temp_dir) / "article.md"
            path.write_text(
                """---
tags: [AI, Obsidian]
---

# 标题不会进入摘要

![[missing-image.png]]

这是一段真正描述文章内容的文字，包含 [可读链接](https://example.com) 与 `行内代码`，足以作为页面摘要。

```python
print("code should not leak")
```
""",
                encoding="utf-8",
            )

            description = POST_METADATA._description_from_markdown(path)

        self.assertIn("真正描述文章内容", description)
        self.assertIn("可读链接", description)
        self.assertIn("行内代码", description)
        self.assertNotIn("标题不会进入摘要", description)
        self.assertNotIn("missing-image", description)
        self.assertNotIn("code should not leak", description)

    def test_on_nav_uses_cdate_and_populates_article_metadata(self):
        with TemporaryDirectory() as temp_dir:
            docs_dir = Path(temp_dir)
            article = docs_dir / "B-Notes" / "没有日期的文章.md"
            article.parent.mkdir(parents=True)
            article.write_text(
                """---
cdate: 2026-08-14 18:50:45
tags:
  - AI
  - 写作
---

# 没有日期的文章

这段正文会成为自动摘要，因此文章在搜索结果和社交分享中不再退回站点的通用描述。
""",
                encoding="utf-8",
            )
            page = SimpleNamespace(
                file=SimpleNamespace(src_uri="B-Notes/没有日期的文章.md"),
                meta={},
                title="没有日期的文章",
            )
            nav = SimpleNamespace(pages=[page])

            POST_METADATA.on_nav(nav, blog_config(docs_dir), files=[])
            # MkDocs reloads front matter after on_nav; the page-context hook
            # makes the generated description available to the base template.
            page.meta = {"tags": ["AI", "写作"]}
            POST_METADATA.on_page_context({}, page, {}, nav)

        self.assertEqual(page.blog_publish_key, "20260814185045")
        self.assertEqual(page.blog_publish_label, "2026-08-14 18:50")
        self.assertEqual(page.blog_tags_text, "AI 写作")
        self.assertIn("这段正文会成为自动摘要", page.blog_description_text)
        self.assertEqual(page.meta["description"], page.blog_description_text)
        self.assertTrue(page.blog_is_article)
        self.assertTrue(page.blog_is_listed)
        self.assertEqual(nav.blog["count"], 1)
        self.assertEqual(nav.blog["posts"], [page])
        self.assertNotIn("featured", nav.blog)

    def test_compact_two_digit_year_remains_supported(self):
        publish = POST_METADATA._publish_parts_from_value("260814185045")
        self.assertEqual(publish[0], "20260814185045")
        self.assertEqual(publish[1], "2026-08-14 18:50")

    def test_timestamp_offsets_use_beijing_dates_and_preserve_legacy_wall_time(self):
        expected = (
            "20260922013000",
            "2026-09-22 01:30",
            "2026-09-22T01:30:00+08:00",
        )
        for value in (
            "2026-09-21T17:30:00Z",
            "2026-09-22T01:30:00+08:00",
            "2026-09-21T13:30:00-04:00",
            "2026-09-22 01:30:00",
            "260922013000",
            datetime(2026, 9, 21, 17, 30, tzinfo=timezone.utc),
        ):
            with self.subTest(value=value):
                self.assertEqual(POST_METADATA._publish_parts_from_value(value), expected)
        self.assertEqual(
            POST_METADATA._publish_parts_from_value(date(2026, 9, 22)),
            ("20260922000000", "2026-09-22", "2026-09-22"),
        )

    def test_nav_sorts_mixed_timezones_and_displays_studio_revision_in_beijing(self):
        with TemporaryDirectory() as temp_dir:
            docs_dir = Path(temp_dir)
            (docs_dir / "B-Notes").mkdir()
            pages = []
            for name, published in (
                ("earlier", "2026-09-22T01:00:00+08:00"),
                ("later", "2026-09-21T17:15:00Z"),
            ):
                src_uri = f"B-Notes/{name}.md"
                (docs_dir / src_uri).write_text(
                    f"---\npublished_at: {published}\n"
                    "updated_at: 2026-09-21T17:30:00Z\n"
                    "tags: [Claude Code]\n---\nText\n",
                    encoding="utf-8",
                )
                pages.append(SimpleNamespace(
                    file=SimpleNamespace(src_uri=src_uri), meta={}, title=name,
                ))
            nav = SimpleNamespace(pages=pages)
            POST_METADATA.on_nav(nav, blog_config(docs_dir), files=[])

        self.assertEqual([page.title for page in nav.blog["posts"]], ["later", "earlier"])
        for page in pages:
            self.assertEqual(page.blog_publish_label[:10], "2026-09-22")
            self.assertEqual(page.blog_updated_label, "2026-09-22 01:30")
            self.assertGreater(page.blog_updated_key, page.blog_publish_key)
            self.assertEqual(page.blog_topic_tags, ["Claude Code"])

    def test_generated_description_is_safe_inside_html_attributes(self):
        description = POST_METADATA._truncate_description(
            '"engage" 表示参与 & 连接，也可能出现在 <code> 中。'
        )

        self.assertEqual(description, "“engage” 表示参与 ＆ 连接，也可能出现在 ＜code＞ 中。")
        self.assertNotIn('"', description)

    def test_tag_lists_preserve_multiword_items_and_remove_collection_tag(self):
        tags = POST_METADATA._normalize_tags(["Claude Code", "学习笔记", "claude code"])

        self.assertEqual(tags, ["Claude Code", "学习笔记"])

    def test_draft_and_private_files_are_removed_before_build(self):
        with TemporaryDirectory() as temp_dir:
            docs_dir = Path(temp_dir)
            published = docs_dir / "B-Notes" / "published.md"
            draft = docs_dir / "B-Notes" / "draft.md"
            private = docs_dir / "B-Notes" / "private.md"
            published.parent.mkdir(parents=True)
            published.write_text("# Published\n", encoding="utf-8")
            draft.write_text("---\nstatus: draft\n---\n# Draft\n", encoding="utf-8")
            private.write_text("---\nstatus: private\n---\n# Private\n", encoding="utf-8")
            files = [
                SimpleNamespace(src_uri="B-Notes/published.md"),
                SimpleNamespace(src_uri="B-Notes/draft.md"),
                SimpleNamespace(src_uri="B-Notes/private.md"),
            ]

            POST_METADATA.on_files(files, {"docs_dir": str(docs_dir)})

        self.assertEqual([file.src_uri for file in files], ["B-Notes/published.md"])

    def test_redirect_is_not_treated_as_an_article(self):
        with TemporaryDirectory() as temp_dir:
            docs_dir = Path(temp_dir)
            legacy = docs_dir / "B-Notes" / "legacy.md"
            legacy.parent.mkdir(parents=True)
            legacy.write_text(
                "---\nstatus: redirect\ntitle: Legacy\n---\n# Legacy\n",
                encoding="utf-8",
            )
            page = SimpleNamespace(
                file=SimpleNamespace(src_uri="B-Notes/legacy.md"),
                meta={},
                title="Legacy",
            )
            nav = SimpleNamespace(pages=[page])

            POST_METADATA.on_nav(nav, blog_config(docs_dir), files=[])

        self.assertFalse(page.blog_is_article)
        self.assertFalse(page.blog_is_listed)
        self.assertEqual(page.blog_page_type, "redirect")
        self.assertEqual(nav.blog["posts"], [])

    def test_article_content_has_one_reserved_h1(self):
        page = SimpleNamespace(blog_is_article=True, blog_is_about=False)
        html = '<h1 id="title">Title</h1><p>Lead</p><h1 id="section">Section</h1>'

        content = POST_METADATA.on_page_content(html, page, {}, [])

        self.assertNotIn('<h1', content)
        self.assertIn('<h2 id="section">Section</h2>', content)
        self.assertEqual(page.blog_title_id, "title")

    def test_article_and_about_templates_preserve_the_title_target(self):
        for template_name in ("post.html", "about.html"):
            with self.subTest(template=template_name):
                page = SimpleNamespace(
                    blog_is_article=template_name == "post.html",
                    blog_is_about=template_name == "about.html",
                    title="Title", meta={},
                )
                page.content = POST_METADATA.on_page_content(
                    '<h1 id="title">Title</h1><p>Lead</p>'
                    '<h1 id="section">Section</h1>', page, {}, [],
                )

                parser = HeadingParser()
                parser.feed(render_page_template(template_name, page))
                h1s = [attrs for tag, attrs in parser.headings if tag == "h1"]

                self.assertEqual(len(h1s), 1)
                self.assertEqual(h1s[0]["id"], "title")
                self.assertEqual(h1s[0]["tabindex"], "-1")
                self.assertEqual(sum(
                    attrs.get("id") == "title" for _, attrs in parser.headings
                ), 1)
                self.assertIn(("h2", {"id": "section"}), parser.headings)

    def test_title_anchor_is_decoded_and_safely_escaped_in_templates(self):
        for template_name in ("post.html", "about.html"):
            with self.subTest(template=template_name):
                page = SimpleNamespace(
                    blog_is_article=template_name == "post.html",
                    blog_is_about=template_name == "about.html",
                    title="Title", meta={},
                )
                page.content = POST_METADATA.on_page_content(
                    "<h1 id='title&amp;&quot; data-extra=&quot;value'>Title</h1>"
                    "<p>Body</p>", page, {}, [],
                )

                self.assertEqual(page.blog_title_id, 'title&" data-extra="value')
                parser = HeadingParser()
                parser.feed(render_page_template(template_name, page))
                h1 = next(attrs for tag, attrs in parser.headings if tag == "h1")
                self.assertEqual(h1["id"], page.blog_title_id)
                self.assertNotIn("data-extra", h1)

    def test_content_without_leading_h1_preserves_existing_heading_targets(self):
        page = SimpleNamespace(blog_is_article=True, blog_is_about=False)
        for html, expected in (
            ('<h2 id="section">Section</h2>', '<h2 id="section">Section</h2>'),
            ('<p>Lead</p><h1 id="section">Section</h1>',
             '<p>Lead</p><h2 id="section">Section</h2>'),
            ('<p>No headings</p>', '<p>No headings</p>'),
        ):
            with self.subTest(html=html):
                content = POST_METADATA.on_page_content(html, page, {}, [])
                self.assertEqual(content, expected)
                self.assertEqual(page.blog_title_id, "")

    def test_title_anchor_is_reset_between_builds(self):
        page = SimpleNamespace(blog_is_article=True, blog_is_about=False)
        POST_METADATA.on_page_content('<h1 id="old">Old</h1>', page, {}, [])
        self.assertEqual(page.blog_title_id, "old")

        POST_METADATA.on_page_content('<h1>New title without ID</h1>', page, {}, [])
        self.assertEqual(page.blog_title_id, "")
        POST_METADATA.on_page_content('<h1 id="new">New</h1>', page, {}, [])
        self.assertEqual(page.blog_title_id, "new")
        POST_METADATA.on_page_content('<p>No leading title anymore</p>', page, {}, [])
        self.assertEqual(page.blog_title_id, "")

    def test_other_page_types_keep_their_h1_and_anchor(self):
        page = SimpleNamespace(blog_is_article=False, blog_is_about=False)
        html = '<h1 id="collection">Collection</h1>'
        self.assertEqual(POST_METADATA.on_page_content(html, page, {}, []), html)
        self.assertEqual(page.blog_title_id, "collection")

    def test_listing_and_redirect_templates_preserve_the_title_target(self):
        for template_name in ("collection.html", "archive.html", "redirect.html"):
            with self.subTest(template=template_name):
                page = SimpleNamespace(
                    blog_is_article=False, blog_is_about=False, title="Title",
                    blog_collection_key="B", blog_collection={"label": "Notes"},
                    meta={"redirect_to": "about/"},
                )
                page.content = POST_METADATA.on_page_content(
                    '<h1 id="title">Title</h1>', page, {}, [],
                )
                parser = HeadingParser()
                parser.feed(render_page_template(template_name, page))
                h1s = [attrs for tag, attrs in parser.headings if tag == "h1"]
                self.assertEqual(h1s, [{"id": "title", "tabindex": "-1"}])

    def test_read_only_task_controls_have_their_own_names_including_formatted_text(self):
        page = SimpleNamespace(blog_is_article=True)
        def task(caption, state=""):
            return (f'<li class="task-list-item"><label class="task-list-control">'
                    f'<input type="checkbox" disabled{state}/><span class="task-list-indicator">'
                    f'</span></label> {caption}</li>')

        nested = task('child <img src="note.png" alt="笔记"/>')
        text = 'A &amp; B <strong>→</strong> <mark>"标题"</mark>'
        html = task(f'{text}<ul>{nested}</ul>', " checked") + task("")
        result = POST_METADATA.on_page_content(html, page, {}, [])
        self.assertIn('disabled checked aria-label="A &amp; B → &quot;标题&quot;"', result)
        self.assertIn('disabled aria-label="child 笔记"', result)
        self.assertIn('disabled aria-label="任务"', result)
        self.assertIn(text, result)
        self.assertEqual(POST_METADATA.on_page_content(result, page, {}, []), result)
        self.assertIn('aria-label="child 笔记"', POST_METADATA.full_text_html(result, "https://example.test/"))

    def test_repeated_markdown_h1s_are_demoted_outside_code_fences(self):
        page = SimpleNamespace(blog_is_article=True, blog_is_about=False)
        markdown = "# Title\n\n# Section\n\n```md\n# Code sample\n```\n"

        content = POST_METADATA.on_page_markdown(markdown, page, {}, [])

        self.assertTrue(content.startswith("# Title\n\n## Section"))
        self.assertIn("```md\n# Code sample\n```", content)


    def test_title_selection_and_demotions_respect_fence_length_and_indentation(self):
        page = SimpleNamespace(blog_is_article=True, meta={}, blog_fallback_title="补充标题")
        code = (
            "````md\n```sh\n# 示例注释\n```\n```` not a close\n# 仍在示例中\n`````\n"
            "    # 缩进代码\n~~~sh\n# 另一段代码\n~~~\n"
        )
        self.assertEqual(POST_METADATA.on_page_markdown(code, page, {}, []), code)
        self.assertEqual(page.meta["title"], "补充标题")
        page.meta.clear()
        text = code + "# 正文标题\n\n# 小节\n"
        self.assertEqual(POST_METADATA.on_page_markdown(text, page, {}, []),
                         code + "# 正文标题\n\n## 小节\n")
        self.assertNotIn("title", page.meta)

    def test_empty_front_matter_never_consumes_a_later_horizontal_rule(self):
        markdown = "---\n---\n第一段\n\n---\n下一段"
        self.assertEqual(POST_METADATA.FRONT_MATTER_RE.sub("", markdown, count=1),
                         "第一段\n\n---\n下一段")


if __name__ == "__main__":
    unittest.main()
