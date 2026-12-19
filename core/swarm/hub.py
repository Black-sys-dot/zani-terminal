"""Shared swarm state: members, task board, rounds, discussion and activity.

Everything here is synchronous and guarded by one lock, so MCP tool threads,
the file watcher and the delivery loop can all call in. UI listeners are
asyncio queues that are fed with ``call_soon_threadsafe``.
"""

from __future__ import annotations

import asyncio
import collections
import difflib
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import threading
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

MASTER = "master"
CHILD = "child"

# Neon accents in the spirit of the reel; the master is always orange.
COLORS = [
    # Toybox palette: the master is sunflower, children get the bright stickers.
    "#ffc928",
    "#ff5a36",
    "#5ec8ff",
    "#2fd38f",
    "#ff74c4",
    "#9a7bff",
    "#ff9f1c",
    "#2f5bff",
    "#7ddf3a",
    "#ff4f7b",
    "#14c7b8",
    "#c06bff",
    "#f5a3ff",
    "#ffd84d",
]

IGNORED_DIRS = frozenset(
    {
        ".git",
        "node_modules",
        ".zani",
        ".venv",
        "venv",
        "__pycache__",
        "dist",
        "build",
        ".next",
        ".cache",
        ".turbo",
        "target",
        ".idea",
        ".vscode",
        ".mypy_cache",
        ".pytest_cache",
        "release",
        "coverage",
    }
)
MAX_FILE_BYTES = 512 * 1024
MAX_TREE_FILES = 4000
ACTIVE = ("todo", "doing", "blocked")
MODES = ("horizontal", "vertical")

_PREFIXES = {
    "claude": "CLD",
    "codex": "CDX",
    "cursor": "CUR",
    "cursor-agent": "CUR",
    "antigravity": "AGY",
    "agy": "AGY",
    "zani": "ZNI",
    "commadcodeai": "CMD",
    "cmd": "CMD",
    "gemini": "GEM",
    "grok": "GRK",
}


def _now() -> float:
    return time.time()


def _hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="replace")).hexdigest()


def _prefix(agent_name: str, command: str) -> str:
    for key in (agent_name.strip().lower(), (command.split() or [""])[0].lower()):
        base = os.path.basename(key)
        if base in _PREFIXES:
            return _PREFIXES[base]
    letters = re.sub(r"[^A-Za-z]", "", agent_name).upper()
    return (letters[:3] or "AGT").ljust(3, "X")


def _ago(ts: float | None) -> str:
    if not ts:
        return "never"
    delta = max(0, int(_now() - ts))
    if delta < 60:
        return f"{delta}s ago"
    if delta < 3600:
        return f"{delta // 60}m ago"
    return f"{delta // 3600}h ago"


class SwarmError(Exception):
    """A tool call the swarm refuses; the message goes back to the agent."""


@dataclass
class Member:
    token: str
    callsign: str
    role: str
    agent_id: str
    agent_name: str
    command: str
    pane_index: int
    color: str
    linked: bool = False
    link_kind: str = ""
    session_id: str = ""
    status: str = "offline"  # offline | starting | online | exited
    activity: str = "idle"  # idle | working | needs-you
    focus: dict[str, Any] | None = None
    last_call_at: float | None = None
    calls: int = 0
    edits: int = 0
    seen_seq: int = 0
    kicked_off: bool = False
    kickoff_text: str = ""
    nudges: list[str] = field(default_factory=list)
    read_versions: dict[str, int] = field(default_factory=dict)
    # Model the agent runs on ("" = its CLI's default), and one asked for mid-run
    # that waits until the agent is between steps.
    model: str = ""
    pending_model: str | None = None

    def public(self) -> dict[str, Any]:
        data = asdict(self)
        for key in ("token", "kickoff_text", "read_versions", "nudges", "seen_seq"):
            data.pop(key, None)
        data["pending_nudges"] = len(self.nudges)
        return data


@dataclass
class Task:
    id: int
    title: str
    why: str
    done_when: str
    owner: str
    files: list[str]
    depends_on: list[int]
    round: int
    status: str = "todo"  # todo | doing | blocked | done | failed | dropped
    summary: str = ""
    created_by: str = ""
    created_at: float = field(default_factory=_now)
    updated_at: float = field(default_factory=_now)


@dataclass
class Event:
    seq: int
    at: float
    kind: str
    by: str
    text: str
    targets: list[str] | None = None  # None = everyone
    path: str = ""


class SwarmRun:
    def __init__(
        self,
        *,
        workspace_id: str,
        workspace_name: str,
        cwd: str,
        goal: str,
        check_command: str,
        auto_approve: bool = True,
        mode: str = "horizontal",
    ) -> None:
        self.id = f"run_{int(_now())}_{secrets.token_hex(3)}"
        # horizontal: every agent works at once. vertical: one task at a time,
        # the next starts when the one before it is done. Switchable mid-run.
        self.mode = mode if mode in MODES else "horizontal"
        # Agents start in their CLI's no-prompt mode with the folder trusted, and
        # any yes/no question left on screen is answered "yes" by the harness.
        self.auto_approve = auto_approve
        self.workspace_id = workspace_id
        self.workspace_name = workspace_name
        self.cwd = os.path.abspath(cwd)
        self.goal = goal.strip()
        self.check_command = check_command.strip()
        self.status = "planning"  # planning | building | checking | fixing | done | stopped
        self.round = 0
        self.created_at = _now()
        self.members: dict[str, Member] = {}
        self.tasks: dict[int, Task] = {}
        self.next_task = 1
        self.next_decision = 1
        self.decisions: list[dict[str, Any]] = []
        self.notes: list[dict[str, Any]] = []
        self.messages: list[dict[str, Any]] = []
        self.activity: collections.deque[dict[str, Any]] = collections.deque(maxlen=400)
        self.log: list[Event] = []
        self.seq = 0
        self.file_versions: dict[str, dict[str, Any]] = {}
        self.file_cache: dict[str, str] = {}
        self.own_writes: dict[str, str] = {}
        self.checks: list[dict[str, Any]] = []
        self.round_summaries: list[dict[str, Any]] = []
        self.total_edits = 0
        self.finished_at: float | None = None
        # What happened in this folder last time (goal, outcome, report): given to a fresh master.
        self.previous = ""

    # ---------------------------------------------------------------- lookup

    def master(self) -> Member | None:
        for member in self.members.values():
            if member.role == MASTER:
                return member
        return None

    def by_callsign(self, callsign: str) -> Member | None:
        want = callsign.strip().upper()
        for member in self.members.values():
            if member.callsign.upper() == want:
                return member
        return None

    def by_pane(self, pane_index: int) -> Member | None:
        for member in self.members.values():
            if member.pane_index == pane_index:
                return member
        return None

    def owner_of(self, path: str) -> tuple[str, int] | None:
        for task in sorted(self.tasks.values(), key=lambda t: -t.id):
            if task.status not in ACTIVE:
                continue
            for pattern in task.files:
                pat = pattern.strip().lstrip("./")
                if not pat:
                    continue
                if path == pat or (pat.endswith("/") and path.startswith(pat)):
                    return task.owner, task.id
        return None

    def tasks_of(self, callsign: str, statuses: tuple[str, ...] = ACTIVE) -> list[Task]:
        return [t for t in sorted(self.tasks.values(), key=lambda t: t.id) if t.owner == callsign and t.status in statuses]

    def waiting_on(self, task: Task) -> list[int]:
        waits = [dep for dep in task.depends_on if dep in self.tasks and self.tasks[dep].status != "done"]
        turn = self.turn_ahead(task)
        if turn is not None and turn not in waits:
            waits.append(turn)
        return waits

    def turn_ahead(self, task: Task) -> int | None:
        """Vertical mode: the open task an unstarted task waits its turn behind.

        Only unstarted (todo) tasks wait; work already under way always carries
        on, so switching modes mid-run never stops anyone."""
        if self.mode != "vertical" or task.status != "todo":
            return None
        master = self.master()
        earlier = [
            t.id
            for t in self.tasks.values()
            if t.id < task.id and t.status in ("todo", "doing") and (master is None or t.owner != master.callsign)
        ]
        return min(earlier) if earlier else None

    def ready_ids(self) -> set[int]:
        """Unstarted tasks that may start now."""
        return {t.id for t in self.tasks.values() if t.status == "todo" and not self.waiting_on(t)}

    def zani_dir(self) -> Path:
        return Path(self.cwd) / ".zani" / "swarm"

    def discussion_path(self) -> Path:
        return self.zani_dir() / "discussion.md"


class Listener:
    def __init__(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop
        self.queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=2000)

    def push(self, message: dict[str, Any]) -> None:
        def put() -> None:
            try:
                self.queue.put_nowait(message)
            except asyncio.QueueFull:
                pass

        try:
            self.loop.call_soon_threadsafe(put)
        except RuntimeError:
            pass


