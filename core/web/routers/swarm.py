"""Swarm endpoints: start/stop a run, the live snapshot socket, and file views."""

from __future__ import annotations

import asyncio
import re
import time
import os
from contextlib import suppress

from fastapi import APIRouter, Depends, HTTPException, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from core.platform.agents_store import get_agent
from core.platform.workspaces_store import MAX_SLOTS, get_workspace, set_pane_model, set_workspace_roster
from core.swarm.hub import SwarmError, get_hub
from core.swarm.models import list_models
from core.web.schemas import WorkspaceOut
from core.web.deps import get_project
from core.web.security import is_allowed_origin

router = APIRouter(tags=["swarm"])


class SwarmStart(BaseModel):
    goal: str
    master_pane: int = 0
    check_command: str = ""
    auto_approve: bool = True
    mode: str = "horizontal"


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
                "model": pane.model,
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
            auto_approve=body.auto_approve,
            mode=body.mode,
        )
    except SwarmError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"snapshot": get_hub().snapshot(workspace_id)}


class ModePick(BaseModel):
    mode: str


class ModelPick(BaseModel):
    pane: int
    model: str = ""


class RosterPane(BaseModel):
    agent_id: str
    cwd: str = ""
    model: str = ""


class Roster(BaseModel):
    panes: list[RosterPane]


@router.get("/api/swarm/models/{agent_id}")
def swarm_models(agent_id: str, refresh: bool = False, project: str = Depends(get_project)):
    agent = get_agent(project, agent_id)
    if agent is None:
        raise HTTPException(404, "Unknown agent")
    return list_models(agent.command or "", refresh=refresh)


@router.post("/api/swarm/{workspace_id}/mode")
def swarm_mode(workspace_id: str, body: ModePick):
    """Switch horizontal/vertical, also mid-run (work under way carries on)."""
    try:
        live = get_hub().set_mode(workspace_id, body.mode)
    except SwarmError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"live": live, "mode": body.mode}


@router.post("/api/swarm/{workspace_id}/model")
def swarm_model(workspace_id: str, body: ModelPick, project: str = Depends(get_project)):
    """Pick the model a pane's agent runs on. During a run the switch waits for a quiet moment."""
    try:
        workspace = set_pane_model(project, workspace_id, body.pane, body.model)
    except KeyError as exc:
        raise HTTPException(404, "Unknown workspace") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    model = workspace.panes[body.pane].model
    applied = get_hub().request_model(workspace_id, body.pane, model)
    return {"applied": applied, "model": model, "workspace": WorkspaceOut.from_workspace(workspace)}


@router.put("/api/swarm/{workspace_id}/roster")
def swarm_roster(workspace_id: str, body: Roster, project: str = Depends(get_project)):
    """Add or remove agents (between runs). Up to MAX_SLOTS agents."""
    if get_hub().get_run(workspace_id) is not None:
        raise HTTPException(409, "End the run before adding or removing agents.")
    if len(body.panes) > MAX_SLOTS:
        raise HTTPException(400, f"A swarm can have at most {MAX_SLOTS} agents.")
    try:
        workspace = set_workspace_roster(project, workspace_id, [p.model_dump() for p in body.panes])
    except KeyError as exc:
        raise HTTPException(404, "Unknown workspace") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"workspace": WorkspaceOut.from_workspace(workspace)}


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


@router.post("/api/swarm/{workspace_id}/continue")
def swarm_continue(workspace_id: str, body: HumanMessage):
    try:
        get_hub().continue_run(workspace_id, body.text)
    except SwarmError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"ok": True}


MAX_ATTACHMENT = 25 * 1024 * 1024
ATTACH_DIR = os.path.join(".zani", "swarm", "attachments")


@router.post("/api/swarm/{workspace_id}/attach")
async def swarm_attach(workspace_id: str, request: Request, name: str = "pasted", project: str = Depends(get_project)):
    """Save a pasted or dropped file inside the workspace folder (under .zani/,
    which the swarm's file tree and watcher skip) so every agent can open it
    without a permission prompt. Returns the project-relative path."""
    workspace = get_workspace(project, workspace_id)
    if workspace is None:
        raise HTTPException(404, "Unknown workspace")
    cwd = workspace.cwd or project
    if not os.path.isdir(cwd):
        raise HTTPException(400, f"Workspace folder does not exist: {cwd}")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_ATTACHMENT:
            raise HTTPException(413, "Attachments can be at most 25 MB")
    if not data:
        raise HTTPException(400, "Empty file")
    base = os.path.basename(name.replace("\\", "/")).strip() or "pasted"
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", base).strip(".-")[:80] or "pasted"
    rel = os.path.join(ATTACH_DIR, f"{time.strftime('%H%M%S')}-{os.urandom(2).hex()}-{base}")
    folder = os.path.join(cwd, ATTACH_DIR)
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(cwd, rel), "wb") as handle:
        handle.write(data)
    return {"path": rel.replace(os.sep, "/")}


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

    def fresh(message: dict) -> bool:
        # An effect that waited too long is history; replaying it makes cursors jump around.
        at = (message.get("fx") or {}).get("at") if isinstance(message.get("fx"), dict) else message.get("at")
        return not isinstance(at, (int, float)) or time.time() - at < 4.0

    async def snapshot() -> dict:
        # Built in a worker thread: it takes the hub lock, which must never block the event loop.
        return {"type": "snapshot", "snapshot": await asyncio.to_thread(hub.snapshot, workspace_id)}

    async def pump() -> None:
        await websocket.send_json(await snapshot())
        while True:
            message = await listener.queue.get()
            if message["type"] == "fx":
                if fresh(message):
                    await websocket.send_json(message)
                continue
            # Coalesce bursts of changes into one snapshot.
            await asyncio.sleep(0.2)
            while not listener.queue.empty():
                extra = listener.queue.get_nowait()
                if extra["type"] == "fx" and fresh(extra):
                    await websocket.send_json(extra)
            await websocket.send_json(await snapshot())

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
