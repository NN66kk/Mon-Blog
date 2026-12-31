"""Writing-room v1 records used by both offline ZIP tools."""
from datetime import datetime
import re

from .content_contract import COLLECTION_IDS, valid_article_path


MAX_PACKAGE = 32 * 1024 * 1024
MAX_DRAFT_BYTES = 2 * 1024 * 1024
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_IMAGES = 1000
UUID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")
MEDIA = re.compile(r"/api/media/([a-f0-9-]{36}\.(?:png|jpg|webp|gif))")


def version_one(manifest):
    # Python treats True as 1, unlike the JavaScript restore reader.
    return (isinstance(manifest, dict) and type(manifest.get("version")) is int
            and manifest["version"] == 1)


def valid_timestamp(value):
    if not isinstance(value, str):
        return False
    try:
        datetime.fromisoformat(value[:-1] + "+00:00" if value.endswith("Z") else value)
    except ValueError:
        return False
    return True


def validate_draft(draft):
    if (not isinstance(draft, dict) or not isinstance(draft.get("id"), str)
            or not UUID.fullmatch(draft["id"]) or draft.get("collection") not in COLLECTION_IDS
            or (draft.get("source_path") is not None and not valid_article_path(draft["source_path"]))
            or (draft.get("deleted_at") is not None and not valid_timestamp(draft["deleted_at"]))):
        raise ValueError("草稿 ID、栏目、原文路径或回收时间无效。")
    fields = [draft.get(field) for field in ("title", "metadata", "body")]
    if (not all(isinstance(field, str) for field in fields)
            or sum(len(field.encode("utf-8")) for field in fields) > MAX_DRAFT_BYTES):
        raise ValueError("单篇草稿标题、正文与元数据格式无效或合计超过 2 MiB。")


def validate_image(name, header, size):
    """Match publisher/lib/media.ts without decoding or rewriting images."""
    if size > MAX_IMAGE_BYTES:
        raise ValueError("单张图片超过写作室恢复上限 5 MB。")
    if len(header) >= 12 and (
        (name.endswith(".png") and header.startswith(b"\x89PNG\r\n\x1a\n"))
        or (name.endswith(".jpg") and header.startswith(b"\xff\xd8\xff"))
        or (name.endswith(".gif") and header.startswith((b"GIF87a", b"GIF89a")))
        or (name.endswith(".webp") and header[:4] == b"RIFF" and header[8:12] == b"WEBP")
    ):
        return
    raise ValueError(f"图片 {name} 内容与格式不符，请检查原始备份。")