class SwarmHub:
    """All swarm runs, keyed by workspace id (one live run per workspace)."""

    def __init__(self) -> None:
        self.lock = threading.RLock()
        self.runs: dict[str, SwarmRun] = {}
        self.tokens: dict[str, tuple[str, str]] = {}  # token -> (workspace_id, token)
        self.listeners: dict[str, set[Listener]] = collections.defaultdict(set)
        self.mcp_base_url = ""

    # ------------------------------------------------------------ listeners

    def subscribe(self, workspace_id: str, loop: asyncio.AbstractEventLoop) -> Listener:
        listener = Listener(loop)
        with self.lock:
            self.listeners[workspace_id].add(listener)
        return listener

    def unsubscribe(self, workspace_id: str, listener: Listener) -> None:
        with self.lock:
            self.listeners[workspace_id].discard(listener)

    def _publish(self, run: SwarmRun, message: dict[str, Any]) -> None:
        for listener in list(self.listeners.get(run.workspace_id, ())):
            listener.push(message)

    def _dirty(self, run: SwarmRun) -> None:
        self._publish(run, {"type": "dirty"})

    def _fx(self, run: SwarmRun, fx: dict[str, Any]) -> None:
        fx.setdefault("at", _now())
        self._publish(run, {"type": "fx", "fx": fx})

    # ------------------------------------------------------------- runs

    def get_run(self, workspace_id: str) -> SwarmRun | None:
        with self.lock:
            return self.runs.get(workspace_id)

    def member_for_token(self, token: str) -> tuple[SwarmRun, Member]:
        with self.lock:
            entry = self.tokens.get(token)
            if not entry:
                raise SwarmError(
                    "This session is not part of a live Zani Swarm (unknown or expired token). "
                    "Work normally; the swarm tools are unavailable."
                )
            run = self.runs.get(entry[0])
            if run is None or token not in run.members:
                raise SwarmError("The swarm this agent belonged to has ended.")
            return run, run.members[token]

    def create_run(
        self,
        *,
        workspace_id: str,
        workspace_name: str,
        cwd: str,
        goal: str,
        check_command: str,
        master_pane: int,
        panes: list[dict[str, Any]],
        auto_approve: bool = True,
        mode: str = "horizontal",
    ) -> SwarmRun:
        if not goal.strip():
            raise SwarmError("Give the swarm a goal.")
        if not panes:
            raise SwarmError("The workspace has no panes.")
        if master_pane < 0 or master_pane >= len(panes):
            raise SwarmError("Pick which pane is the master.")
        with self.lock:
            old = self.runs.get(workspace_id)
            previous = self._summary_of(old) if old is not None else self._load_last_run(cwd)
            if old is not None:
                self._retire(old, "stopped" if old.status != "done" else "done")
            run = SwarmRun(
                workspace_id=workspace_id,
                workspace_name=workspace_name,
                cwd=cwd,
                goal=goal,
                check_command=check_command,
                auto_approve=auto_approve,
                mode=mode,
            )
            run.previous = previous
            counters: dict[str, int] = collections.Counter()
            color_i = 1
            for index, pane in enumerate(panes):
                token = secrets.token_hex(16)
                if index == master_pane:
                    callsign, role, color = "LEAD", MASTER, COLORS[0]
                else:
                    prefix = _prefix(pane.get("agent_name", ""), pane.get("command", ""))
                    counters[prefix] += 1
                    callsign = f"{prefix}-{counters[prefix]}"
                    role = CHILD
                    color = COLORS[1 + (color_i - 1) % (len(COLORS) - 1)]
                    color_i += 1
                run.members[token] = Member(
                    token=token,
                    callsign=callsign,
                    role=role,
                    agent_id=pane.get("agent_id", ""),
                    agent_name=pane.get("agent_name", "agent"),
                    command=pane.get("command", ""),
                    pane_index=index,
                    color=color,
                    model=pane.get("model", "") or "",
                )
                self.tokens[token] = (workspace_id, token)
            self.runs[workspace_id] = run
            self._prepare_files(run)
            self._event(run, "start", "ZANI", f"Swarm started: {run.goal}")
            self._activity(run, "ZANI", "start", f"Swarm started with {len(run.members)} agents")
            self._write_discussion(run)
            self._persist(run, {"kind": "start", "goal": run.goal})
        self._dirty(run)
        return run

    def stop_run(self, workspace_id: str) -> None:
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                return
            self._retire(run, "stopped")
        self._dirty(run)

    def _retire(self, run: SwarmRun, status: str) -> None:
        run.status = status
        run.finished_at = run.finished_at or _now()
        self._save_last_run(run)
        for token in list(run.members):
            self.tokens.pop(token, None)
        self.runs.pop(run.workspace_id, None)
        self._write_discussion(run)
        try:
            archive = run.zani_dir() / "archive"
            archive.mkdir(parents=True, exist_ok=True)
            src = run.discussion_path()
            if src.is_file():
                shutil.copyfile(src, archive / f"{run.id}.md")
        except OSError:
            pass

    def _prepare_files(self, run: SwarmRun) -> None:
        try:
            folder = run.zani_dir()
            folder.mkdir(parents=True, exist_ok=True)
            ignore = folder / ".gitignore"
            if not ignore.exists():
                ignore.write_text("*\n", encoding="utf-8")
            # A fresh discussion per run; the previous one is archived.
            current = run.discussion_path()
            if current.is_file():
                archive = folder / "archive"
                archive.mkdir(exist_ok=True)
                shutil.move(str(current), archive / f"before_{run.id}.md")
        except OSError:
            pass

    def _persist(self, run: SwarmRun, record: dict[str, Any]) -> None:
        try:
            folder = run.zani_dir() / "runs"
            folder.mkdir(parents=True, exist_ok=True)
            record = {"at": _now(), **record}
            with open(folder / f"{run.id}.jsonl", "a", encoding="utf-8") as handle:
                handle.write(json.dumps(record, ensure_ascii=False) + "\n")
        except OSError:
            pass

    # ---------------------------------------------------------- sessions

    def bind_session(self, workspace_id: str, pane_index: int, session_id: str, linked: bool, link_kind: str) -> None:
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                return
            member = run.by_pane(pane_index)
            if member is None:
                return
            member.session_id = session_id
            member.status = "starting"
            member.linked = linked
            member.link_kind = link_kind
            member.kicked_off = linked
            self._activity(run, member.callsign, "launch", f"{member.agent_name} launched" + ("" if linked else " (not linked to MCP)"))
        self._dirty(run)

    def _announce_turns(self, run: SwarmRun, ready_before: set[int], skip: set[int] | None = None) -> None:
        """Ping owners whose queued task may start now (vertical mode turns)."""
        for task_id in sorted(run.ready_ids() - ready_before - (skip or set())):
            task = run.tasks[task_id]
            if run.tasks_of(task.owner, ("doing",)):
                self._event(run, "unblocked", "ZANI", f"#{task.id} {task.title} is free to start once you finish your current task", [task.owner])
                self._queue_nudge(run, task.owner, f"#{task.id} is next for you, after your current task")
            else:
                self._event(run, "unblocked", "ZANI", f"#{task.id} {task.title}: your turn, start now", [task.owner])
                self._queue_nudge(run, task.owner, f"your turn: start #{task.id}")

    def set_mode(self, workspace_id: str, mode: str) -> bool:
        """Switch horizontal/vertical mid-run. Work under way carries on; only how
        unstarted tasks are released changes."""
        if mode not in MODES:
            raise SwarmError("Mode is horizontal or vertical.")
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                return False
            if run.mode == mode:
                return True
            ready_before = run.ready_ids()
            run.mode = mode
            master = run.master()
            if mode == "vertical":
                text = ("The human switched the swarm to VERTICAL: one task at a time. Work already under way finishes; "
                        "unstarted tasks now start one after another, each when the one before it is done. Keep assigning "
                        "as usual; the harness releases them in order.")
            else:
                text = ("The human switched the swarm to HORIZONTAL: every agent works at the same time. Queued tasks "
                        "start now; give idle agents work in parallel.")
            self._event(run, "mode", "HUMAN", text, [master.callsign] if master else None)
            if master:
                self._queue_nudge(run, master.callsign, f"swarm switched to {mode} mode")
            self._activity(run, "HUMAN", "mode", f"switched the swarm to {mode}")
            self._announce_turns(run, ready_before)
            self._write_discussion(run)
            self._persist(run, {"kind": "mode", "mode": mode})
        self._fx(run, {"kind": "mode", "mode": mode})
        self._dirty(run)
        return True

    def request_model(self, workspace_id: str, pane_index: int, model: str) -> str:
        """Switch a live agent's model. Returns "saved" (no live agent: used at its
        next start), "same", or "queued" (applied when the agent is between steps)."""
        with self.lock:
            run = self.runs.get(workspace_id)
            member = run.by_pane(pane_index) if run else None
            if run is None or member is None:
                return "saved"
            if member.model == model and member.pending_model is None:
                return "same"
            if not member.session_id or member.status in ("offline", "exited"):
                member.model = model
                member.pending_model = None
                self._activity(run, member.callsign, "model", f"{member.callsign} will start on {model or 'its default model'}")
                result = "saved"
            else:
                member.pending_model = model
                self._activity(
                    run, member.callsign, "model",
                    f"{member.callsign} switches to {model or 'its default model'} once it finishes its current step",
                )
                result = "queued"
        self._dirty(run)
        return result

    def set_presence(self, run: SwarmRun, member: Member, status: str, activity: str) -> bool:
        changed = member.status != status or member.activity != activity
        member.status = status
        member.activity = activity
        return changed

    # ------------------------------------------------------------ events

    def _event(self, run: SwarmRun, kind: str, by: str, text: str, targets: list[str] | None = None, path: str = "") -> None:
        run.seq += 1
        run.log.append(Event(run.seq, _now(), kind, by, text, targets, path))
        if len(run.log) > 3000:
            del run.log[:1000]

    def _activity(self, run: SwarmRun, by: str, tool: str, summary: str, path: str = "") -> None:
        run.activity.append({"at": _now(), "by": by, "tool": tool, "summary": summary, "path": path})

    def _queue_nudge(self, run: SwarmRun, callsign: str, text: str) -> None:
        member = run.by_callsign(callsign)
        if member is None or not member.session_id:
            return
        if text not in member.nudges:
            member.nudges.append(text)

    def heads_up(self, run: SwarmRun, member: Member) -> str:
        """Everything relevant that happened since this member's last tool call."""
        lines: list[str] = []
        newest = member.seen_seq
        for event in run.log:
            if event.seq <= member.seen_seq:
                continue
            newest = max(newest, event.seq)
            if event.by == member.callsign:
                continue
            if event.targets is not None and member.callsign not in event.targets:
                if not (member.role == MASTER and "master" in event.targets):
                    continue
            lines.append(f"⚑ {event.text}")
        member.seen_seq = newest
        member.nudges.clear()
        if not lines:
            return ""
        if len(lines) > 10:
            hidden = len(lines) - 9
            lines = lines[:9] + [f"⚑ …and {hidden} more — call situation() for the full picture"]
        return "\n\n── since your last call ──\n" + "\n".join(lines)

    # --------------------------------------------------------- paths

    def _resolve(self, run: SwarmRun, raw: str) -> tuple[str, Path]:
        text = (raw or "").strip()
        if not text:
            raise SwarmError("Give a file path relative to the project root.")
        if "\x00" in text:
            raise SwarmError("Invalid path.")
        root = Path(run.cwd).resolve()
        candidate = Path(text)
        if not candidate.is_absolute():
            candidate = root / candidate
        resolved = candidate.resolve()
        try:
            rel = resolved.relative_to(root)
        except ValueError as exc:
            raise SwarmError(f"{raw} is outside the project ({run.cwd}). Swarm tools only touch files inside it.") from exc
        rel_text = rel.as_posix()
        if rel_text == "." or rel_text.startswith(".git/") or rel_text == ".git":
            raise SwarmError("That path is not editable through the swarm.")
        return rel_text, resolved

    def _bump(self, run: SwarmRun, path: str, by: str, text: str | None) -> int:
        info = run.file_versions.setdefault(path, {"version": 0, "last_by": "", "at": 0.0, "edits": 0})
        info["version"] += 1
        info["last_by"] = by
        info["at"] = _now()
        info["edits"] += 1
        if text is not None and len(text) <= MAX_FILE_BYTES:
            run.file_cache[path] = text
            if len(run.file_cache) > 600:
                run.file_cache.pop(next(iter(run.file_cache)))
        return info["version"]

    def _version(self, run: SwarmRun, path: str) -> int:
        return int(run.file_versions.get(path, {}).get("version", 0))

    # ----------------------------------------------------- member actions

    def _touch(self, run: SwarmRun, member: Member) -> None:
        member.last_call_at = _now()
        member.calls += 1
        if member.status in ("offline", "starting"):
            member.status = "online"

    def _start_task_if_needed(self, run: SwarmRun, member: Member, path: str | None = None) -> Task | None:
        """The first file action on a task moves it from todo to doing."""
        candidates = [t for t in run.tasks_of(member.callsign, ("todo", "doing")) if not run.waiting_on(t)]
        if path:
            for task in candidates:
                if any(path == f.strip().lstrip("./") or (f.endswith("/") and path.startswith(f.strip().lstrip("./"))) for f in task.files):
                    if task.status == "todo":
                        task.status = "doing"
                        task.updated_at = _now()
                        self._activity(run, member.callsign, "task", f"started #{task.id} {task.title}")
                    return task
        doing = [t for t in candidates if t.status == "doing"]
        if doing:
            return doing[0]
        if candidates:
            task = candidates[0]
            task.status = "doing"
            task.updated_at = _now()
            self._activity(run, member.callsign, "task", f"started #{task.id} {task.title}")
            return task
        return None

    def _set_focus(self, run: SwarmRun, member: Member, path: str, line: int, end_line: int, action: str, what: str = "") -> None:
        member.focus = {
            "path": path,
            "line": max(1, int(line or 1)),
            "end_line": max(1, int(end_line or line or 1)),
            "action": action,
            "what": what[:140],
            "at": _now(),
        }

    def situation(self, token: str) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            text = self._situation_text(run, member)
            text += self.heads_up(run, member)
            self._activity(run, member.callsign, "situation", "checked the situation")
        self._dirty(run)
        return text

    def _situation_text(self, run: SwarmRun, member: Member) -> str:
        master = run.master()
        rounds = f"round {run.round}" if run.round else "planning (no round yet)"
        lines = [
            f"ENVIRONMENT  Zani Swarm · project {os.path.basename(run.cwd)} ({run.cwd}) · {rounds} · status {run.status}",
            "             You are one of several AI agents working on the SAME codebase at the same time. "
            "A human watches every call live in the Zani Harness.",
            f"YOU          {member.callsign} ({member.agent_name}) · {member.role}"
            + (f" · master is {master.callsign} ({master.agent_name})" if master and master is not member else ""),
            f"MISSION      {run.goal}",
            "MODE         " + (
                "vertical: one task at a time; a queued task starts when the one before it is done (you get a 'your turn' ping)"
                if run.mode == "vertical"
                else "horizontal: every agent works at the same time"
            ),
        ]
        if run.check_command:
            lines.append(f"CHECK        `{run.check_command}` runs when the master closes a round")
        if member.role == MASTER:
            lines.append("")
            lines.append(self._overview_text(run))
        else:
            mine = run.tasks_of(member.callsign, ("todo", "doing", "blocked"))
            if not mine:
                lines.append("YOUR TASK    none yet. Wait for the master's assignment (it will reach you), "
                             "or post(to='master', text=...) if you have something useful to offer.")
            for task in mine:
                waits = run.waiting_on(task)
                lines.append(f"YOUR TASK    #{task.id} {task.title}  [{task.status}{' · waiting on ' + ', '.join('#' + str(w) for w in waits) if waits else ''}]")
                lines.append(f"  WHY        {task.why}")
                lines.append(f"  DONE WHEN  {task.done_when}")
                if task.files:
                    lines.append(f"  YOU OWN    {', '.join(task.files)}")
                dependents = [t for t in run.tasks.values() if task.id in t.depends_on and t.status in ACTIVE]
                if dependents:
                    lines.append("  UNBLOCKS   " + ", ".join(f"#{t.id} ({t.owner})" for t in dependents))
            others = []
            for task in run.tasks.values():
                if task.status in ACTIVE and task.owner != member.callsign:
                    for f in task.files:
                        others.append(f"{f} ({task.owner})")
            if others:
                lines.append("DON'T TOUCH  " + ", ".join(sorted(set(others))[:24]) + " — owned by others; post() to them instead")
            team = []
            for other in run.members.values():
                if other is member:
                    continue
                current = next(iter(run.tasks_of(other.callsign, ("doing",))), None) or next(iter(run.tasks_of(other.callsign, ("todo",))), None)
                where = f" → {other.focus['path']}" if other.focus else ""
                what = f"#{current.id} {current.title}" if current else ("planning" if other.role == MASTER else "no task")
                team.append(f"{other.callsign}{where} ({what})")
            if team:
                lines.append("TEAM NOW     " + " · ".join(team))
        if run.decisions:
            lines.append("DECISIONS    " + " | ".join(f"D{d['id']}: {d['text']}" + ("" if d["approved"] else " (proposed)") for d in run.decisions[-8:]))
        gotchas = [n for n in run.notes if n["kind"] == "gotcha"][-5:]
        if gotchas:
            lines.append("GOTCHAS      " + " | ".join(f"{n['by']}: {n['text']}" for n in gotchas))
        inbox = [m for m in run.messages if member.callsign in m["to_list"] or (member.role == MASTER and "master" in m["to_list"])][-6:]
        if inbox:
            lines.append("RECENT MAIL  " + " | ".join(f"{m['from']}: {m['text']}" for m in inbox))
        lines.append(f"SHARED NOTES {run.discussion_path()} (read it with your normal file tools; write with note())")
        return "\n".join(lines)

    def overview(self, token: str) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            text = self._overview_text(run) + self.heads_up(run, member)
        self._dirty(run)
        return text

    def _overview_text(self, run: SwarmRun) -> str:
        lines = [f"BOARD        round {run.round or '-'} · {run.status}"]
        if not run.tasks:
            lines.append("  (empty) — call plan() with the first round of tasks")
        for task in sorted(run.tasks.values(), key=lambda t: t.id):
            if task.status == "dropped":
                continue
            waits = run.waiting_on(task)
            extra = f" · waiting on {', '.join('#' + str(w) for w in waits)}" if waits and task.status in ACTIVE else ""
            summary = f" — {task.summary}" if task.summary else ""
            lines.append(f"  #{task.id:<3} r{task.round} {task.status:<7} {task.owner:<7} {task.title}{extra}{summary}")
        idle = []
        for member in run.members.values():
            if member.role == MASTER:
                continue
            if not run.tasks_of(member.callsign, ("todo", "doing", "blocked")):
                idle.append(member.callsign)
        if idle:
            lines.append("IDLE AGENTS  " + ", ".join(idle) + " — give them work")
        def _tag(m: Member) -> str:
            if not m.session_id:
                return " [not launched yet]"
            if not m.linked:
                return " [no MCP link: it reads discussion.md and gets your messages typed into its terminal]"
            return ""

        roster = ", ".join(f"{m.callsign}={m.agent_name}{_tag(m)}" for m in run.members.values())
        lines.append(f"ROSTER       {roster}")
        if run.checks:
            last = run.checks[-1]
            lines.append(f"LAST CHECK   round {last['round']} `{last['command']}` → {'PASS' if last['ok'] else 'FAIL'}")
            if not last["ok"]:
                lines.append("  " + last["output"][-1200:].replace("\n", "\n  "))
        questions = [m for m in run.messages if "master" in m["to_list"] or "LEAD" in m["to_list"]][-5:]
        if questions:
            lines.append("TO YOU       " + " | ".join(f"{m['from']}: {m['text']}" for m in questions))
        return "\n".join(lines)

    # ------------------------------------------------------- file tools

    def open_file(self, token: str, path: str, start_line: int = 1, end_line: int = 0) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            rel, full = self._resolve(run, path)
        if not full.is_file():
            with self.lock:
                hint = self.heads_up(run, member)
            return f"{rel} does not exist yet. Create it with write()." + hint
        try:
            raw = full.read_bytes()
        except OSError as exc:
            raise SwarmError(f"Could not read {rel}: {exc}") from exc
        if len(raw) > MAX_FILE_BYTES:
            raise SwarmError(f"{rel} is larger than {MAX_FILE_BYTES // 1024} KB; read it with your own tools.")
        text = raw.decode("utf-8", errors="replace")
        all_lines = text.splitlines()
        total = len(all_lines)
        start = max(1, int(start_line or 1))
        end = int(end_line or 0)
        if end <= 0 or end > total:
            end = min(total, start + 399)
        shown = all_lines[start - 1 : end]
        body = "\n".join(f"{start + i:>5}│{line}" for i, line in enumerate(shown))
        with self.lock:
            version = self._version(run, rel)
            member.read_versions[rel] = version
            if rel not in run.file_cache and len(raw) <= MAX_FILE_BYTES:
                run.file_cache[rel] = text
            self._start_task_if_needed(run, member, rel)
            self._set_focus(run, member, rel, start, max(start, min(end, start + 30)), "read")
            owner = run.owner_of(rel)
            self._activity(run, member.callsign, "open", f"opened {rel}", rel)
            head = f"{rel} · lines {start}-{end} of {total} · v{version}"
            if owner and owner[0] != member.callsign:
                head += f" · owned by {owner[0]} (task #{owner[1]}) — read only for you"
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "focus", "by": member.callsign, "path": rel, "line": start, "end_line": end, "action": "read"})
        self._dirty(run)
        more = f"\n… {total - end} more lines (open again with start_line={end + 1})" if end < total else ""
        return f"{head}\n{body}{more}{hint}"

    def _ownership_warning(self, run: SwarmRun, member: Member, rel: str) -> str:
        owner = run.owner_of(rel)
        if owner and owner[0] != member.callsign:
            self._event(
                run,
                "conflict",
                member.callsign,
                f"{member.callsign} changed {rel}, which you own (task #{owner[1]}). Re-read it before your next edit.",
                [owner[0]],
                rel,
            )
            self._queue_nudge(run, owner[0], f"{member.callsign} changed {rel}, a file you own")
            return f"\n⚠ {rel} is owned by {owner[0]} (task #{owner[1]}). Your change was applied, and {owner[0]} was told. Post to them about why."
        return ""

    def _stale_warning(self, run: SwarmRun, member: Member, rel: str) -> str:
        info = run.file_versions.get(rel)
        if not info:
            return ""
        seen = member.read_versions.get(rel)
        if seen is not None and info["version"] > seen and info["last_by"] != member.callsign:
            return f"\n⚠ {rel} changed (by {info['last_by']}) since you last opened it — make sure you build on the current version."
        return ""

    def edit_file(self, token: str, path: str, old_text: str, new_text: str, replace_all: bool = False) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            rel, full = self._resolve(run, path)
            self._guard_master_code(run, member)
        if not full.is_file():
            raise SwarmError(f"{rel} does not exist. Use write() to create it.")
        try:
            text = full.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as exc:
            raise SwarmError(f"Could not read {rel} as text: {exc}") from exc
        if not old_text:
            raise SwarmError("old_text is empty. Copy the exact lines to replace (use open() first).")
        count = text.count(old_text)
        if count == 0:
            with self.lock:
                info = run.file_versions.get(rel)
            extra = f" It was last changed by {info['last_by']} {_ago(info['at'])}." if info else ""
            raise SwarmError(f"old_text was not found in {rel}.{extra} open() it again and copy the current text exactly.")
        if count > 1 and not replace_all:
            raise SwarmError(f"old_text appears {count} times in {rel}. Include more surrounding lines, or set replace_all=true.")
        index = text.find(old_text)
        start_line = text.count("\n", 0, index) + 1
        updated = text.replace(old_text, new_text) if replace_all else text.replace(old_text, new_text, 1)
        self._write(run, full, rel, updated)
        end_line = start_line + max(0, new_text.count("\n"))
        return self._after_write(run, member, rel, updated, start_line, end_line, "edit", new_text)

    def write_file(self, token: str, path: str, content: str) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            rel, full = self._resolve(run, path)
            self._guard_master_code(run, member)
            before = run.file_cache.get(rel)
        if before is None and full.is_file():
            try:
                before = full.read_text(encoding="utf-8", errors="replace")
            except OSError:
                before = ""
        created = not full.exists()
        full.parent.mkdir(parents=True, exist_ok=True)
        self._write(run, full, rel, content)
        start, end = _changed_range(before or "", content)
        return self._after_write(run, member, rel, content, start, end, "create" if created else "write", content)

    def _guard_master_code(self, run: SwarmRun, member: Member) -> None:
        if member.role != MASTER:
            return
        children = [m for m in run.members.values() if m.role == CHILD]
        if children:
            raise SwarmError(
                "You are the master: you plan, assign, review and close rounds; you do not write code. "
                "assign() this change to a child (say why), so your context stays free for the whole run."
            )

    def _write(self, run: SwarmRun, full: Path, rel: str, content: str) -> None:
        tmp = full.with_name(f".{full.name}.zani-tmp")
        try:
            tmp.write_text(content, encoding="utf-8")
            if full.exists():
                try:
                    shutil.copymode(full, tmp)
                except OSError:
                    pass
            os.replace(tmp, full)
        except OSError as exc:
            try:
                tmp.unlink()
            except OSError:
                pass
            raise SwarmError(f"Could not write {rel}: {exc}") from exc
        with self.lock:
            run.own_writes[rel] = _hash(content)

    def _after_write(self, run: SwarmRun, member: Member, rel: str, content: str, start: int, end: int, action: str, snippet: str) -> str:
        with self.lock:
            warn = self._stale_warning(run, member, rel)
            version = self._bump(run, rel, member.callsign, content)
            member.read_versions[rel] = version
            member.edits += 1
            run.total_edits += 1
            task = self._start_task_if_needed(run, member, rel)
            warn += self._ownership_warning(run, member, rel)
            self._set_focus(run, member, rel, start, end, action)
            verb = {"edit": "edited", "write": "rewrote", "create": "created"}[action]
            self._activity(run, member.callsign, action, f"{verb} {rel} (lines {start}-{end})", rel)
            self._persist(run, {"kind": action, "by": member.callsign, "path": rel, "lines": [start, end]})
            tag = f" for task #{task.id}" if task else ""
            hint = self.heads_up(run, member)
        self._fx(
            run,
            {
                "kind": "edit",
                "by": member.callsign,
                "path": rel,
                "line": start,
                "end_line": end,
                "action": action,
                "version": version,
                "snippet": snippet[:4000],
            },
        )
        self._dirty(run)
        return f"✓ {verb} {rel} lines {start}-{end} (now v{version}){tag}.{warn}{hint}"

    # ------------------------------------------------------- run commands

    def run_command(self, token: str, command: str, timeout: int = 120) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            cwd = run.cwd
            self._activity(run, member.callsign, "run", f"$ {command[:160]}")
        self._fx(run, {"kind": "run", "by": member.callsign, "command": command[:300], "state": "start"})
        self._dirty(run)
        ok, output, code = _run_shell(command, cwd, max(5, min(int(timeout or 120), 900)))
        with self.lock:
            self._activity(run, member.callsign, "run", f"{'✓' if ok else '✗'} exit {code}: {command[:120]}")
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "run", "by": member.callsign, "command": command[:300], "state": "end", "ok": ok, "output": output[-3000:]})
        self._dirty(run)
        return f"$ {command}\nexit {code}\n{output[-6000:]}{hint}"

    # ------------------------------------------------------- talk

    def note(self, token: str, text: str, kind: str = "note") -> str:
        kind = (kind or "note").strip().lower()
        if kind not in ("note", "decision", "gotcha"):
            raise SwarmError("kind must be note, decision or gotcha.")
        text = (text or "").strip()
        if not text:
            raise SwarmError("Write something.")
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            entry = {"at": _now(), "by": member.callsign, "kind": kind, "text": text[:2000], "round": run.round}
            run.notes.append(entry)
            reply = f"✓ noted in {run.discussion_path().name}."
            approve = re.match(r"\s*approve\s+d(\d+)", text.lower()) if kind == "decision" else None
            if approve and member.role == MASTER:
                target = next((d for d in run.decisions if d["id"] == int(approve.group(1))), None)
                if target is None:
                    raise SwarmError(f"There is no proposed decision D{approve.group(1)}.")
                target["approved"] = True
                self._event(run, "decision", member.callsign, f"DECISION D{target['id']} approved by {member.callsign}: {target['text']}")
                reply = f"✓ D{target['id']} approved and shared with everyone."
            elif kind == "decision":
                approved = member.role == MASTER
                decision = {"id": run.next_decision, "text": text[:600], "by": member.callsign, "approved": approved, "at": _now()}
                run.next_decision += 1
                run.decisions.append(decision)
                if approved:
                    self._event(run, "decision", member.callsign, f"DECISION D{decision['id']} by {member.callsign}: {decision['text']}")
                    reply = f"✓ decision D{decision['id']} recorded and shared with everyone."
                else:
                    self._event(run, "decision", member.callsign, f"{member.callsign} proposes D{decision['id']}: {decision['text']} — approve with note(kind='decision', text='approve D{decision['id']}')", ["master"])
                    self._queue_nudge(run, run.master().callsign if run.master() else "LEAD", f"{member.callsign} proposed decision D{decision['id']}")
                    reply = f"✓ proposed as D{decision['id']}; the master will approve or reject it. Until then, don't build on it."
            elif kind == "gotcha":
                self._event(run, "note", member.callsign, f"GOTCHA from {member.callsign}: {text[:300]}")
            self._activity(run, member.callsign, "note", f"{kind}: {text[:140]}")
            self._write_discussion(run)
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "note", "by": member.callsign, "note_kind": kind, "text": text[:400]})
        self._dirty(run)
        return reply + hint

    def post(self, token: str, to: str, text: str) -> str:
        text = (text or "").strip()
        if not text:
            raise SwarmError("Write a message.")
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            if (to or "").strip().lower() in ("human", "you", "user"):
                return self._post_human(run, member, text)
            targets = self._targets(run, member, to)
            message = {
                "id": len(run.messages) + 1,
                "at": _now(),
                "from": member.callsign,
                "to": to.strip() or "all",
                "to_list": targets,
                "text": text[:2000],
            }
            run.messages.append(message)
            label = "everyone" if targets == ["*"] else ", ".join(targets)
            event_targets = None if targets == ["*"] else targets
            # Children's messages to each other are copied to the master.
            if event_targets is not None and member.role == CHILD:
                master = run.master()
                if master and master.callsign not in event_targets:
                    event_targets = event_targets + [master.callsign]
            self._event(run, "message", member.callsign, f"{member.callsign} → {label}: {text[:500]}", event_targets)
            for callsign in (targets if targets != ["*"] else [m.callsign for m in run.members.values()]):
                if callsign != member.callsign:
                    self._queue_nudge(run, callsign, f"message from {member.callsign}")
            self._activity(run, member.callsign, "post", f"→ {label}: {text[:140]}")
            self._persist(run, {"kind": "post", "from": member.callsign, "to": label, "text": text[:2000]})
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "message", "by": member.callsign, "to": label, "text": text[:400]})
        self._dirty(run)
        return f"✓ sent to {label}.{hint}"

    # ------------------------------------------------------ memory between runs

    def _summary_of(self, run: SwarmRun) -> str:
        """A short account of a run for the next master: goal, outcome, tasks, final report."""
        done = [t for t in sorted(run.tasks.values(), key=lambda t: t.id) if t.status == "done"]
        open_ = [t for t in sorted(run.tasks.values(), key=lambda t: t.id) if t.status in ("todo", "doing", "blocked")]
        report = ""
        for item in reversed(run.round_summaries):
            if str(item.get("summary", "")).startswith("FINAL: "):
                report = str(item["summary"])[7:]
                break
        said = [m for m in run.messages if m.get("from") == "HUMAN"][-4:]
        lines = [f"Mission: {run.goal}", f"Outcome: {'finished' if run.status == 'done' else 'stopped before finishing'} after round {max(1, run.round)}."]
        if done:
            lines.append("Done: " + "; ".join(f"#{t.id} {t.title} ({t.owner})" for t in done[:15]))
        if open_:
            lines.append("Left open: " + "; ".join(f"#{t.id} {t.title} [{t.status}]" for t in open_[:10]))
        if said:
            lines.append("The human said: " + " | ".join(str(m.get("text", ""))[:200] for m in said))
        if report:
            lines.append("Final report: " + report[:1500])
        return "\n".join(lines)[:3500]

    def _save_last_run(self, run: SwarmRun) -> None:
        try:
            folder = run.zani_dir()
            folder.mkdir(parents=True, exist_ok=True)
            data = {"at": _now(), "run": run.id, "status": run.status, "summary": self._summary_of(run)}
            tmp = folder / "last_run.json.tmp"
            tmp.write_text(json.dumps(data, indent=1), encoding="utf-8")
            os.replace(tmp, folder / "last_run.json")
        except OSError:
            pass

    @staticmethod
    def _load_last_run(cwd: str) -> str:
        try:
            data = json.loads((Path(cwd) / ".zani" / "swarm" / "last_run.json").read_text(encoding="utf-8"))
            return str(data.get("summary") or "")[:3500]
        except (OSError, ValueError):
            return ""

    def continue_run(self, workspace_id: str, text: str) -> None:
        """The human follows up on a finished run: same agents (they remember), next round."""
        text = (text or "").strip()
        if not text:
            raise SwarmError("Write a message.")
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                raise SwarmError("There is no finished run here to continue. Start a new mission.")
            master = run.master()
            if master is None or master.status in ("exited", "offline"):
                raise SwarmError("The last run's agents are closed. Start a new mission; the master gets a summary of the last one.")
            if run.status not in ("done", "stopped"):
                raise SwarmError("The run is still going; just send your message.")
            run.status = "planning"
            run.finished_at = None
            run.round = max(1, run.round) + 1
            run.messages.append(
                {"id": len(run.messages) + 1, "at": _now(), "from": "HUMAN", "to": master.callsign, "to_list": [master.callsign], "text": text[:2000]}
            )
            self._event(run, "message", "HUMAN", f"THE HUMAN (follow-up after the finished mission) → {master.callsign}: {text[:1500]}", [master.callsign])
            self._event(run, "round", "ZANI", f"Round {run.round} starts: the human followed up. Same team, same project.")
            self._queue_nudge(
                run,
                master.callsign,
                f"the human followed up after the finished mission. Round {run.round}: read it (situation), answer with post to='human', then plan() the next round",
            )
            for other in run.members.values():
                if other is not master:
                    self._queue_nudge(run, other.callsign, f"round {run.round} is starting; wait for your next task from {master.callsign}")
            self._activity(run, "HUMAN", "post", f"follow-up → {master.callsign}: {text[:140]}")
            self._persist(run, {"kind": "continue", "round": run.round, "text": text})
            self._write_discussion(run)
        self._fx(run, {"kind": "message", "by": "HUMAN", "to": master.callsign, "text": text[:400]})
        self._fx(run, {"kind": "continue", "round": run.round})
        self._dirty(run)

    def human_post(self, workspace_id: str, to: str, text: str) -> None:
        """The human types into the swarm from the Theme 4 UI."""
        text = (text or "").strip()
        if not text:
            raise SwarmError("Write a message.")
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                raise SwarmError("No live swarm in this workspace.")
            master = run.master()
            targets = self._targets(run, master or next(iter(run.members.values())), to)
            label = "everyone" if targets == ["*"] else ", ".join(targets)
            run.messages.append(
                {"id": len(run.messages) + 1, "at": _now(), "from": "HUMAN", "to": label, "to_list": targets, "text": text[:2000]}
            )
            self._event(run, "message", "HUMAN", f"THE HUMAN → {label}: {text[:600]}", None if targets == ["*"] else targets)
            for callsign in (targets if targets != ["*"] else [m.callsign for m in run.members.values()]):
                self._queue_nudge(run, callsign, "message from the human (answer it with post, to='human')")
            self._activity(run, "HUMAN", "post", f"→ {label}: {text[:140]}")
            self._persist(run, {"kind": "post", "from": "HUMAN", "to": label, "text": text})
        self._fx(run, {"kind": "message", "by": "HUMAN", "to": label, "text": text[:400]})
        self._dirty(run)

    def _post_human(self, run: SwarmRun, member: Member, text: str) -> str:
        """A reply to the person watching: shown under the swarm's orb. Called with the lock held."""
        run.messages.append(
            {"id": len(run.messages) + 1, "at": _now(), "from": member.callsign, "to": "HUMAN", "to_list": [], "text": text[:2000]}
        )
        self._activity(run, member.callsign, "post", f"→ you: {text[:140]}")
        self._persist(run, {"kind": "post", "from": member.callsign, "to": "HUMAN", "text": text[:2000]})
        self._fx(run, {"kind": "message", "by": member.callsign, "to": "HUMAN", "text": text[:400]})
        self._dirty(run)
        return "✓ shown to the human." + self.heads_up(run, member)

    def _targets(self, run: SwarmRun, member: Member, to: str) -> list[str]:
        raw = (to or "all").strip()
        if raw.lower() in ("all", "everyone", "*"):
            return ["*"]
        out: list[str] = []
        for part in re.split(r"[,\s]+", raw):
            if not part:
                continue
            if part.lower() in ("master", "lead"):
                master = run.master()
                if master:
                    out.append(master.callsign)
                continue
            target = run.by_callsign(part)
            if target is None:
                known = ", ".join(m.callsign for m in run.members.values())
                raise SwarmError(f"No agent called {part}. Callsigns: {known}, or 'master' / 'all'.")
            out.append(target.callsign)
        if not out:
            raise SwarmError("Say who the message is for: a callsign, 'master' or 'all'.")
        return sorted(set(out))

    def check_file(self, token: str, path: str) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            rel, full = self._resolve(run, path)
            owner = run.owner_of(rel)
            info = run.file_versions.get(rel)
            editing = [m.callsign for m in run.members.values() if m is not member and m.focus and m.focus["path"] == rel and _now() - m.focus["at"] < 45]
            lines = [f"{rel}: {'exists' if full.exists() else 'does not exist yet'}"]
            lines.append(f"owner: {owner[0]} (task #{owner[1]})" if owner else "owner: nobody this round — free to touch if your task needs it")
            if info:
                lines.append(f"version v{info['version']} · last changed by {info['last_by']} {_ago(info['at'])}")
            if editing:
                lines.append("being worked on right now by: " + ", ".join(editing))
            self._activity(run, member.callsign, "check_file", f"checked {rel}", rel)
            hint = self.heads_up(run, member)
        self._dirty(run)
        return "\n".join(lines) + hint

    def focus(self, token: str, path: str, line: int = 1, what: str = "") -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            rel, _full = self._resolve(run, path)
            self._set_focus(run, member, rel, line, line, "focus", what)
            self._start_task_if_needed(run, member, rel)
            self._activity(run, member.callsign, "focus", f"working in {rel}:{line}" + (f" — {what}" if what else ""), rel)
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "focus", "by": member.callsign, "path": rel, "line": line, "end_line": line, "action": "focus"})
        self._dirty(run)
        return f"✓ the harness shows you at {rel}:{line}.{hint}"

    def done(self, token: str, task_id: int, summary: str, status: str = "done") -> str:
        status = (status or "done").strip().lower()
        if status not in ("done", "blocked", "failed"):
            raise SwarmError("status must be done, blocked or failed.")
        summary = (summary or "").strip()
        if not summary:
            raise SwarmError("Add a short summary: what changed, where, and anything others must know.")
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            task = run.tasks.get(int(task_id))
            if task is None:
                raise SwarmError(f"There is no task #{task_id}.")
            if task.owner != member.callsign and member.role != MASTER:
                raise SwarmError(f"Task #{task.id} belongs to {task.owner}.")
            ready_before = run.ready_ids()
            task.status = status
            task.summary = summary[:1200]
            task.updated_at = _now()
            master = run.master()
            label = {"done": "finished", "blocked": "is blocked on", "failed": "could not finish"}[status]
            self._event(run, "done", member.callsign, f"{member.callsign} {label} #{task.id} {task.title}: {summary[:400]}", [master.callsign] if master else None)
            if master and master is not member:
                self._queue_nudge(run, master.callsign, f"{member.callsign} {label} #{task.id}")
            # Tell owners of tasks that were waiting on this one.
            announced: set[int] = set()
            if status == "done":
                for other in run.tasks.values():
                    if task.id in other.depends_on and other.status in ACTIVE and not run.waiting_on(other):
                        self._event(run, "unblocked", "ZANI", f"#{other.id} {other.title} is unblocked (#{task.id} is done)", [other.owner])
                        self._queue_nudge(run, other.owner, f"#{other.id} is unblocked")
                        announced.add(other.id)
            self._announce_turns(run, ready_before, announced)
            if member.focus:
                member.focus["action"] = "done"
            self._activity(run, member.callsign, "done", f"{status} #{task.id}: {summary[:140]}")
            self._persist(run, {"kind": "done", "by": member.callsign, "task": task.id, "status": status, "summary": summary})
            self._write_discussion(run)
            remaining = run.tasks_of(member.callsign, ("todo", "doing"))
            nxt = f"\nNext: #{remaining[0].id} {remaining[0].title}" if remaining else "\nNo more tasks for you right now; the master has been told. Stay available."
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "done", "by": member.callsign, "task": task.id, "status": status})
        self._dirty(run)
        return f"✓ #{task.id} marked {status}.{nxt}{hint}"

    # ------------------------------------------------------- master tools

    def _require_master(self, run: SwarmRun, member: Member) -> None:
        if member.role != MASTER:
            raise SwarmError(f"Only the master ({run.master().callsign if run.master() else 'LEAD'}) can do that. post(to='master', ...) to ask.")

    def _new_task(self, run: SwarmRun, member: Member, spec: dict[str, Any]) -> Task:
        title = str(spec.get("title") or "").strip()
        why = str(spec.get("why") or "").strip()
        done_when = str(spec.get("done_when") or "").strip()
        owner_raw = str(spec.get("owner") or "").strip()
        if not title:
            raise SwarmError("Every task needs a title.")
        if not why:
            raise SwarmError(f"Task '{title}' has no `why`. Say how it serves the mission and what depends on it — children work better when they know why.")
        if not done_when:
            raise SwarmError(f"Task '{title}' has no `done_when`. Give a finish line the child can check.")
        owner = run.by_callsign(owner_raw)
        if owner is None:
            known = ", ".join(m.callsign for m in run.members.values() if m.role == CHILD)
            raise SwarmError(f"Unknown owner '{owner_raw}' for task '{title}'. Children: {known}.")
        files = [str(f).strip().lstrip("./") for f in (spec.get("files") or []) if str(f).strip()]
        deps = []
        for dep in spec.get("depends_on") or []:
            try:
                deps.append(int(str(dep).lstrip("#")))
            except ValueError:
                raise SwarmError(f"depends_on must be task numbers, got {dep!r}.") from None
        for f in files:
            clash = run.owner_of(f)
            if clash and clash[0] != owner.callsign:
                raise SwarmError(f"{f} is already owned by {clash[0]} in task #{clash[1]}. Give each file one owner per round, or reassign/finish #{clash[1]} first.")
        task = Task(
            id=run.next_task,
            title=title[:200],
            why=why[:800],
            done_when=done_when[:600],
            owner=owner.callsign,
            files=files,
            depends_on=deps,
            round=max(1, run.round),
            created_by=member.callsign,
        )
        run.next_task += 1
        run.tasks[task.id] = task
        self._event(
            run,
            "assign",
            member.callsign,
            f"NEW TASK #{task.id} for you: {task.title} — why: {task.why}",
            [owner.callsign],
        )
        turn = run.turn_ahead(task)
        if turn is not None:
            self._queue_nudge(run, owner.callsign, f"new task #{task.id} (queued: vertical mode, it starts after #{turn}; wait for the 'your turn' ping)")
        else:
            self._queue_nudge(run, owner.callsign, f"new task #{task.id}")
        self._activity(run, member.callsign, "assign", f"#{task.id} → {owner.callsign}: {task.title}")
        self._fx(run, {"kind": "assign", "by": member.callsign, "to": owner.callsign, "task": task.id, "title": task.title, "files": files})
        return task

    def plan(self, token: str, summary: str, tasks: list[dict[str, Any]]) -> str:
        if not tasks:
            raise SwarmError("Give at least one task.")
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            self._require_master(run, member)
            if run.round == 0:
                run.round = 1
            if run.status in ("planning", "fixing", "checking"):
                run.status = "building"
            created = []
            for spec in tasks:
                created.append(self._new_task(run, member, spec))
            if summary.strip():
                run.notes.append({"at": _now(), "by": member.callsign, "kind": "note", "text": f"PLAN r{run.round}: {summary.strip()[:1500]}", "round": run.round})
            self._event(run, "round", member.callsign, f"Round {run.round} plan from {member.callsign}: {summary.strip()[:300]}")
            self._write_discussion(run)
            self._persist(run, {"kind": "plan", "round": run.round, "summary": summary, "tasks": [asdict(t) for t in created]})
            lines = [f"✓ round {run.round}: {len(created)} tasks assigned. Every owner gets them on their next call (idle agents are pinged now)."]
            lines += [f"  #{t.id} → {t.owner}: {t.title}" for t in created]
            hint = self.heads_up(run, member)
        self._dirty(run)
        return "\n".join(lines) + hint

    def assign(self, token: str, spec: dict[str, Any]) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            self._require_master(run, member)
            if run.round == 0:
                run.round = 1
                run.status = "building"
            task = self._new_task(run, member, spec)
            self._write_discussion(run)
            self._persist(run, {"kind": "assign", "task": asdict(task)})
            hint = self.heads_up(run, member)
        self._dirty(run)
        return f"✓ #{task.id} → {task.owner}: {task.title}{hint}"

    def reassign(self, token: str, task_id: int, owner: str, why: str = "") -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            self._require_master(run, member)
            task = run.tasks.get(int(task_id))
            if task is None:
                raise SwarmError(f"There is no task #{task_id}.")
            if owner.strip().lower() in ("drop", "none", "cancel"):
                task.status = "dropped"
                self._event(run, "reassign", member.callsign, f"#{task.id} {task.title} was dropped by the master. {why}", [task.owner])
                self._queue_nudge(run, task.owner, f"#{task.id} dropped")
                result = f"✓ #{task.id} dropped."
            else:
                target = run.by_callsign(owner)
                if target is None:
                    raise SwarmError(f"Unknown agent {owner}.")
                previous = task.owner
                task.owner = target.callsign
                task.status = "todo"
                task.updated_at = _now()
                self._event(run, "reassign", member.callsign, f"#{task.id} {task.title} moved from {previous} to {target.callsign}. {why}", [previous, target.callsign])
                self._queue_nudge(run, target.callsign, f"task #{task.id} is now yours")
                self._queue_nudge(run, previous, f"task #{task.id} moved to {target.callsign}")
                result = f"✓ #{task.id} now belongs to {target.callsign}."
            self._activity(run, member.callsign, "reassign", result[2:])
            self._write_discussion(run)
            hint = self.heads_up(run, member)
        self._dirty(run)
        return result + hint

    def broadcast(self, token: str, text: str) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._require_master(run, member)
        return self.post(token, "all", text)

    def round_done(self, token: str, summary: str, check_command: str = "") -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            self._require_master(run, member)
            command = (check_command or run.check_command).strip()
            closing = run.round
            run.status = "checking"
            self._activity(run, member.callsign, "round", f"closing round {closing}" + (f", checking with `{command}`" if command else ""))
            open_tasks = [t for t in run.tasks.values() if t.round <= closing and t.status in ("todo", "doing")]
        self._fx(run, {"kind": "check", "state": "start", "round": closing, "command": command})
        self._dirty(run)
        result = None
        if command:
            ok, output, code = _run_shell(command, run.cwd, 600)
            result = {"round": closing, "command": command, "ok": ok, "code": code, "output": output[-8000:], "at": _now()}
        with self.lock:
            if result:
                run.checks.append(result)
            run.round_summaries.append({"round": closing, "summary": summary.strip()[:2000], "at": _now()})
            # Archive the round's chatter so discussion.md stays short.
            run.round = closing + 1
            failed = bool(result and not result["ok"])
            run.status = "fixing" if failed else "building"
            for task in open_tasks:
                task.round = run.round
            verdict = "no check configured" if not result else ("PASS" if result["ok"] else f"FAIL (exit {result['code']})")
            self._event(run, "round", member.callsign, f"Round {closing} closed ({verdict}). Round {run.round} starts. {summary.strip()[:300]}")
            for other in run.members.values():
                if other is not member:
                    self._queue_nudge(run, other.callsign, f"round {run.round} started")
            self._activity(run, member.callsign, "round", f"round {closing} → {verdict}")
            self._persist(run, {"kind": "round_done", "round": closing, "summary": summary, "check": result})
            self._write_discussion(run)
            lines = [f"✓ round {closing} closed. Now round {run.round} ({run.status})."]
            if result:
                lines.append(f"CHECK `{command}` → {verdict}")
                lines.append(result["output"][-4000:])
                if failed:
                    lines.append("Turn each failure into a fix task with assign() (owner = whoever owns that file), then let them work.")
            if open_tasks:
                lines.append("Carried over: " + ", ".join(f"#{t.id} ({t.owner})" for t in open_tasks))
            hint = self.heads_up(run, member)
        self._fx(run, {"kind": "check", "state": "end", "round": closing, "ok": None if not result else result["ok"]})
        self._dirty(run)
        return "\n".join(lines) + hint

    def finish(self, token: str, summary: str) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            self._require_master(run, member)
            run.status = "done"
            run.finished_at = _now()
            run.round_summaries.append({"round": run.round, "summary": "FINAL: " + summary.strip()[:3000], "at": _now()})
            self._event(run, "round", member.callsign, f"The master finished the mission: {summary.strip()[:400]}")
            for other in run.members.values():
                if other is not member:
                    self._queue_nudge(run, other.callsign, "the mission is complete — stop and stay idle")
            self._activity(run, member.callsign, "finish", "mission complete")
            self._persist(run, {"kind": "finish", "summary": summary})
            # The final report lands in the human's chat, whole.
            run.messages.append(
                {"id": len(run.messages) + 1, "at": _now(), "from": member.callsign, "to": "HUMAN", "to_list": [], "text": summary.strip()[:6000], "kind": "report"}
            )
            self._write_discussion(run)
            self._save_last_run(run)
        self._fx(run, {"kind": "finish"})
        self._dirty(run)
        return "✓ mission marked complete. The human sees the result now."

    def activity_text(self, token: str, limit: int = 40) -> str:
        with self.lock:
            run, member = self.member_for_token(token)
            self._touch(run, member)
            items = list(run.activity)[-max(5, min(int(limit or 40), 150)) :]
            lines = [time.strftime("%H:%M:%S", time.localtime(a["at"])) + f"  {a['by']:<7} {a['tool']:<10} {a['summary']}" for a in items]
            hint = self.heads_up(run, member)
        return "\n".join(lines) + hint

    # ------------------------------------------------------ watcher input

    def external_change(self, workspace_id: str, rel: str, deleted: bool = False) -> None:
        """A file changed on disk outside the swarm tools (an agent's own editor tool)."""
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                return
            full = Path(run.cwd) / rel
        text = ""
        if not deleted:
            try:
                if full.stat().st_size > MAX_FILE_BYTES:
                    return
                text = full.read_text(encoding="utf-8", errors="replace")
            except OSError:
                return
        digest = _hash(text)
        with self.lock:
            if run.own_writes.get(rel) == digest:
                return
            before = run.file_cache.get(rel)
            if before is not None and _hash(before) == digest:
                return
            start, end = _changed_range(before or "", text) if before is not None else (1, max(1, text.count("\n") + 1))
            who = self._guess_author(run, rel)
            run.own_writes[rel] = digest
            version = self._bump(run, rel, who.callsign if who else "?", text)
            run.total_edits += 1
            if who:
                who.edits += 1
                self._set_focus(run, who, rel, start, end, "edit")
                self._start_task_if_needed(run, who, rel)
                owner = run.owner_of(rel)
                if owner and owner[0] != who.callsign:
                    self._ownership_warning(run, who, rel)
            self._activity(run, who.callsign if who else "?", "disk", f"{'deleted' if deleted else 'changed'} {rel} (lines {start}-{end})", rel)
        self._fx(
            run,
            {
                "kind": "edit",
                "by": who.callsign if who else "?",
                "path": rel,
                "line": start,
                "end_line": end,
                "action": "delete" if deleted else "edit",
                "version": version,
                "snippet": "",
            },
        )
        self._dirty(run)

    def _guess_author(self, run: SwarmRun, rel: str) -> Member | None:
        best: Member | None = None
        owner = run.owner_of(rel)
        if owner:
            best = run.by_callsign(owner[0])
        recent = [m for m in run.members.values() if m.focus and m.focus["path"] == rel and _now() - m.focus["at"] < 120]
        if recent:
            recent.sort(key=lambda m: -m.focus["at"])  # type: ignore[index]
            best = recent[0]
        if best is None:
            # Only one agent has been busy in the last few seconds? It was them.
            busy = [m for m in run.members.values() if m.activity == "working"]
            if len(busy) == 1:
                best = busy[0]
        return best

    # ------------------------------------------------------ discussion.md

    def _write_discussion(self, run: SwarmRun) -> None:
        try:
            run.zani_dir().mkdir(parents=True, exist_ok=True)
            tmp = run.discussion_path().with_suffix(".tmp")
            tmp.write_text(self._discussion_text(run), encoding="utf-8")
            os.replace(tmp, run.discussion_path())
        except OSError:
            pass

    def _discussion_text(self, run: SwarmRun) -> str:
        master = run.master()
        out = [
            "# Swarm discussion",
            "",
            "> Shared memory for every agent in this Zani Swarm. Read it before you start and whenever you are unsure.",
            "> Do not edit this file directly: write with the `note` tool (kinds: note, decision, gotcha) so nothing is lost.",
            "",
            f"**Mission:** {run.goal}",
            f"**Round:** {run.round or '-'} · **Status:** {run.status} · **Master:** {master.callsign if master else '-'}",
        ]
        if run.check_command:
            out.append(f"**Check:** `{run.check_command}`")
        out += ["", "## Plan & who's on what", ""]
        if not run.tasks:
            out.append("_No tasks yet. The master is planning._")
        for task in sorted(run.tasks.values(), key=lambda t: t.id):
            if task.status == "dropped":
                continue
            box = "x" if task.status == "done" else " "
            deps = f" · after {', '.join('#' + str(d) for d in task.depends_on)}" if task.depends_on else ""
            files = f" · `{'`, `'.join(task.files)}`" if task.files else ""
            out.append(f"- [{box}] **#{task.id} {task.title}** — {task.owner} · r{task.round} · {task.status}{deps}{files}")
            out.append(f"  - why: {task.why}")
            if task.summary:
                out.append(f"  - result: {task.summary}")
        out += ["", "## Decisions & contracts", ""]
        if not run.decisions:
            out.append("_None yet._")
        for d in run.decisions:
            out.append(f"- **D{d['id']}** {d['text']} — {d['by']}{'' if d['approved'] else ' _(proposed, waiting for the master)_'}")
        out += ["", "## Gotchas", ""]
        gotchas = [n for n in run.notes if n["kind"] == "gotcha"]
        if not gotchas:
            out.append("_None yet._")
        for n in gotchas:
            out.append(f"- {n['text']} — {n['by']}")
        if run.round_summaries:
            out += ["", "## Earlier rounds", ""]
            for item in run.round_summaries:
                out.append(f"- **Round {item['round']}:** {item['summary']}")
        out += ["", f"## Log (round {run.round or 1})", ""]
        current = [n for n in run.notes if n["kind"] == "note" and n["round"] >= max(1, run.round) - 0]
        if not current:
            out.append("_Quiet so far._")
        for n in current[-60:]:
            stamp = time.strftime("%H:%M", time.localtime(n["at"]))
            out.append(f"- `{stamp}` **{n['by']}**: {n['text']}")
        out.append("")
        return "\n".join(out)

    # ------------------------------------------------------ UI snapshot

    def snapshot(self, workspace_id: str) -> dict[str, Any] | None:
        with self.lock:
            run = self.runs.get(workspace_id)
            if run is None:
                return None
            tasks = [asdict(t) for t in sorted(run.tasks.values(), key=lambda t: t.id) if t.status != "dropped"]
            counted = [t for t in tasks]
            done = sum(1 for t in counted if t["status"] == "done")
            return {
                "run": {
                    "id": run.id,
                    "workspace_id": run.workspace_id,
                    "workspace_name": run.workspace_name,
                    "goal": run.goal,
                    "status": run.status,
                    "round": run.round,
                    "cwd": run.cwd,
                    "check_command": run.check_command,
                    "auto_approve": run.auto_approve,
                    "mode": run.mode,
                    "created_at": run.created_at,
                    "finished_at": run.finished_at,
                    "total_edits": run.total_edits,
                    "tasks_done": done,
                    "tasks_total": len(counted),
                    "discussion_path": str(run.discussion_path()),
                    "has_previous": bool(run.previous),
                },
                "members": [m.public() for m in sorted(run.members.values(), key=lambda m: m.pane_index)],
                "tasks": tasks,
                "decisions": list(run.decisions),
                "notes": run.notes[-120:],
                "messages": [{k: v for k, v in m.items() if k != "to_list"} for m in run.messages[-120:]],
                "activity": list(run.activity)[-150:],
                "checks": [{k: (v[-4000:] if k == "output" else v) for k, v in c.items()} for c in run.checks[-5:]],
                "files": dict(sorted(run.file_versions.items(), key=lambda kv: -kv[1]["at"])[:300]),
                "rounds": list(run.round_summaries),
            }

    # ------------------------------------------------------ tree / files

    def list_tree(self, workspace_id: str) -> list[str]:
        run = self.get_run(workspace_id)
        if run is None:
            return []
        return list_project_files(run.cwd)

    def read_for_ui(self, workspace_id: str, path: str) -> dict[str, Any]:
        run = self.get_run(workspace_id)
        if run is None:
            raise SwarmError("No live swarm in this workspace.")
        rel, full = self._resolve(run, path)
        if not full.is_file():
            return {"path": rel, "text": "", "exists": False, "version": 0}
        if full.stat().st_size > MAX_FILE_BYTES:
            return {"path": rel, "text": "", "exists": True, "too_large": True, "version": self._version(run, rel)}
        raw = full.read_bytes()
        if _is_binary(raw):
            return {"path": rel, "text": "", "exists": True, "binary": True, "version": self._version(run, rel)}
        text = raw.decode("utf-8", errors="replace")
        return {"path": rel, "text": text, "exists": True, "version": self._version(run, rel)}


