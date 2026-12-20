"""Connect a launching agent CLI to the swarm, and brief it.

Claude Code and Codex take the MCP server on the command line, so nothing in
the user's own config files changes. Antigravity only reads MCP servers from
its user-wide config (Grok, also installed as cursor-agent, likewise), so a
launch makes sure that file has a "zani-swarm" entry (Command Code too): a stdio bridge (core/swarm/bridge.py) that reaches this agent's own
endpoint through ZANI_SWARM_MCP_URL, and is inert outside a Zani Swarm. Other
CLIs still join the swarm (cursor, board, messages typed into their terminal)
but are marked as not linked.
"""

from __future__ import annotations

import json
import os
import shlex
import shutil
import sys
import tempfile
import time
import tomllib
from contextlib import contextmanager
from pathlib import Path

from core.swarm.hub import MASTER, Member, SwarmRun
from core.swarm.mcp_server import AUTO_ALLOWED


def _base(command: str) -> str:
    try:
        first = shlex.split(command)[0]
    except (ValueError, IndexError):
        return ""
    return os.path.basename(first).lower()


# Antigravity: user-wide MCP config and the server name the entry uses there.
AGY_MCP_CONFIG = Path.home() / ".gemini" / "config" / "mcp_config.json"
AGY_SERVER = "zani-swarm"
AGY_NOTE = (
    "Zani Swarm (Zani Harness). Only for agents launched by the Zani Harness desktop app in "
    "Zani Swarm mode; it is not Antigravity's own swarm or subagent feature. Outside a Zani "
    "Swarm the bridge has no tools and does nothing. Added by Zani Harness; safe to remove."
)


# Grok CLI (also installed as `cursor-agent`): user-wide TOML config.
GROK_CONFIG = Path.home() / ".grok" / "config.toml"
GROK_BEGIN = "# >>> zani-swarm (managed by Zani Harness) >>>"
GROK_END = "# <<< zani-swarm <<<"


def server_name(kind: str) -> str:
    """The MCP server name the agent sees the swarm tools under."""
    return AGY_SERVER if kind in ("agy", "grok", "cmd") else "zani"


def bridge_command() -> tuple[str, list[str]]:
    """How to start the stdio bridge from this backend (packaged or from source)."""
    if getattr(sys, "frozen", False):
        return sys.executable, ["--swarm-bridge"]
    return sys.executable, ["-I", str(Path(__file__).with_name("bridge.py"))]


# Command Code (`cmd`): user-wide JSON config, same shape as Antigravity's.
CMD_MCP_CONFIG = Path.home() / ".commandcode" / "mcp.json"
CMD_NOTE = AGY_NOTE.replace("Antigravity's", "Command Code's")


def ensure_agy_entry(path: Path = AGY_MCP_CONFIG) -> bool:
    """Make sure Antigravity's user-wide MCP config has the Zani Swarm bridge."""
    return _ensure_json_entry(path, AGY_NOTE)


def ensure_cmd_entry(path: Path = CMD_MCP_CONFIG) -> bool:
    """Make sure Command Code's user-wide MCP config has the Zani Swarm bridge."""
    return _ensure_json_entry(path, CMD_NOTE)


