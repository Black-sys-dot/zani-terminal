"""Workspace CRUD endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from core.platform.workspaces_store import (
    create_workspace,
    load_workspaces,
    remove_workspace,
)
from core.web.deps import get_pool, get_project
from core.web.pty_pool import PtyPool
from core.web.schemas import WorkspaceCreate, WorkspaceOut

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


@router.get("", response_model=list[WorkspaceOut])
def list_workspaces(project: str = Depends(get_project)):
    return [WorkspaceOut.from_workspace(workspace) for workspace in load_workspaces(project)]


@router.post("", response_model=WorkspaceOut)
def create(body: WorkspaceCreate, project: str = Depends(get_project)):
    try:
        workspace = create_workspace(
            project,
            name=body.name,
            slots=body.slots,
            panes=body.panes,
            cwd=body.cwd,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return WorkspaceOut.from_workspace(workspace)


@router.delete("/{workspace_id}")
def delete_workspace(
    workspace_id: str,
    project: str = Depends(get_project),
    pool: PtyPool = Depends(get_pool),
):
    if not remove_workspace(project, workspace_id):
        raise HTTPException(404, "Workspace not found")
    pool.drop_workspace(workspace_id)
    return {"ok": True}
