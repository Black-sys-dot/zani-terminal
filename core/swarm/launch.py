"""Connect a launching agent CLI to the swarm, and brief it.

Claude Code and Codex take the MCP server on the command line, so nothing in
the user's own config files changes. Other CLIs still join the swarm (cursor,
board, messages typed into their terminal) but are marked as not linked.
"""

from __future__ import annotations

import json
import os
import shlex

from core.swarm.hub import MASTER, Member, SwarmRun
from core.swarm.mcp_server import AUTO_ALLOWED


def _base(command: str) -> str:
    try:
        first = shlex.split(command)[0]
    except (ValueError, IndexError):
        return ""
    return os.path.basename(first).lower()


def mcp_url(base_url: str, member: Member) -> str:
    return f"{base_url.rstrip('/')}/swarm-mcp/{member.token}/mcp"


def system_brief(run: SwarmRun, member: Member) -> str:
    master = run.master()
    role = (
        "You are the MASTER (callsign LEAD). You plan, assign tasks with a reason, review and close rounds. You do not write code."
        if member.role == MASTER
        else f"You are a CHILD with callsign {member.callsign}. The master is {master.callsign if master else 'LEAD'}. Work on the tasks it assigns you."
    )
    return (
        "You are running inside a Zani Swarm: several AI agents work on this same codebase at the same time, "
        "and a human watches every move live in the Zani Harness. "
        f"{role} Mission: {run.goal}. "
        "Use the `zani` MCP tools: call situation first and whenever unsure; prefer zani open/edit/write for files; "
        "stay in the files you own; post to teammates; record contracts with note(kind='decision'); report with done. "
        "Lines starting with [zani] typed into your input come from the harness, not the human."
    )


def link_command(command: str, base_url: str, run: SwarmRun, member: Member) -> tuple[str, bool, str]:
    """Return (suffix to append to the agent command, linked, link kind).

    Linked CLIs also get their briefing as the initial prompt argument, so the
    harness never has to type it (typing into a startup dialog would answer it).
    """
    base = _base(command)
    url = mcp_url(base_url, member)
    brief = shlex.quote(kickoff_text(run, member, True))
    if base == "claude":
        config = json.dumps({"mcpServers": {"zani": {"type": "http", "url": url}}})
        allowed = " ".join(f"mcp__zani__{name}" for name in AUTO_ALLOWED)
        suffix = " ".join(
            [
                "--mcp-config",
                shlex.quote(config),
                "--allowedTools",
                shlex.quote(allowed),
                "--append-system-prompt",
                shlex.quote(system_brief(run, member)),
                "--",
                brief,
            ]
        )
        return suffix, True, "claude"
    if base == "codex":
        suffix = " ".join(
            [
                "-c",
                shlex.quote(f'mcp_servers.zani.url="{url}"'),
                "-c",
                shlex.quote("mcp_servers.zani.startup_timeout_sec=30"),
                "--",
                brief,
            ]
        )
        return suffix, True, "codex"
    return "", False, ""


def kickoff_text(run: SwarmRun, member: Member, linked: bool) -> str:
    if not linked:
        master = run.master()
        return (
            f"[zani] You are {member.callsign} in a Zani Swarm (several agents, one codebase, live). "
            f"Mission: {run.goal}. The master is {master.callsign if master else 'LEAD'}. "
            f"Read {run.discussion_path()} for the plan and your task, and stay inside the files it gives you."
        )
    if member.role == MASTER:
        children = [m for m in run.members.values() if m is not member]
        roster = ", ".join(f"{m.callsign} ({m.agent_name})" for m in children) or "nobody yet"
        return (
            f"[zani] You are LEAD, the master of this Zani Swarm. Mission: {run.goal}. "
            f"Your team: {roster}. Call the zani situation tool, look at the project, then call plan() with round 1: "
            "one task per child with owner, why, done_when and files. Keep everyone busy; do not write code yourself."
        )
    return (
        f"[zani] You are {member.callsign} in a Zani Swarm. Call the zani situation tool now: it tells you the mission, "
        "your task and why. If you have no task yet, wait; it will reach you."
    )
