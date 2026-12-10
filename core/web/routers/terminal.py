"""WebSocket terminal bridge."""

from __future__ import annotations

import asyncio
import json
from contextlib import suppress

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect

from core.web.deps import get_pool_ws
from core.web.pty_pool import PtyPool
from core.web.security import is_allowed_origin

router = APIRouter(tags=["terminal"])


@router.websocket("/ws/terminal/{session_id}")
async def terminal_socket(
    websocket: WebSocket,
    session_id: str,
    pool: PtyPool = Depends(get_pool_ws),
):
    if not is_allowed_origin(
        websocket.headers.get("origin"),
        websocket.headers.get("host"),
    ):
        await websocket.close(code=1008)
        return

    await websocket.accept()
    session = pool.get(session_id)
    if session is None:
        with suppress(Exception):
            await websocket.close(code=4404)
        return
    if not session.try_attach():
        with suppress(Exception):
            await websocket.close(code=4409)
        return

    async def pump_output() -> None:
        while True:
            # Non-blocking poll rather than to_thread: cancelling a to_thread
            # read leaves the worker alive, and it can consume (and discard)
            # the first chunk after a re-attach.
            data = session.read_output(0)
            if data is None:
                return
            if data:
                await websocket.send_bytes(data)
                continue
            await asyncio.sleep(0.025)

    async def read_client() -> None:
        try:
            while True:
                message = await websocket.receive()
                if message.get("type") == "websocket.disconnect":
                    return
                raw = message.get("bytes")
                if raw:
                    session.write(raw)
                    continue
                text = message.get("text")
                if not text:
                    continue
                if text.startswith("{"):
                    try:
                        payload = json.loads(text)
                    except json.JSONDecodeError:
                        payload = None
                    if isinstance(payload, dict) and payload.get("type") == "resize":
                        session.resize(payload.get("cols", 80), payload.get("rows", 24))
                        continue
                session.write(text.encode("utf-8", errors="replace"))
        except WebSocketDisconnect:
            return

    pump = asyncio.create_task(pump_output())
    client = asyncio.create_task(read_client())
    try:
        _done, pending = await asyncio.wait(
            {pump, client},
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        for task in (pump, client):
            with suppress(asyncio.CancelledError, Exception):
                await task
    finally:
        # Keep the process alive so a refresh or dropped socket can re-attach.
        session.detach()
        with suppress(Exception):
            await websocket.close()
