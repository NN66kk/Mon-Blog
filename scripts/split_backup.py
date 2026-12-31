#!/usr/bin/env python3
"""Split a legacy writing-room ZIP into restorable v1 packages, entirely offline.

The input is never changed or extracted. Each output keeps original Markdown,
manifest records and referenced private images; no credential or service needed.
"""
import argparse
import json
from pathlib import Path
import binascii
import sys
import struct
import zipfile


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from shared.backup_format import (
    MAX_IMAGES, MAX_IMAGE_BYTES, MAX_PACKAGE, MEDIA, valid_timestamp, validate_draft,
    validate_image, version_one,
)

MAX_INPUT = 512 * 1024 * 1024
MAX_DRAFTS = 100
README = "Mon 写作室分批备份\n每个 ZIP 在设置与备份中先预览、再恢复为新的私有草稿。原文件及历史发布状态不被覆盖。\n".encode()


def write_stored(path, entries):
    """Match the writer's UTF-8 STORE ZIP format (including zero extra attrs)."""
    central = []
    with Path(path).open("xb") as output:
        for name, data in entries:
            encoded = name.encode("utf-8")
            checksum = binascii.crc32(data) & 0xffffffff
            offset = output.tell()
            local = struct.pack("<I5H3I2H", 0x04034b50, 20, 0x800, 0, 0, 33,
                                checksum, len(data), len(data), len(encoded), 0)
            output.write(local + encoded)
            output.write(data)
            central.append(struct.pack("<I6H3I5H2I", 0x02014b50, 20, 20, 0x800, 0, 0, 33,
                                       checksum, len(data), len(data), len(encoded), 0, 0, 0, 0, 0, offset) + encoded)
        start = output.tell()
        for record in central:
            output.write(record)
        output.write(struct.pack("<I4H2IH", 0x06054b50, 0, 0, len(central), len(central),
                                 output.tell() - start, start, 0))


def split_backup(source, output_dir, max_bytes=MAX_PACKAGE):
    source, output_dir = Path(source), Path(output_dir)
    if not 1024 <= max_bytes <= MAX_PACKAGE:
        raise ValueError("分包大小须在 1 KB 至 32 MB 之间。")
    if source.stat().st_size > MAX_INPUT:
        raise ValueError("旧备份超过 512 MB，停止读取。")
    with zipfile.ZipFile(source) as archive:
        entries = {}
        total = 0
        for entry in archive.infolist():
            name = entry.filename
            parts = name.split("/")
            if not name or name != entry.orig_filename or name.startswith("/") or "\\" in name or any(p in {"", ".", ".."} for p in parts) or any(ord(c) < 32 for c in name) or name in entries:
                raise ValueError("备份含重复或无效路径。")
            if entry.compress_type != zipfile.ZIP_STORED or entry.flag_bits & 1:
                raise ValueError("只支持写作室原样导出的未加密 v1 ZIP。")
            total += entry.file_size
            if total > MAX_INPUT or (name != "manifest.json" and entry.file_size > MAX_PACKAGE):
                raise ValueError("备份或单个文件过大，无法安全拆分。")
            if name.startswith("assets/") and entry.file_size > MAX_IMAGE_BYTES:
                raise ValueError("单张图片超过写作室恢复上限 5 MB。")
            entries[name] = entry
        if "manifest.json" not in entries:
            raise ValueError("备份缺少 manifest.json。")
        manifest = json.loads(archive.read("manifest.json").decode("utf-8"))
        drafts = manifest.get("drafts") if isinstance(manifest, dict) else None
        if not version_one(manifest) or not isinstance(drafts, list) or not drafts:
            raise ValueError("需要包含草稿的 version: 1 备份。")
        if not valid_timestamp(manifest.get("exported_at")):
            raise ValueError("备份清单缺少有效的导出时间。")

        def encoded(value):
            return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")

        def stored_size(name, length):
            return 76 + 2 * len(name.encode("utf-8")) + length

        # Track only newly added entries and the next JSON row. Rebuilding a
        # candidate archive for every draft repeatedly scanned all prior text.
        empty = encoded({**manifest, "drafts": []})
        base = 22 + stored_size("manifest.json", len(empty)) + stored_size("README.txt", len(README))
        groups, current, files = [], [], set()
        size, image_count = base, 0
        ids = set()
        checked_images = set()
        for draft in drafts:
            validate_draft(draft)
            if draft["id"] in ids:
                raise ValueError("备份含重复草稿 ID。")
            ids.add(draft["id"])
            folder = "trash" if draft.get("deleted_at") else "drafts"
            required = {f"{folder}/{draft['id']}.md"}
            required.update(f"assets/{name}" for name in MEDIA.findall(draft["body"]))
            missing = [name for name in required if name not in entries]
            if missing:
                raise ValueError(f"备份缺失 {len(missing)} 个 Markdown/图片文件，原文件未修改。")

            for name in required - checked_images:
                if name.startswith("assets/"):
                    with archive.open(entries[name]) as image:
                        validate_image(name, image.read(12), entries[name].file_size)
                    checked_images.add(name)

            # Each line of a draft sits four spaces inside the drafts array.
            # The first adds the opening newline and final newline + two spaces.
            row = encoded(draft)
            row_bytes = len(row) + 4 * (1 + row.count(b"\n"))
            while True:
                added = required - files
                new_size = size + row_bytes + (2 if current else 4) + sum(
                    stored_size(name, entries[name].file_size) for name in added
                )
                new_images = image_count + sum(name.startswith("assets/") for name in added)
                if len(current) < MAX_DRAFTS and new_size <= max_bytes and new_images <= MAX_IMAGES:
                    current.append(draft)
                    files.update(added)
                    size, image_count = new_size, new_images
                    break
                if not current:
                    raise ValueError("单篇草稿连同引用图片超过分包上限（32 MB / 1000 张图片），请在本地人工拆分内容。")
                groups.append((current, files))
                current, files = [], set()
                size, image_count = base, 0
        if current:
            groups.append((current, files))
        # Validate CRCs before writing any output. Keep all filesystem writes
        # separate from the input ZIP and never overwrite earlier split results.
        if archive.testzip() is not None:
            raise ValueError("备份 CRC 校验失败。")
        output_dir.mkdir(parents=True, exist_ok=False)
        outputs = []
        for index, (group, files) in enumerate(groups, 1):
            metadata = encoded({**manifest, "drafts": group})
            destination = output_dir / f"backup-part-{index:03d}.zip"
            def content():
                for name in sorted(files):
                    yield name, archive.read(name)
                yield "manifest.json", metadata
                yield "README.txt", README
            write_stored(destination, content())
            outputs.append(destination)
        return outputs


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("backup", type=Path)
    parser.add_argument("--output-dir", type=Path, required=True, help="new directory; never overwrite existing files")
    args = parser.parse_args()
    try:
        outputs = split_backup(args.backup, args.output_dir)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"拆包失败：{exc}\n")
    for path in outputs:
        print(path.resolve())


if __name__ == "__main__":
    main()
