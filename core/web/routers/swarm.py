"""Swarm endpoints: start/stop a run, the live snapshot socket, and file views."""

from __future__ import annotations

import asyncio
import os
from contextlib import suppress

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from core.platform.agents_store import get_agent
from core.platform.workspaces_store import get_workspace
from core.swarm.hub import SwarmError, get_hub
from core.web.deps import get_project
from core.web.security import is_allowed_origin

router = APIRouter(tags=["swarm"])


class SwarmStart(BaseModel):
    goal: str
    master_pane: int = 0
    check_command: str = ""


class HumanMessage(BaseModel):
    to: str = "master"
    text: str


@router.get("/api/swarm/{workspace_id}")
def swarm_state(workspace_id: str):
    return {"snapshot": get_hub().snapshot(workspace_id)}


@router.post("/api/swarm/{workspace_id}/start")
def swarm_start(workspace_id: str, body: SwarmStart, project: str = Depends(get_project)):
    workspace = get_workspace(project, workspace_id)
    if workspace is None:
        raise HTTPException(404, "Unknown workspace")
    cwd = workspace.cwd or project
    if not os.path.isdir(cwd):
        raise HTTPException(400, f"Workspace folder does not exist: {cwd}")
    panes = []
    for pane in workspace.panes:
        agent = get_agent(project, pane.agent_id)
        panes.append(
            {
                "agent_id": pane.agent_id,
                "agent_name": agent.name if agent else "agent",
                "command": agent.command if agent else "",
            }
        )
    try:
        get_hub().create_run(
            workspace_id=workspace.id,
            workspace_name=workspace.name,
            cwd=cwd,
            goal=body.goal,
            check_command=body.check_command,
            master_pane=body.master_pane,
            panes=panes,
        )
    except SwarmError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"snapshot": get_hub().snapshot(workspace_id)}


@router.post("/api/swarm/{workspace_id}/stop")
def swarm_stop(workspace_id: str):
    get_hub().stop_run(workspace_id)
    return {"ok": True}


@router.post("/api/swarm/{workspace_id}/say")
def swarm_say(workspace_id: str, body: HumanMessage):
    try:
        get_hub().human_post(workspace_id, body.to, body.text)
    except SwarmError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"ok": True}


@router.get("/api/swarm/{workspace_id}/tree")
def swarm_tree(workspace_id: str):
    return {"files": get_hub().list_tree(workspace_id)}


@router.get("/api/swarm/{workspace_id}/file")
def swarm_file(workspace_id: str, path: str):
    try:
        return get_hub().read_for_ui(workspace_id, path)
    except SwarmError as exc:
        raise HTTPException(400, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.websocket("/ws/swarm/{workspace_id}")
async def swarm_socket(websocket: WebSocket, workspace_id: str):
    if not is_allowed_origin(websocket.headers.get("origin"), websocket.headers.get("host")):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    hub = get_hub()
    listener = hub.subscribe(workspace_id, asyncio.get_running_loop())

    async def watch_client() -> None:
        # The UI never sends anything; this only notices the socket closing,
        # so the handler cannot outlive its connection (or a server shutdown).
        while True:
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                return

    async def pump() -> None:
        await websocket.send_json({"type": "snapshot", "snapshot": hub.snapshot(workspace_id)})
        while True:
            message = await listener.queue.get()
            if message["type"] == "fx":
                await websocket.send_json(message)
                continue
            # Coalesce bursts of changes into one snapshot.
            await asyncio.sleep(0.12)
            while not listener.queue.empty():
                extra = listener.queue.get_nowait()
                if extra["type"] == "fx":
                    await websocket.send_json(extra)
            await websocket.send_json({"type": "snapshot", "snapshot": hub.snapshot(workspace_id)})

    tasks = [asyncio.create_task(watch_client()), asyncio.create_task(pump())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError, WebSocketDisconnect, RuntimeError, Exception):
                await task
        hub.unsubscribe(workspace_id, listener)
        with suppress(Exception):
            await websocket.close()
