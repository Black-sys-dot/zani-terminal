"""Origin policy for the local harness API.

The server hands out shell sessions, so it must never accept cross-origin
browser traffic by default. Same-origin requests (including the Vite dev proxy)
need no CORS headers at all. Operators can widen the policy with
``ZANI_WEB_ORIGINS`` (comma-separated exact origins).
"""

from __future__ import annotations

import os
from urllib.parse import urlsplit

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

_LOCAL_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def configured_origins() -> list[str]:
    raw = os.getenv("ZANI_WEB_ORIGINS", "")
    return [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]


def _hostname(value: str | None) -> str:
    if not value:
        return ""
    text = value.strip()
    if text.startswith("["):
        end = text.find("]")
        if end != -1:
            return text[1:end].lower()
    return text.split(":", 1)[0].lower()


def is_allowed_origin(origin: str | None, host_header: str | None) -> bool:
    """Allow same-host and loopback origins; reject everything else."""
    if not origin:
        return True
    origin = origin.strip().rstrip("/")
    if origin in configured_origins():
        return True
    parts = urlsplit(origin)
    if parts.scheme not in ("http", "https"):
        return False
    origin_host = (parts.hostname or "").lower()
    if origin_host in _LOCAL_HOSTS:
        return True
    request_host = _hostname(host_header)
    return bool(request_host) and origin_host == request_host


def install_cors(app: FastAPI) -> None:
    origins = configured_origins()
    if not origins:
        return
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
