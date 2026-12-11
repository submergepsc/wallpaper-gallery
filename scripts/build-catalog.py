"""Prepare the wall gallery catalog and small covers from a local R2 mirror."""

import argparse
import colorsys
import math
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
    for file in sorted(file for theme in COLLECTIONS for file in (source / theme).rglob("*")):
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



def visual_features(path):
    with Image.open(path) as cover:
        width, height = cover.size
        sample = cover.convert("RGB").resize((32, 32), Image.Resampling.BOX)
    pixels = list(sample.get_flattened_data() if hasattr(sample, "get_flattened_data") else sample.getdata())
    hue_x = hue_y = luminance = hue_weight = 0
    for red, green, blue in pixels:
        r, g, b = red / 255, green / 255, blue / 255
        luminance += r * 0.2126 + g * 0.7152 + b * 0.0722
        hue, saturation, value = colorsys.rgb_to_hsv(r, g, b)
        weight = saturation ** 2 * value
        hue_x += math.cos(hue * math.tau) * weight
        hue_y += math.sin(hue * math.tau) * weight
        hue_weight += weight
    indexed = sample.quantize(colors=4)
    colors = indexed.getpalette()
    common = sorted(indexed.getcolors(), reverse=True)
    palette = ["#" + bytes(colors[index * 3:index * 3 + 3]).hex() for _, index in common]
    hue_strength = math.hypot(hue_x, hue_y)
    hue = round(math.degrees(math.atan2(hue_y, hue_x))) % 360 if hue_strength > max(8, hue_weight * 0.08) else None
    return {"w": width, "h": height, "luma": round(luminance / len(pixels), 3), "hue": hue, "palette": palette}


def write_catalog(catalog, output, worker_catalog):
    serialized = json.dumps(catalog, ensure_ascii=False, separators=(",", ":"))
    for destination, content in [
        (output, "window.WALLPAPER_CATALOG = " + serialized + ";"),
        (worker_catalog, serialized),
    ]:
        if destination is None:
            continue
        temporary = destination.with_suffix(destination.suffix + ".new")
        temporary.write_text(content + "\n", encoding="utf-8", newline="\n")
        temporary.replace(destination)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Path to the mirrored wallpaper directory")
    parser.add_argument("--refresh-visuals", action="store_true", help="Update visual data from existing covers without rescanning media")
    parser.add_argument("--dist", type=Path, default=Path(__file__).resolve().parents[1] / "dist")
    args = parser.parse_args()
    output = args.dist / "catalog.js"
    if args.refresh_visuals:
        prefix = "window.WALLPAPER_CATALOG = "
        source = output.read_text(encoding="utf-8").strip()
        if not source.startswith(prefix) or not source.endswith(";"):
            parser.error(f"Invalid catalog: {output}")
        catalog = json.loads(source[len(prefix):-1])
    else:
        if not args.source or not args.source.is_dir():
            parser.error("--source must point to the mirrored wallpaper directory")
        entries = collect(args.source)
        if not entries:
            parser.error("No wallpaper files were found")
        with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 1)) as executor:
            list(executor.map(lambda entry: save_cover(entry, args.source, args.dist), entries))
        catalog = {
            "mediaOrigin": "https://r2.submergepsc.asia/",
            "collections": COLLECTIONS,
            "entries": entries,
        }
    entries = catalog["entries"]
    for entry in entries:
        entry["visual"] = visual_features(args.dist / entry["cover"])
    project = Path(__file__).resolve().parents[1]
    worker_catalog = project / "worker" / "catalog.json" if args.dist.resolve() == project / "dist" else None
    write_catalog(catalog, output, worker_catalog)
    size = sum((args.dist / entry["cover"]).stat().st_size for entry in entries)
    count = sum(len(entry["assets"]) for entry in entries)
    print(f"{len(entries)} wallpaper entries, {count} original R2 assets, {size:,} bytes of gallery covers")


if __name__ == "__main__":
    main()

