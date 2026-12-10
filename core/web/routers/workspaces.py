"""Workspace CRUD endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from core.platform.agents_store import resolve_logo
from core.platform.workspaces_store import (
    create_workspace_folder,
    create_workspace,
    get_workspace,
    load_workspaces,
    load_workspace_folders,
    reorder_workspaces,
    remove_workspace,
    remove_workspace_folder,
    update_workspace,
    update_workspace_folder,
)
from core.web.deps import get_pool, get_project
from core.web.logo_response import logo_response
from core.web.pty_pool import PtyPool
from core.web.schemas import (
    WorkspaceCreate,
    WorkspaceFolderCreate,
    WorkspaceFolderOut,
    WorkspaceFolderUpdate,
    WorkspaceOut,
    WorkspaceUpdate,
)

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])


@router.get("/folders", response_model=list[WorkspaceFolderOut])
def list_folders(project: str = Depends(get_project)):
    return [
        WorkspaceFolderOut(id=folder.id, name=folder.name, color=folder.color)
        for folder in load_workspace_folders(project)
    ]


@router.post("/folders", response_model=WorkspaceFolderOut)
def create_folder(body: WorkspaceFolderCreate, project: str = Depends(get_project)):
    try:
        folder = create_workspace_folder(project, body.name, color=body.color or "")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return WorkspaceFolderOut(id=folder.id, name=folder.name, color=folder.color)


@router.patch("/folders/{folder_id}", response_model=WorkspaceFolderOut)
def patch_folder(folder_id: str, body: WorkspaceFolderUpdate, project: str = Depends(get_project)):
    try:
        folder = update_workspace_folder(project, folder_id, name=body.name, color=body.color)
    except KeyError as exc:
        raise HTTPException(404, "Workspace folder not found") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return WorkspaceFolderOut(id=folder.id, name=folder.name, color=folder.color)


@router.delete("/folders/{folder_id}")
def delete_folder(folder_id: str, project: str = Depends(get_project)):
    if not remove_workspace_folder(project, folder_id):
        raise HTTPException(404, "Workspace folder not found")
    return {"ok": True}


@router.put("/order", response_model=list[WorkspaceOut])
def set_workspace_order(order: list[str], project: str = Depends(get_project)):
    workspaces = reorder_workspaces(project, order)
    return [WorkspaceOut.from_workspace(ws) for ws in workspaces]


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
            pane_cwds=body.pane_cwds,
            icon=body.icon,
            logo_path=body.logo_path,
            folder_id=body.folder_id,
            emblem=body.emblem,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return WorkspaceOut.from_workspace(workspace)


@router.get("/{workspace_id}/logo")
def workspace_logo(
    workspace_id: str,
    still: bool = False,
    project: str = Depends(get_project),
):
    workspace = get_workspace(project, workspace_id)
    if workspace is None or not (workspace.logo_path or "").strip():
        raise HTTPException(404, "Logo not found")
    try:
        path = resolve_logo(project, workspace.logo_path)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    return logo_response(path, still=still)


@router.patch("/{workspace_id}", response_model=WorkspaceOut)
def patch_workspace(
    workspace_id: str,
    body: WorkspaceUpdate,
    project: str = Depends(get_project),
):
    if all(
        value is None
        for value in (
            body.name,
            body.slots,
            body.panes,
            body.cwd,
            body.pane_cwds,
            body.icon,
            body.logo_path,
            body.folder_id,
            body.emblem,
        )
    ):
        raise HTTPException(400, "No workspace changes supplied")
    try:
        workspace = update_workspace(
            project,
            workspace_id,
            name=body.name,
            slots=body.slots,
            panes=body.panes,
            cwd=body.cwd,
            pane_cwds=body.pane_cwds,
            icon=body.icon,
            logo_path=body.logo_path,
            folder_id=body.folder_id,
            emblem=body.emblem,
        )
    except KeyError as exc:
        raise HTTPException(404, "Workspace not found") from exc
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