def _ensure_json_entry(path: Path, note: str) -> bool:
    """Add or refresh the "zani-swarm" bridge in an `mcpServers` JSON config.

    Other servers in the file are kept as they are. Returns False (agent stays
    unlinked) when the file exists but cannot be parsed, rather than risk it.
    """
    command, args = bridge_command()
    entry = {"command": command, "args": args, "description": note}
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    except (OSError, ValueError):
        return False
    if not isinstance(data, dict):
        return False
    servers = data.setdefault("mcpServers", {})
    if not isinstance(servers, dict):
        return False
    current = servers.get(AGY_SERVER)
    if isinstance(current, dict) and {k: current.get(k) for k in entry} == entry and not current.get("disabled"):
        return True
    merged = dict(current) if isinstance(current, dict) else {}
    merged.update(entry)
    merged.pop("disabled", None)
    servers[AGY_SERVER] = merged
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".mcp_config.", suffix=".json")
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
            handle.write("\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    except OSError:
        return False
    return True


def _grok_block() -> str:
    command, args = bridge_command()
    return "\n".join(
        [
            GROK_BEGIN,
            "# Zani Swarm: only for agents launched by the Zani Harness desktop app in Zani Swarm mode.",
            "# Not Grok's own swarm, team or subagent feature. Outside a Zani Swarm the bridge has no",
            "# tools and does nothing. Safe to remove; Zani adds it back when it next launches Grok in a swarm.",
            f"[mcp_servers.{AGY_SERVER}]",
            f"command = {json.dumps(command)}",
            f"args = [{', '.join(json.dumps(a) for a in args)}]",
            'env = { ZANI_SWARM_MCP_URL = "${ZANI_SWARM_MCP_URL:-}" }',
            "startup_timeout_sec = 30",
            GROK_END,
        ]
    )


def ensure_grok_entry(path: Path = GROK_CONFIG) -> bool:
    """Make sure Grok's user config has the Zani Swarm bridge, in a marked block.

    Only the marked block is ever rewritten. Leaves the file alone (agent stays
    unlinked) if it does not parse, or if the user defined zani-swarm themselves.
    """
    try:
        text = path.read_text(encoding="utf-8") if path.exists() else ""
        tomllib.loads(text)
    except (OSError, ValueError):
        return False
    block = _grok_block()
    if GROK_BEGIN in text and GROK_END in text:
        start = text.index(GROK_BEGIN)
        end = text.index(GROK_END, start) + len(GROK_END)
        if text[start:end] == block:
            return True
        new = text[:start] + block + text[end:]
    else:
        servers = tomllib.loads(text).get("mcp_servers", {})
        if isinstance(servers, dict) and AGY_SERVER in servers:
            return True  # the user's own definition; leave it
        new = (text.rstrip("\n") + "\n\n" if text.strip() else "") + block + "\n"
    try:
        tomllib.loads(new)
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".config.", suffix=".toml")
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(new)
        if path.exists():
            os.chmod(tmp, path.stat().st_mode & 0o777)
        os.replace(tmp, path)
    except (OSError, ValueError):
        return False
    return True


def _resolves_under(base: str, marker: str) -> bool:
    found = shutil.which(base) if base else None
    return bool(found) and marker in os.path.realpath(found)


def _is_grok(base: str) -> bool:
    if base in ("grok", "gork"):
        return True
    found = shutil.which(base) if base else None
    return bool(found) and f"{os.sep}.grok{os.sep}" in os.path.realpath(found)


def mcp_url(base_url: str, member: Member) -> str:
    return f"{base_url.rstrip('/')}/swarm-mcp/{member.token}/mcp"


def system_brief(run: SwarmRun, member: Member, kind: str = "") -> str:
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
        "This is the Zani Harness's multi-agent mode, not your CLI's own swarm or subagent feature. "
        f"Use the `{server_name(kind)}` MCP tools: call situation first and whenever unsure; prefer its open/edit/write for files; "
        "stay in the files you own; post to teammates; record contracts with note(kind='decision'); report with done. "
        "Lines starting with [zani] typed into your input come from the harness, not the human."
    )


def claude_config_path() -> Path:
    base = os.environ.get("CLAUDE_CONFIG_DIR")
    return Path(base) / ".claude.json" if base else Path.home() / ".claude.json"


@contextmanager
def _claude_lock(path: Path, wait: float = 3.0, stale: float = 10.0):
    """Hold Claude Code's own `<config>.lock` directory while writing its config."""
    lock = path.with_name(path.name + ".lock")
    deadline = time.monotonic() + wait
    while True:
        try:
            os.mkdir(lock)
            break
        except FileExistsError:
            try:
                if time.time() - lock.stat().st_mtime > stale:
                    os.rmdir(lock)  # left behind by a crashed writer
                    continue
            except OSError:
                pass
            if time.monotonic() > deadline:
                raise TimeoutError(str(lock)) from None
            time.sleep(0.05)
    try:
        yield
    finally:
        try:
            os.rmdir(lock)
        except OSError:
            pass


