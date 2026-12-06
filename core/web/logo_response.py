"""Serve agent and workspace logos at the size the UI actually draws them.

Logos are shown at 64 CSS px at most, but users upload GIFs up to 480 px with
dozens of frames. Chromium decodes every frame at full size and then scales
it, so a rail of large GIFs keeps the renderer and GPU process busy. Large
raster logos are downscaled once (frames, timing and looping kept) and cached
in memory; the original file is never modified. `still=True` returns only the
first frame, which the UI swaps in while the window is unfocused.
"""

from __future__ import annotations

import io
import logging
import threading
from collections import OrderedDict
from pathlib import Path

from fastapi.responses import FileResponse, Response

from core.platform.agents_store import logo_media_type

# 2x the largest on-screen logo (64 CSS px), so HiDPI screens stay sharp.
MAX_EDGE = 128
# Beyond this the conversion costs more than it saves; serve the original.
MAX_FRAMES = 400
_CACHE_ENTRIES = 96

_RASTER = {"image/gif", "image/webp", "image/png", "image/jpeg"}
_HEADERS = {"Cache-Control": "no-store"}

_log = logging.getLogger("zani.web")
_cache: OrderedDict[tuple, tuple[bytes, str] | None] = OrderedDict()
_lock = threading.Lock()


def logo_response(path: Path, *, still: bool = False) -> Response:
    media = logo_media_type(path)
    rendered = _rendered(path, media, still)
    if rendered is None:
        return FileResponse(path, media_type=media, headers=_HEADERS)
    data, out_media = rendered
    return Response(content=data, media_type=out_media, headers=_HEADERS)


def _rendered(path: Path, media: str, still: bool) -> tuple[bytes, str] | None:
    if media not in _RASTER:
        return None
    try:
        stat = path.stat()
    except OSError:
        return None
    key = (str(path), stat.st_mtime_ns, stat.st_size, still)
    with _lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    try:
        result = _render(path, media, still)
    except Exception:  # noqa: BLE001 - a bad image must still be served as-is
        _log.warning("Could not resize logo %s; serving original", path, exc_info=True)
        result = None
    with _lock:
        _cache[key] = result
        _cache.move_to_end(key)
        while len(_cache) > _CACHE_ENTRIES:
            _cache.popitem(last=False)
    return result


def _fit(width: int, height: int) -> tuple[int, int]:
    scale = min(1.0, MAX_EDGE / max(width, height, 1))
    return max(1, round(width * scale)), max(1, round(height * scale))


def _render(path: Path, media: str, still: bool) -> tuple[bytes, str] | None:
    from PIL import Image

    with Image.open(path) as image:
        frames = getattr(image, "n_frames", 1)
        animated = frames > 1 and not still
        size = _fit(*image.size)
        if size == image.size and (animated or frames == 1):
            return None  # already small enough, and nothing to freeze
        if animated and frames > MAX_FRAMES:
            return None

        buffer = io.BytesIO()
        if not animated:
            image.seek(0)
            frame = image.convert("RGBA").resize(size, Image.Resampling.LANCZOS)
            if media == "image/jpeg":
                frame.convert("RGB").save(buffer, "JPEG", quality=90)
                return buffer.getvalue(), "image/jpeg"
            frame.save(buffer, "PNG", optimize=True)
            return buffer.getvalue(), "image/png"

        loop = image.info.get("loop")
        out: list[Image.Image] = []
        durations: list[int] = []
        for index in range(frames):
            image.seek(index)
            durations.append(int(image.info.get("duration") or 100))
            out.append(image.convert("RGBA").resize(size, Image.Resampling.LANCZOS))

        options: dict = {"save_all": True, "append_images": out[1:], "duration": durations}
        # No loop field means the source plays once; keep that behaviour.
        if loop is not None:
            options["loop"] = loop
        if media == "image/webp":
            out[0].save(buffer, "WEBP", quality=85, **options)
            return buffer.getvalue(), "image/webp"
        if media == "image/png":  # APNG keeps full alpha
            out[0].save(buffer, "PNG", disposal=1, **options)
            return buffer.getvalue(), "image/png"
        out[0].save(buffer, "GIF", disposal=2, **options)
        return buffer.getvalue(), "image/gif"
