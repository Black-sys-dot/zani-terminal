"""Session start policy shared by the HTTP layer."""

from __future__ import annotations

import os

from core.platform.agents_store import get_agent, load_settings
from core.platform.workspaces_store import get_workspace
from core.web.pty_pool import PtyPool, PtySession
from core.swarm.hub import get_hub
from core.swarm.launch import kickoff_text, link_command, model_flags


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
    base_url: str = "",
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
        pane_model = getattr(pane, "model", "") or ""
    elif pane_index is not None:
        raise ValueError("pane_index requires workspace_id")
    else:
        resolved = resolve_cwd(project, cwd)
        pane_model = ""

    # A pane of a workspace with a live swarm joins it: MCP link, identity, briefing.
    hub = get_hub()
    run = hub.get_run(workspace_id) if workspace_id else None
    member = run.by_pane(pane_index) if run is not None and pane_index is not None else None
    suffix, linked, kind = "", False, ""
    extra_env: dict[str, str] = {}
    if run is not None and member is not None:
        link_env: dict[str, str] = {}
        if base_url:
            suffix, linked, kind, link_env = link_command(command, base_url, run, member, resolved)
        extra_env = {
            "ZANI_SWARM": "1",
            "ZANI_SWARM_CALLSIGN": member.callsign,
            "ZANI_SWARM_ROLE": member.role,
            **link_env,
        }
        # Linked CLIs got the briefing as their initial prompt; others get it typed.
        member.kickoff_text = "" if linked else kickoff_text(run, member, linked)

    if member is not None and member.model:
        pane_model = member.model
    # The model goes first: some swarm suffixes end with "-- <briefing>".
    flags = model_flags(command, pane_model)
    if flags:
        suffix = f"{flags} {suffix}".strip()
    if member is not None:
        member.model = pane_model

    session = pool.start(
        agent_id=agent.id,
        agent_name=agent.name,
        command=command,
        cwd=resolved,
        workspace_id=workspace_id or "",
        pane_index=pane_index,
        extra_env=extra_env or None,
        command_suffix=suffix,
    )
    if run is not None and member is not None:
        hub.bind_session(run.workspace_id, member.pane_index, session.session_id, linked, kind)
    return session
