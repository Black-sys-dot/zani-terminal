"""HTTP DTOs for the harness API."""

from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field


class AgentCreate(BaseModel):
    name: str
    command: str
    logo_path: str = ""


class AgentUpdate(BaseModel):
    name: str | None = None
    command: str | None = None
    logo_path: str | None = None


class AgentOut(BaseModel):
    id: str
    name: str
    command: str
    logo_path: str = ""
    builtin: bool = False

    @classmethod
    def from_agent(cls, agent: Any) -> AgentOut:
        return cls(
            id=agent.id,
            name=agent.name,
            command=agent.command,
            logo_path=agent.logo_path,
            builtin=agent.builtin,
        )


class ProjectOut(BaseModel):
    path: str


class ProjectUpdate(BaseModel):
    path: str


class WorkspaceCreate(BaseModel):
    name: str = ""
    slots: int
    cwd: str | None = None
    panes: list[str] = Field(default_factory=list)


class WorkspaceOut(BaseModel):
    id: str
    name: str
    slots: int
    cwd: str
    panes: list[str]
    created_at: float

    @classmethod
    def from_workspace(cls, workspace: Any) -> WorkspaceOut:
        return cls(
            id=workspace.id,
            name=workspace.name,
            slots=workspace.slots,
            cwd=workspace.cwd,
            panes=[pane.agent_id for pane in workspace.panes],
            created_at=workspace.created_at,
        )


class SettingsOut(BaseModel):
    global_cwd: bool
    project_path: str


class SettingsUpdate(BaseModel):
    global_cwd: bool | None = None


class SessionStart(BaseModel):
    agent_id: str
    cwd: str | None = None
    workspace_id: str | None = None
    pane_index: int | None = None


class SessionOut(BaseModel):
    session_id: str
    agent_id: str
    agent_name: str
    cwd: str
    pid: int = 0
    running: bool = False
    attached: bool = False
    started_at: float = 0.0
    exited_at: float | None = None
    workspace_id: str = ""
    pane_index: int | None = None

    @classmethod
    def from_session(cls, session: Any) -> SessionOut:
        return cls(
            session_id=session.session_id,
            agent_id=session.agent_id,
            agent_name=session.agent_name,
            cwd=session.cwd,
            pid=session.pid,
            running=session.running(),
            attached=session.attached,
            started_at=session.started_at,
            exited_at=session.exited_at,
            workspace_id=session.workspace_id,
            pane_index=session.pane_index,
        )
