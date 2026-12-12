"""Optimize only the copies of theme assets passed to the static-site writer."""

from importlib.metadata import version
from pathlib import Path
import re

from mkdocs.exceptions import PluginError
from mkdocs.structure.files import File


FONT_DIR = "assets/fonts/lxgw-wenkai"
MATERIAL_VERSION = "9.7.4"
MATERIAL_BUNDLE = "assets/javascripts/bundle.79ae519e.min.js"
INDEX_REQUEST = 'ze(new URL("search/search_index.json",Or.base))'
SEARCH_GATE = Path(__file__).with_name("search-intent.js")


def display_faces(stylesheet):
    """Reuse the original unicode ranges, with a single face for display text."""
    faces = [
        face for face in re.findall(r"@font-face\s*\{[^{}]+\}", stylesheet)
        if "font-family: 'LXGW WenKai';" in face and "font-weight: 400;" in face
    ]
    if not faces or any("unicode-range:" not in face for face in faces):
        raise PluginError("Check the LXGW WenKai webfont subsets in assets/fonts.")
    return "\n".join(faces) + "\n"


def defer_search(bundle, installed_version):
    # This Material release has no lazy-search feature. Both the search worker
    # and the highlighter accept a shared Promise in place of ObservableInput.
    # Refuse an unreviewed upstream change instead of modifying arbitrary JS.
    if installed_version != MATERIAL_VERSION or bundle.count(INDEX_REQUEST) != 1:
        raise PluginError("Review the Material search adapter in hooks/page_assets.py before upgrading.")
    gate = SEARCH_GATE.read_text(encoding="utf-8").strip()
    return bundle.replace(INDEX_REQUEST, f"({gate})({INDEX_REQUEST})")


def on_files(files, config):
    bundle = files.get_file_from_path(MATERIAL_BUNDLE)
    if bundle is None:
        raise PluginError(f"Expected the Material {MATERIAL_VERSION} JavaScript bundle.")
    bundle.content_string = defer_search(bundle.content_string, version("mkdocs-material"))
    source = files.get_file_from_path(f"{FONT_DIR}/style.css")
    files.append(File.generated(
        config, f"{FONT_DIR}/display.css", content=display_faces(source.content_string)
    ))
    return files


def on_serve(server, config, builder):
    server.watch(str(SEARCH_GATE))
    return server
