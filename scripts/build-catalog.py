"""Prepare the wall gallery catalog and small covers from a local R2 mirror."""

import argparse
import json
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageOps

COLLECTIONS = {
    "anime_blue": "动漫蓝调",
    "anime_serial": "动漫合集",
    "black": "暗色系",
    "eyes": "眼眸",
}
ASSET_TYPES = {"images", "wallpapers", "previews"}
IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp"}
VIDEO_SUFFIXES = {".mp4"}
COVER_SIZE = (704, 480)


def asset_kind(folder, video):
    if folder == "previews":
        return "preview-video" if video else "preview-image"
    return "wallpaper" if video else "image"


def collect(source):
    entries = {}
    for file in sorted(source.rglob("*")):
        if not file.is_file():
            continue
        parts = file.relative_to(source).parts
        if len(parts) != 3 or parts[0] not in COLLECTIONS or parts[1] not in ASSET_TYPES:
            raise ValueError(f"Unrecognized media path: {file.relative_to(source)}")
        if file.suffix.lower() not in IMAGE_SUFFIXES | VIDEO_SUFFIXES:
            raise ValueError(f"Unrecognized media type: {file.relative_to(source)}")

        collection, folder, name = parts
        key = f"{collection}/{file.stem}"
        entry = entries.setdefault(key, {
            "key": key,
            "id": file.stem,
            "collection": collection,
            "cover": f"assets/thumbs/{key}.webp",
            "assets": [],
        })
        entry["assets"].append({
            "path": "/".join(parts),
            "kind": asset_kind(folder, file.suffix.lower() in VIDEO_SUFFIXES),
            "bytes": file.stat().st_size,
        })
    return list(entries.values())


def video_cover(source, destination):
    scale = "scale='min(704,iw)':'min(480,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    for position in ("0.35", "0"):
        command = [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
            "-ss", position, "-threads", "1", "-i", str(source),
            "-frames:v", "1", "-filter_threads", "1", "-vf", scale,
            "-c:v", "libwebp", "-quality", "82", str(destination),
        ]
        subprocess.run(command, capture_output=True, timeout=30, check=True,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if destination.is_file() and destination.stat().st_size > 0:
            return
    raise ValueError(f"No frame available: {source}")


def save_cover(entry, source, dist):
    preference = {"image": 0, "preview-image": 1, "preview-video": 2, "wallpaper": 3}
    asset = min(entry["assets"], key=lambda item: preference[item["kind"]])
    original = source / asset["path"]
    destination = dist / entry["cover"]
    if destination.is_file() and destination.stat().st_size and destination.stat().st_mtime_ns >= original.stat().st_mtime_ns:
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(".new.webp")
    if asset["kind"] in {"image", "preview-image"}:
        with Image.open(original) as image:
            cover = ImageOps.exif_transpose(image).convert("RGB")
            cover.thumbnail(COVER_SIZE, Image.Resampling.LANCZOS)
            cover.save(temporary, format="WEBP", quality=82, method=4)
    else:
        video_cover(original, temporary)
    temporary.replace(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="Path to the mirrored wallpaper directory")
    parser.add_argument("--dist", type=Path, default=Path(__file__).resolve().parents[1] / "dist")
    args = parser.parse_args()
    if not args.source.is_dir():
        parser.error(f"Wallpaper directory does not exist: {args.source}")

    entries = collect(args.source)
    if not entries:
        parser.error("No wallpaper files were found")
    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 1)) as executor:
        for _ in executor.map(lambda entry: save_cover(entry, args.source, args.dist), entries):
            pass

    catalog = {
        "mediaOrigin": "https://r2.submergepsc.asia/",
        "collections": COLLECTIONS,
        "entries": entries,
    }
    output = args.dist / "catalog.js"
    output.write_text(
        "window.WALLPAPER_CATALOG = " + json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + ";\n",
        encoding="utf-8",
    )
    size = sum((args.dist / entry["cover"]).stat().st_size for entry in entries)
    count = sum(len(entry["assets"]) for entry in entries)
    print(f"{len(entries)} wallpaper entries, {count} original R2 assets, {size:,} bytes of gallery covers")


if __name__ == "__main__":
    main()