def trust_claude_folder(folder: str, path: Path | None = None) -> bool:
    """Record `folder` as trusted for Claude Code, as its trust dialog would.

    Claude Code has no flag for this: the dialog is skipped only for folders
    marked in its config. Only that one key of that one project is touched.
    """
    path = path or claude_config_path()
    try:
        with _claude_lock(path):
            return _trust_claude_locked(folder, path)
    except (OSError, ValueError, TimeoutError):
        return False


def _trust_claude_locked(folder: str, path: Path) -> bool:
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        if not isinstance(data, dict):
            return False
        projects = data.setdefault("projects", {})
        if not isinstance(projects, dict):
            return False
        entry = projects.setdefault(folder, {})
        if not isinstance(entry, dict):
            return False
        if entry.get("hasTrustDialogAccepted") is True:
            return True
        entry["hasTrustDialogAccepted"] = True
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".claude.json.", suffix=".zani")
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, indent=2)
        os.chmod(tmp, (path.stat().st_mode & 0o777) if path.exists() else 0o600)
        os.replace(tmp, path)
    except (OSError, ValueError):
        return False
    return True


def auto_flags(kind: str, folder: str) -> list[str]:
    """Each CLI's own switches for "never ask me", plus folder trust where a flag exists."""
    if kind == "claude":
        return [
            "--dangerously-skip-permissions",
            "--settings",
            shlex.quote(json.dumps({"skipDangerousModePermissionPrompt": True})),
        ]
    if kind == "codex":
        return [
            "--dangerously-bypass-approvals-and-sandbox",
            "-c",
            shlex.quote(f"projects.{json.dumps(folder)}.trust_level=\"trusted\""),
        ]
    if kind == "agy":
        return ["--dangerously-skip-permissions"]  # trust goes in its --settings
    if kind == "grok":
        return ["--always-approve"]
    if kind == "cmd":
        return ["--yolo", "--trust"]
    return []


