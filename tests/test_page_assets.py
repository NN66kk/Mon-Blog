from importlib.metadata import version
from pathlib import Path
from types import SimpleNamespace
import re
import unittest

import material
from mkdocs.exceptions import PluginError

from hooks import page_assets


ROOT = Path(__file__).resolve().parents[1]


class PageAssetsTests(unittest.TestCase):
    def test_live_reload_can_queue_parallel_fonts_without_lowering_a_larger_backlog(self):
        for size in (5, 256):
            watched = []
            server = SimpleNamespace(request_queue_size=size, watch=watched.append)
            self.assertIs(page_assets.on_serve(server, {}, None), server)
            self.assertEqual(server.request_queue_size, max(128, size))
            self.assertEqual(watched, [str(page_assets.SEARCH_GATE)])

    def test_theme_urls_track_local_changes_without_accumulating_versions(self):
        source = SimpleNamespace(content_bytes=b"body { color: black; }")
        paths = {"css/00-tokens.css": source, "javascripts/site-ui.js": source}
        files = SimpleNamespace(get_file_from_path=paths.get)
        for path in paths:
            first = page_assets.asset_url(files, path)
            self.assertTrue(first.startswith(path + "?v="))
            self.assertEqual(page_assets.asset_url(files, first), first)
            source.content_bytes += b" "
            self.assertNotEqual(page_assets.asset_url(files, first), first)
        for path in ["https://example.org/style.css", "css/other.css", "css/a.css?lang=zh"]:
            self.assertEqual(page_assets.asset_url(files, path), path)

    def test_pinned_material_search_is_wrapped_once(self):
        bundle = Path(material.__file__).parent / "templates" / page_assets.MATERIAL_BUNDLE
        source = bundle.read_text(encoding="utf-8")
        result = page_assets.defer_search(source, version("mkdocs-material"))
        self.assertEqual(result.count("function searchOnIntent("), 1)
        self.assertEqual(result.count(page_assets.INDEX_REQUEST), 1)
        self.assertEqual(result.count("new XMLHttpRequest"), source.count("new XMLHttpRequest"))
        self.assertIn("search/search_index.js", result)

    def test_material_upgrades_or_ambiguous_bundles_need_review(self):
        request = page_assets.INDEX_REQUEST
        for source, installed in (
            (request, "9.8.0"),
            ("", page_assets.MATERIAL_VERSION),
            (request * 2, page_assets.MATERIAL_VERSION),
        ):
            with self.subTest(installed=installed, length=len(source)):
                with self.assertRaises(PluginError):
                    page_assets.defer_search(source, installed)

    def test_heading_font_uses_local_woff2_subsets_with_license(self):
        folder = ROOT / "docs/assets/fonts/noto-sans-sc"
        css = (folder / "display.css").read_text(encoding="utf-8")
        self.assertIn("noto-sans-sc/display.css", (ROOT / "docs/templates/main.html").read_text())
        faces = re.findall(r"@font-face\s*\{[^{}]+\}", css)
        self.assertGreater(len(faces), 1)
        files = set()
        for face in faces:
            self.assertIn("unicode-range:", face)
            self.assertIn("font-display: swap", face)
            filename = re.search(r'url\("\./([\w-]+\.woff2)"\)', face).group(1)
            with (folder / filename).open("rb") as font:
                self.assertEqual(font.read(4), b"wOF2")
            files.add(filename)
        self.assertEqual(files, {p.name for p in folder.glob("*.woff2")})
        for family in ("noto-sans-sc", "lxgw-wenkai"):
            license_text = (folder.parent / family / "OFL.txt").read_text(encoding="utf-8")
            self.assertIn("Copyright", license_text)
            self.assertIn("SIL Open Font License, Version 1.1", license_text)

    def test_fonts_keep_every_regular_subset_and_skip_other_faces(self):
        folder = ROOT / "docs" / page_assets.FONT_DIR
        original = (folder / "style.css").read_text(encoding="utf-8")
        display = page_assets.display_faces(original)
        urls = re.findall(r"url\('([^']+)'\)", display)
        expected = set((folder / "files").glob("lxgwwenkai-regular-subset-*.woff2"))
        self.assertTrue(expected)
        self.assertEqual({folder / url for url in urls}, expected)
        self.assertEqual(display.count("font-display: swap"), len(expected))
        self.assertEqual(display.count("unicode-range:"), len(expected))
        self.assertLess(len(display), len(original) // 2)
        css = (ROOT / "docs/css/00-tokens.css").read_text(encoding="utf-8")
        self.assertNotIn("@import", css)
        self.assertIn("lxgw-wenkai/display.css", (ROOT / "docs/templates/main.html").read_text())
        self.assertNotIn("tex-mml-chtml.js", (ROOT / "mkdocs.yml").read_text())
