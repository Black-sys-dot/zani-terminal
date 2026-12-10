"""Project selection for the desktop shell and multi-project web mode."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request

from core.platform.agents_store import migrate_external_logos
from core.platform.jsonio import resolve_project_dir
from core.web.deps import get_pool, get_project
from core.web.pty_pool import PtyPool
from core.web.schemas import ProjectOut, ProjectUpdate

log = logging.getLogger("zani.web")

router = APIRouter(prefix="/api/project", tags=["project"])


@router.get("", response_model=ProjectOut)
def current_project(project: str = Depends(get_project)):
    return ProjectOut(path=project)


@router.post("", response_model=ProjectOut)
def switch_project(
    body: ProjectUpdate,
    request: Request,
    pool: PtyPool = Depends(get_pool),
):
    try:
        path = resolve_project_dir(body.path)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    if not path.is_dir():
        raise HTTPException(400, f"Directory does not exist: {path}")

    # Sessions belong to the project they were launched in; end them when the
    # harness switches context.
    for session in pool.list_sessions():
        pool.drop(session.session_id)

    try:
        migrate_external_logos(str(path))
    except Exception:
        log.exception("Could not migrate agent logos for %s", path)

    request.app.state.project_path = str(path)
    return ProjectOut(path=str(path))