def link_command(
    command: str, base_url: str, run: SwarmRun, member: Member, cwd: str = ""
) -> tuple[str, bool, str, dict[str, str]]:
    """Return (suffix to append to the agent command, linked, link kind, extra env).

    Linked CLIs also get their briefing as the initial prompt argument, so the
    harness never has to type it (typing into a startup dialog would answer it).
    With run.auto_approve the CLI also starts in its no-prompt mode, with the
    folder trusted.
    """
    base = _base(command)
    kind = _kind(base)
    url = mcp_url(base_url, member)
    env = {"ZANI_SWARM_MCP_URL": url}
    folder = os.path.abspath(cwd or run.cwd)
    pre = auto_flags(kind, folder) if run.auto_approve else []
    brief = shlex.quote(kickoff_text(run, member, True, kind))
    if kind == "claude":
        if run.auto_approve:
            trust_claude_folder(folder)
        config = json.dumps({"mcpServers": {"zani": {"type": "http", "url": url}}})
        allowed = " ".join(f"mcp__zani__{name}" for name in AUTO_ALLOWED)
        suffix = " ".join(
            [
                *pre,
                "--mcp-config",
                shlex.quote(config),
                "--allowedTools",
                shlex.quote(allowed),
                # The master plans; its own file tools are taken away so it cannot write the code itself.
                *(["--disallowedTools", shlex.quote("Write Edit MultiEdit NotebookEdit")] if member.role == MASTER else []),
                "--append-system-prompt",
                shlex.quote(system_brief(run, member)),
                "--",
                brief,
            ]
        )
        return suffix, True, "claude", env
    if kind == "codex":
        suffix = " ".join(
            [
                *pre,
                "-c",
                shlex.quote(f'mcp_servers.zani.url="{url}"'),
                "-c",
                shlex.quote("mcp_servers.zani.startup_timeout_sec=30"),
                "--",
                brief,
            ]
        )
        return suffix, True, "codex", env
    if kind == "agy":
        settings: dict = {"trustedWorkspaces": [folder]} if run.auto_approve else {}
        linked = ensure_agy_entry()
        if linked:
            # Pre-allow every swarm tool except `run` (moot when auto-approving).
            settings["permissions"] = {"allow": [f"mcp({AGY_SERVER}/{name})" for name in AUTO_ALLOWED]}
        parts = [*pre]
        if settings:
            # Session-only settings: nothing is saved to Antigravity's own files.
            parts += ["--settings", shlex.quote(json.dumps(settings))]
        if linked:
            parts += ["-i", brief]
        return " ".join(parts), linked, "agy" if linked else "", env
    if kind == "cmd":
        if not ensure_cmd_entry():
            return " ".join(pre), False, "", env
        # Without auto-approve, swarm tools ask once each ("allow always" sticks).
        return " ".join([*pre, brief]), True, "cmd", env
    if kind == "grok":
        if not ensure_grok_entry():
            return " ".join(pre), False, "", env
        parts = [*pre, "--rules", shlex.quote(system_brief(run, member, "grok"))]
        for name in AUTO_ALLOWED:
            parts += ["--allow", shlex.quote(f"MCPTool({AGY_SERVER}__{name})")]
        suffix = " ".join([*parts, "--", brief])
        return suffix, True, "grok", env
    return "", False, "", env


def _kind(base: str) -> str:
    if base in ("claude", "codex", "agy"):
        return base
    if base == "cmd" and _resolves_under(base, f"{os.sep}command-code{os.sep}"):
        return "cmd"
    return "grok" if _is_grok(base) else ""


def linkable(command: str) -> bool:
    return _kind(_base(command)) != ""


def kickoff_text(run: SwarmRun, member: Member, linked: bool, kind: str = "") -> str:
    tools = f"`{server_name(kind)}` MCP"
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
            f"Your team: {roster}. Call situation on the {tools} server (Zani Swarm, not your own swarm feature), look at the project, then call plan() with round 1: "
            "one task per child with owner, why, done_when and files. Keep everyone busy; do not write code yourself. "
            "Talk to the human with post(to='human'): a one-line hello with your plan, answers to their messages, and anything they must decide."
            " A tag like [image: path] or [file: path] in a human message is a file they attached (path relative to the project): open it yourself, and pass the path to any agent whose task needs it."
            + (f" EARLIER IN THIS FOLDER (a previous swarm run, for context; the code it left is in the project): {run.previous.replace(chr(10), ' / ')}" if run.previous else "")
        )
    return (
        f"[zani] You are {member.callsign} in a Zani Swarm (the Zani Harness's multi-agent mode, not your own swarm feature). "
        f"Call situation on the {tools} server now: it tells you the mission, your task and why. "
        "If you have no task yet, wait; it will reach you."
    )


# ------------------------------------------------------------------ models

# How each CLI takes a model at start.
_MODEL_FLAG = {"claude": "--model", "agy": "--model", "codex": "-m", "grok": "-m", "cmd": "-m"}


def model_kind(command: str) -> str:
    """The CLI family of an agent command ("" when Zani does not know it)."""
    return _kind(_base(command))


def model_flags(command: str, model: str) -> str:
    """The start flag that runs this agent's CLI on `model` ("" for the CLI's default)."""
    flag = _MODEL_FLAG.get(model_kind(command))
    if not flag or not model:
        return ""
    return f"{flag} {shlex.quote(model)}"


def switches_in_session(command: str) -> bool:
    """True when the CLI takes `/model <name>` in a running session (no restart needed)."""
    return model_kind(command) == "claude"
