"""Session start policy shared by the HTTP layer."""

from __future__ import annotations

import os

from core.platform.agents_store import get_agent, load_settings
from core.platform.workspaces_store import get_workspace
from core.web.pty_pool import PtyPool, PtySession


def _require_dir(value: str) -> str:
    path = os.path.abspath(os.path.expanduser(value))
    if not os.path.isdir(path):
        raise FileNotFoundError(f"Directory does not exist: {path}")
    return path


def resolve_cwd(project: str, requested: str | None) -> str:
    raw = (requested or "").strip()
    settings = load_settings(project)
    # global_cwd locks every ad-hoc session to the project even if the client
    # sends a different directory.
    if settings.global_cwd or not raw:
        raw = project
    if "\x00" in raw or "\n" in raw or "\r" in raw:
        raise ValueError("Invalid directory")
    path = os.path.abspath(os.path.expanduser(raw))
    if not os.path.isdir(path):
        raise FileNotFoundError(f"Directory does not exist: {path}")
    return path


def start_session(
    project: str,
    pool: PtyPool,
    *,
    agent_id: str,
    cwd: str | None,
    workspace_id: str | None = None,
    pane_index: int | None = None,
) -> PtySession:
    agent = get_agent(project, agent_id)
    if agent is None:
        raise KeyError(f"Unknown agent '{agent_id}'.")
    command = (agent.command or "").strip()
    if not command:
        raise ValueError("Agent command is empty")

    if workspace_id:
        workspace = get_workspace(project, workspace_id)
        if workspace is None:
            raise KeyError(f"Unknown workspace '{workspace_id}'.")
        if (
            pane_index is None
            or not isinstance(pane_index, int)
            or pane_index < 0
            or pane_index >= workspace.slots
        ):
            raise ValueError("Invalid workspace pane index")
        pane = workspace.panes[pane_index]
        if pane.agent_id != agent.id:
            raise ValueError("Agent does not match the workspace pane")
        base = _require_dir(workspace.cwd) if workspace.cwd else _require_dir(project)
        resolved = _require_dir(pane.cwd) if pane.cwd else base
    elif pane_index is not None:
        raise ValueError("pane_index requires workspace_id")
    else:
        resolved = resolve_cwd(project, cwd)

    return pool.start(
        agent_id=agent.id,
        agent_name=agent.name,
        command=command,
        cwd=resolved,
        workspace_id=workspace_id or "",
        pane_index=pane_index,
    )
