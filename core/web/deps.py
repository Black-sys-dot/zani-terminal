"""Shared FastAPI dependencies."""

from __future__ import annotations

from fastapi import Request, WebSocket

from core.web.pty_pool import PtyPool


def get_project(request: Request) -> str:
    return request.app.state.project_path


def get_pool(request: Request) -> PtyPool:
    return request.app.state.pty_pool


def get_pool_ws(websocket: WebSocket) -> PtyPool:
    return websocket.app.state.pty_pool
