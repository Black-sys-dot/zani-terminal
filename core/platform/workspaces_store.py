"""Project-local workspaces: named grids of agent panes.

A workspace is user data stored at ``<project>/.zani/workspaces.json``. It
contains only the configuration (name, slot count, pane agent IDs, cwd); the
PTY sessions that run it are ephemeral and live in the backend's PtyPool.
"""

from __future__ import annotations

import json
import os
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

from core.platform.agents_store import load_agents
from core.platform.jsonio import (
    atomic_write_text,
    project_lock,
    read_json,
    resolve_project_dir,
)

WORKSPACES_SCHEMA_VERSION = 1
VALID_SLOTS = (1, 2, 4, 6, 8)
_MAX_NAME = 80


@dataclass
class WorkspacePane:
    agent_id: str


@dataclass
class Workspace:
    id: str
    name: str
    slots: int
    panes: list[WorkspacePane] = field(default_factory=list)
    cwd: str = ""
    created_at: float = 0.0


def _text(value: object) -> str:
    if isinstance(value, str):
        return value.strip()
    return ""


def _workspaces_path(root: Path) -> Path:
    return root / ".zani" / "workspaces.json"


def _parse_panes(value: object) -> list[WorkspacePane]:
    if not isinstance(value, list):
        return []
    panes: list[WorkspacePane] = []
    for row in value:
        if isinstance(row, str):
            agent_id = row.strip()
        elif isinstance(row, dict):
            agent_id = _text(row.get("agent_id")) or _text(row.get("id"))
        else:
            continue
        if agent_id:
            panes.append(WorkspacePane(agent_id=agent_id))
    return panes


def _parse_workspace(row: object) -> Workspace | None:
    if not isinstance(row, dict):
        return None
    workspace_id = _text(row.get("id"))
    if not workspace_id:
        return None
    slots = row.get("slots")
    if isinstance(slots, bool) or not isinstance(slots, int) or slots not in VALID_SLOTS:
        return None
    panes = _parse_panes(row.get("panes"))
    if len(panes) != slots:
        return None
    created = row.get("created_at")
    try:
        created_at = float(created) if created is not None else 0.0
    except (TypeError, ValueError):
        created_at = 0.0
    return Workspace(
        id=workspace_id,
        name=_text(row.get("name")) or workspace_id,
        slots=slots,
        panes=panes,
        cwd=_text(row.get("cwd")),
        created_at=created_at,
    )


def _read_workspaces(root: Path) -> list[Workspace]:
    data = read_json(_workspaces_path(root))
    if isinstance(data, dict):
        rows = data.get("workspaces")
    elif isinstance(data, list):
        rows = data
    else:
        rows = None
    if not isinstance(rows, list):
        return []
    out: list[Workspace] = []
    seen: set[str] = set()
    for row in rows:
        workspace = _parse_workspace(row)
        if workspace is None or workspace.id in seen:
            continue
        seen.add(workspace.id)
        out.append(workspace)
    return out


def _write_workspaces(root: Path, workspaces: list[Workspace]) -> None:
    existing = read_json(_workspaces_path(root))
    payload = dict(existing) if isinstance(existing, dict) else {}
    payload["workspaces"] = [asdict(workspace) for workspace in workspaces]
    payload.setdefault("schema_version", WORKSPACES_SCHEMA_VERSION)
    atomic_write_text(
        _workspaces_path(root),
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
    )


def _validate_cwd(cwd: object, root: Path) -> str:
    raw = _text(cwd)
    if not raw:
        return str(root)
    path = os.path.abspath(os.path.expanduser(raw))
    if not os.path.isdir(path):
        raise ValueError(f"Directory does not exist: {path}")
    return path


def load_workspaces(project_path: str) -> list[Workspace]:
    root = resolve_project_dir(project_path)
    if not (root / ".zani").is_dir():
        return []
    with project_lock(root):
        return _read_workspaces(root)


def get_workspace(project_path: str, workspace_id: str) -> Workspace | None:
    target = _text(workspace_id)
    if not target:
        return None
    return next(
        (workspace for workspace in load_workspaces(project_path) if workspace.id == target),
        None,
    )


def create_workspace(
    project_path: str,
    *,
    name: str = "",
    slots: int,
    panes: list[str],
    cwd: str | None = None,
) -> Workspace:
    root = resolve_project_dir(project_path)
    if isinstance(slots, bool) or not isinstance(slots, int) or slots not in VALID_SLOTS:
        raise ValueError("Workspace slots must be 1, 2, 4, 6, or 8")
    if not isinstance(panes, list):
        raise ValueError("Workspace panes must be a list")
    if len(panes) != slots:
        raise ValueError(f"Workspace needs exactly {slots} panes")

    # load_agents takes the project lock itself; do this before the workspace
    # write lock so the two locks never nest.
    known_agents = {agent.id for agent in load_agents(project_path)}
    parsed_panes: list[WorkspacePane] = []
    for value in panes:
        agent_id = _text(value)
        if not agent_id:
            raise ValueError("Workspace pane agent is required")
        if agent_id not in known_agents:
            raise ValueError(f"Unknown agent: {agent_id}")
        parsed_panes.append(WorkspacePane(agent_id=agent_id))

    workspace_cwd = _validate_cwd(cwd, root)

    with project_lock(root):
        workspaces = _read_workspaces(root)
        workspace_name = _text(name) or f"Workspace {len(workspaces) + 1}"
        if len(workspace_name) > _MAX_NAME:
            workspace_name = workspace_name[:_MAX_NAME]
        workspace = Workspace(
            id=f"ws_{uuid.uuid4().hex[:10]}",
            name=workspace_name,
            slots=slots,
            panes=parsed_panes,
            cwd=workspace_cwd,
            created_at=time.time(),
        )
        workspaces.append(workspace)
        _write_workspaces(root, workspaces)
        return workspace


def remove_workspace(project_path: str, workspace_id: str) -> bool:
    target = _text(workspace_id)
    if not target:
        return False
    root = resolve_project_dir(project_path)
    if not (root / ".zani").is_dir():
        return False
    with project_lock(root):
        workspaces = _read_workspaces(root)
        if not any(workspace.id == target for workspace in workspaces):
            return False
        _write_workspaces(
            root,
            [workspace for workspace in workspaces if workspace.id != target],
        )
        return True
