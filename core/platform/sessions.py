"""Track externally spawned agent terminals."""

from __future__ import annotations

import json
import os
import time
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path


@dataclass
class AgentSession:
    session_id: str
    agent_id: str
    agent_name: str
    command: str
    cwd: str
    pid: int
    started_at: float
    terminal: str = ""

    def running(self) -> bool:
        if self.pid <= 0:
            return False
        try:
            os.kill(self.pid, 0)
            return True
        except OSError:
            return False

    def uptime_label(self) -> str:
        secs = int(max(0, time.time() - self.started_at))
        if secs < 60:
            return f"{secs}s"
        mins, s = divmod(secs, 60)
        if mins < 60:
            return f"{mins}m {s}s"
        hrs, mins = divmod(mins, 60)
        return f"{hrs}h {mins}m"


def _sessions_path(project_path: str) -> Path:
    return Path(project_path) / ".zani" / "sessions.json"


def load_sessions(project_path: str) -> list[AgentSession]:
    path = _sessions_path(project_path)
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return []
    out: list[AgentSession] = []
    for row in data.get("sessions") or []:
        if not isinstance(row, dict):
            continue
        try:
            out.append(
                AgentSession(
                    session_id=str(row.get("session_id") or ""),
                    agent_id=str(row.get("agent_id") or ""),
                    agent_name=str(row.get("agent_name") or ""),
                    command=str(row.get("command") or ""),
                    cwd=str(row.get("cwd") or ""),
                    pid=int(row.get("pid") or 0),
                    started_at=float(row.get("started_at") or time.time()),
                    terminal=str(row.get("terminal") or ""),
                )
            )
        except (TypeError, ValueError):
            continue
    return out


def save_sessions(project_path: str, sessions: list[AgentSession]) -> None:
    path = _sessions_path(project_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps({"sessions": [asdict(s) for s in sessions]}, indent=2),
        encoding="utf-8",
    )


def prune_sessions(project_path: str) -> list[AgentSession]:
    live = [s for s in load_sessions(project_path) if s.running()]
    save_sessions(project_path, live)
    return live


def register_session(
    project_path: str,
    *,
    agent_id: str,
    agent_name: str,
    command: str,
    cwd: str,
    pid: int,
    terminal: str,
) -> AgentSession:
    sessions = prune_sessions(project_path)
    session = AgentSession(
        session_id=uuid.uuid4().hex[:10],
        agent_id=agent_id,
        agent_name=agent_name,
        command=command,
        cwd=cwd,
        pid=pid,
        started_at=time.time(),
        terminal=terminal,
    )
    sessions.append(session)
    save_sessions(project_path, sessions)
    return session


def drop_session(project_path: str, session_id: str) -> None:
    sessions = [s for s in prune_sessions(project_path) if s.session_id != session_id]
    save_sessions(project_path, sessions)
