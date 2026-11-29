"""Agent CRUD endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from core.platform.agents_store import (
    ZANI_BUILTIN_ID,
    add_agent,
    get_agent,
    load_agents,
    logo_media_type,
    remove_agent,
    resolve_logo,
    update_agent,
)
from core.web.deps import get_project
from core.web.schemas import AgentCreate, AgentOut, AgentUpdate

router = APIRouter(prefix="/api/agents", tags=["agents"])


@router.get("", response_model=list[AgentOut])
def list_agents(project: str = Depends(get_project)):
    return [AgentOut.from_agent(agent) for agent in load_agents(project)]


@router.post("", response_model=AgentOut)
def create_agent(body: AgentCreate, project: str = Depends(get_project)):
    try:
        agent = add_agent(project, body.name, body.command, body.logo_path)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return AgentOut.from_agent(agent)


@router.patch("/{agent_id}", response_model=AgentOut)
def edit_agent(agent_id: str, body: AgentUpdate, project: str = Depends(get_project)):
    try:
        agent = update_agent(
            project,
            agent_id,
            name=body.name,
            command=body.command,
            logo_path=body.logo_path,
        )
    except KeyError as exc:
        raise HTTPException(404, "Agent not found") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return AgentOut.from_agent(agent)


@router.get("/{agent_id}/logo")
def agent_logo(agent_id: str, project: str = Depends(get_project)):
    agent = get_agent(project, agent_id)
    if agent is None or not (agent.logo_path or "").strip():
        raise HTTPException(404, "Logo not found")
    try:
        path = resolve_logo(project, agent.logo_path)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return FileResponse(
        path,
        media_type=logo_media_type(path),
        headers={"Cache-Control": "no-store"},
    )


@router.delete("/{agent_id}")
def delete_agent(agent_id: str, project: str = Depends(get_project)):
    if agent_id == ZANI_BUILTIN_ID:
        raise HTTPException(400, "Cannot remove built-in Zani agent")
    if not remove_agent(project, agent_id):
        raise HTTPException(404, "Agent not found")
    return {"ok": True}