def _is_binary(raw: bytes) -> bool:
    """Images and other non-text files: a NUL byte, or not valid UTF-8 near the start."""
    head = raw[:8192]
    if b"\x00" in head:
        return True
    try:
        head.decode("utf-8")
    except UnicodeDecodeError as exc:
        return exc.start < len(head) - 4  # a cut multi-byte char at the end is fine
    return False


def _changed_range(before: str, after: str) -> tuple[int, int]:
    """The block of `after` lines that differs from `before`: one prefix/suffix scan.

    Linear on purpose. It runs for every file an agent writes and a full diff
    (difflib) can take seconds on big files with many repeated lines, which froze
    the whole swarm.
    """
    a = before.splitlines()
    b = after.splitlines()
    if not a:
        return 1, max(1, len(b))
    top = 0
    limit = min(len(a), len(b))
    while top < limit and a[top] == b[top]:
        top += 1
    if top == len(a) == len(b):
        return 1, 1
    tail = 0
    while tail < limit - top and a[len(a) - 1 - tail] == b[len(b) - 1 - tail]:
        tail += 1
    start = top + 1
    end = max(start, len(b) - tail)
    return start, end


def _run_shell(command: str, cwd: str, timeout: int) -> tuple[bool, str, int]:
    """Run a command for an agent: no stdin (nothing can wait for input), output capped,
    and on timeout the whole process group dies, not just the shell."""
    try:
        proc = subprocess.Popen(
            ["/bin/sh", "-lc", command],
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            errors="replace",
            start_new_session=True,
        )
    except OSError as exc:
        return False, str(exc), 127
    try:
        out, _ = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except OSError:
            proc.kill()
        out, _ = proc.communicate()
        out = (out or "")[-60_000:]
        return False, f"{out}\n[timed out after {timeout}s; the command and everything it started were stopped]", 124
    out = (out or "")[-60_000:]
    return proc.returncode == 0, out.strip(), proc.returncode


def list_project_files(cwd: str) -> list[str]:
    root = Path(cwd)
    found: list[str] = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in IGNORED_DIRS and not d.startswith(".") or d in (".github",))
        rel_dir = Path(dirpath).relative_to(root)
        for name in sorted(filenames):
            if name.endswith((".pyc", ".zani-tmp")) or name in (".DS_Store",):
                continue
            found.append((rel_dir / name).as_posix() if str(rel_dir) != "." else name)
            if len(found) >= MAX_TREE_FILES:
                return found
    return found


_HUB: SwarmHub | None = None
_HUB_LOCK = threading.Lock()


def get_hub() -> SwarmHub:
    global _HUB
    with _HUB_LOCK:
        if _HUB is None:
            _HUB = SwarmHub()
        return _HUB
