"""Project-local workspaces: named grids of agent panes.

A workspace is user data stored at ``<project>/.zani/workspaces.json``. It
contains only the configuration (name, slot count, pane agent IDs, cwd); the
PTY sessions that run it are ephemeral and live in the backend's PtyPool.
"""

from __future__ import annotations

import json
import os
import shutil
import time
import uuid
from dataclasses import asdict, dataclass, field
from pathlib import Path

from core.platform.agents_store import (
    _import_logo,
    _managed_logo_path,
    _remove_managed_logo,
    load_agents,
    logo_media_type,
    resolve_logo,
)
from core.platform.jsonio import (
    atomic_write_text,
    project_lock,
    read_json,
    resolve_project_dir,
)

WORKSPACES_SCHEMA_VERSION = 2
# A file holding a workspace that older builds cannot read (a pane count
# outside LEGACY_SLOTS) is marked 3: older builds then back it up before they
# rewrite it, instead of silently dropping that workspace.
WORKSPACES_SCHEMA_EXTENDED = 3
LEGACY_SLOTS = (1, 2, 4, 6, 8)
VALID_SLOTS = (1, 2, 4, 6, 8)  # the grid layouts offered when creating a workspace
MAX_SLOTS = 30  # hard cap on agents in one workspace (Swarm can grow past the grid layouts)
_MAX_MODEL = 120
_MAX_NAME = 80
_MAX_EMBLEM = 32
BACKUP_LIMIT = 10


@dataclass
class WorkspacePane:
    agent_id: str
    cwd: str = ""
    # Model passed to the agent's CLI at start ("" = the CLI's own default).
    model: str = ""


@dataclass
class Workspace:
    id: str
    name: str
    slots: int
    panes: list[WorkspacePane] = field(default_factory=list)
    cwd: str = ""
    created_at: float = 0.0
    icon: str = "▦"
    logo_path: str = ""
    folder_id: str = ""
    # Mission Control emblem choice, "symbol:colour" ("" = from the name).
    emblem: str = ""


@dataclass
class WorkspaceFolder:
    id: str
    name: str
    color: str = ""


def _text(value: object) -> str:
    if isinstance(value, str):
        return value.strip()
    return ""


def _workspaces_path(root: Path) -> Path:
    return root / ".zani" / "workspaces.json"


def _slots_ok(slots: object) -> bool:
    return isinstance(slots, int) and not isinstance(slots, bool) and 1 <= slots <= MAX_SLOTS


def _clean_model(value: object) -> str:
    model = _text(value)[:_MAX_MODEL]
    # Passed to a shell as one argument: keep it to a plain model name.
    return model if all(ch.isalnum() or ch in "-_.:/@[]" for ch in model) else ""


def _parse_panes(value: object) -> list[WorkspacePane]:
    if not isinstance(value, list):
        return []
    panes: list[WorkspacePane] = []
    for row in value:
        cwd = ""
        model = ""
        if isinstance(row, str):
            agent_id = row.strip()
        elif isinstance(row, dict):
            agent_id = _text(row.get("agent_id")) or _text(row.get("id"))
            cwd = _text(row.get("cwd"))
            model = _clean_model(row.get("model"))
        else:
            continue
        if agent_id:
            panes.append(WorkspacePane(agent_id=agent_id, cwd=cwd, model=model))
    return panes


def _parse_workspace(row: object) -> Workspace | None:
    if not isinstance(row, dict):
        return None
    workspace_id = _text(row.get("id"))
    if not workspace_id:
        return None
    slots = row.get("slots")
    if not _slots_ok(slots):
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
        icon=_text(row.get("icon"))[:16] or "▦",
        logo_path=_text(row.get("logo_path")),
        folder_id=_text(row.get("folder_id")),
        emblem=_text(row.get("emblem"))[:_MAX_EMBLEM],
    )


def _parse_workspace_folder(row: object) -> WorkspaceFolder | None:
    if not isinstance(row, dict):
        return None
    folder_id = _text(row.get("id"))
    name = _text(row.get("name"))
    if not folder_id or not name:
        return None
    return WorkspaceFolder(
        id=folder_id,
        name=name[:_MAX_NAME],
        color=_text(row.get("color"))[:32],
    )


def _read_workspace_folders(root: Path) -> list[WorkspaceFolder]:
    data = read_json(_workspaces_path(root))
    rows = data.get("folders") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    out: list[WorkspaceFolder] = []
    seen: set[str] = set()
    for row in rows:
        folder = _parse_workspace_folder(row)
        if folder is None or folder.id in seen:
            continue
        seen.add(folder.id)
        out.append(folder)
    return out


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


def _backup_workspaces(root: Path, reason: str) -> Path | None:
    source = _workspaces_path(root)
    if not source.is_file():
        return None
    backups = root / ".zani" / "backups"
    backups.mkdir(parents=True, exist_ok=True)
    target = backups / f"workspaces-{reason}-{time.strftime('%Y%m%d-%H%M%S')}.json"
    try:
        shutil.copy2(source, target)
    except OSError:
        return None
    for old in sorted(backups.glob("workspaces-*.json"))[:-BACKUP_LIMIT]:
        try:
            old.unlink()
        except OSError:
            pass
    return target


def _write_workspaces(
    root: Path,
    workspaces: list[Workspace],
    folders: list[WorkspaceFolder] | None = None,
) -> None:
    source = _workspaces_path(root)
    existing = read_json(source)
    if source.is_file() and existing is None:
        _backup_workspaces(root, "unreadable")
        raise ValueError("workspaces.json is unreadable; a backup was created")
    if not (
        isinstance(existing, dict)
        and existing.get("schema_version") in (WORKSPACES_SCHEMA_VERSION, WORKSPACES_SCHEMA_EXTENDED)
    ):
        _backup_workspaces(root, "schema-migration")
    payload = dict(existing) if isinstance(existing, dict) else {}
    payload["workspaces"] = [asdict(workspace) for workspace in workspaces]
    if folders is not None:
        payload["folders"] = [asdict(folder) for folder in folders]
    extended = any(workspace.slots not in LEGACY_SLOTS for workspace in workspaces)
    payload["schema_version"] = WORKSPACES_SCHEMA_EXTENDED if extended else WORKSPACES_SCHEMA_VERSION
    atomic_write_text(
        source,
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


def load_workspace_folders(project_path: str) -> list[WorkspaceFolder]:
    root = resolve_project_dir(project_path)
    if not (root / ".zani").is_dir():
        return []
    with project_lock(root):
        return _read_workspace_folders(root)


def create_workspace_folder(project_path: str, name: str, color: str = "") -> WorkspaceFolder:
    root = resolve_project_dir(project_path)
    folder_name = _text(name)
    if not folder_name:
        raise ValueError("Folder name is required")
    with project_lock(root):
        folders = _read_workspace_folders(root)
        folder = WorkspaceFolder(
            id=f"wf_{uuid.uuid4().hex[:10]}",
            name=folder_name[:_MAX_NAME],
            color=_text(color)[:32],
        )
        folders.append(folder)
        _write_workspaces(root, _read_workspaces(root), folders)
        return folder


def update_workspace_folder(
    project_path: str,
    folder_id: str,
    name: str | None = None,
    color: str | None = None,
) -> WorkspaceFolder:
    root = resolve_project_dir(project_path)
    with project_lock(root):
        folders = _read_workspace_folders(root)
        folder = next((item for item in folders if item.id == folder_id), None)
        if folder is None:
            raise KeyError(folder_id)
        if name is not None:
            folder_name = _text(name)
            if not folder_name:
                raise ValueError("Folder name is required")
            folder.name = folder_name[:_MAX_NAME]
        if color is not None:
            folder.color = _text(color)[:32]
        _write_workspaces(root, _read_workspaces(root), folders)
        return folder


def remove_workspace_folder(project_path: str, folder_id: str) -> bool:
    root = resolve_project_dir(project_path)
    with project_lock(root):
        folders = _read_workspace_folders(root)
        if not any(folder.id == folder_id for folder in folders):
            return False
        workspaces = _read_workspaces(root)
        for workspace in workspaces:
            if workspace.folder_id == folder_id:
                workspace.folder_id = ""
        _write_workspaces(root, workspaces, [item for item in folders if item.id != folder_id])
        return True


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
    pane_cwds: list[str] | None = None,
    icon: str = "▦",
    logo_path: str = "",
    folder_id: str = "",
    emblem: str = "",
) -> Workspace:
    root = resolve_project_dir(project_path)
    if isinstance(slots, bool) or not isinstance(slots, int) or slots not in VALID_SLOTS:
        raise ValueError("Workspace slots must be 1, 2, 4, 6, or 8")
    if not isinstance(panes, list):
        raise ValueError("Workspace panes must be a list")
    if len(panes) != slots:
        raise ValueError(f"Workspace needs exactly {slots} panes")
    overrides = pane_cwds if pane_cwds is not None else []
    if not isinstance(overrides, list):
        raise ValueError("Workspace pane folders must be a list")
    if overrides and len(overrides) != slots:
        raise ValueError(f"Workspace needs exactly {slots} pane folders")

    # load_agents takes the project lock itself; do this before the workspace
    # write lock so the two locks never nest.
    known_agents = {agent.id for agent in load_agents(project_path)}
    parsed_panes: list[WorkspacePane] = []
    for index, value in enumerate(panes):
        agent_id = _text(value)
        if not agent_id:
            raise ValueError("Workspace pane agent is required")
        if agent_id not in known_agents:
            raise ValueError(f"Unknown agent: {agent_id}")
        override = ""
        if overrides:
            raw_override = _text(overrides[index])
            if raw_override:
                override = _validate_cwd(raw_override, root)
        parsed_panes.append(WorkspacePane(agent_id=agent_id, cwd=override))

    workspace_cwd = _validate_cwd(cwd, root)
    workspace_id = f"ws_{uuid.uuid4().hex[:10]}"

    imported_logo = ""
    raw_logo = _text(logo_path)
    if raw_logo:
        try:
            imported_logo = _import_logo(root, workspace_id, raw_logo)
        except Exception as exc:
            raise ValueError(f"Could not import workspace logo: {exc}") from exc

    with project_lock(root):
        workspaces = _read_workspaces(root)
        workspace_name = _text(name) or f"Workspace {len(workspaces) + 1}"
        if len(workspace_name) > _MAX_NAME:
            workspace_name = workspace_name[:_MAX_NAME]
        workspace = Workspace(
            id=workspace_id,
            name=workspace_name,
            slots=slots,
            panes=parsed_panes,
            cwd=workspace_cwd,
            created_at=time.time(),
            icon=_text(icon)[:16] or "▦",
            logo_path=imported_logo,
            folder_id=_text(folder_id),
            emblem=_text(emblem)[:_MAX_EMBLEM],
        )
        workspaces.append(workspace)
        _write_workspaces(root, workspaces)
        return workspace


def update_workspace(
    project_path: str,
    workspace_id: str,
    *,
    name: str | None = None,
    slots: int | None = None,
    panes: list[str] | None = None,
    cwd: str | None = None,
    pane_cwds: list[str] | None = None,
    icon: str | None = None,
    logo_path: str | None = None,
    folder_id: str | None = None,
    emblem: str | None = None,
) -> Workspace:
    target = _text(workspace_id)
    if not target:
        raise KeyError(workspace_id)
    root = resolve_project_dir(project_path)
    if not (root / ".zani").is_dir():
        raise KeyError(target)

    known_agents: set[str] | None = None
    if panes is not None or slots is not None:
        known_agents = {agent.id for agent in load_agents(project_path)}

    with project_lock(root):
        workspaces = _read_workspaces(root)
        workspace = next(
            (item for item in workspaces if item.id == target),
            None,
        )
        if workspace is None:
            raise KeyError(target)
        if name is not None:
            workspace_name = _text(name)
            if not workspace_name:
                raise ValueError("Workspace name is required")
            workspace.name = workspace_name[:_MAX_NAME]
        if cwd is not None:
            workspace.cwd = _validate_cwd(cwd, root)

        if slots is not None or panes is not None:
            target_slots = workspace.slots if slots is None else slots
            if (
                isinstance(target_slots, bool)
                or not isinstance(target_slots, int)
                or target_slots not in VALID_SLOTS
            ):
                raise ValueError("Workspace slots must be 1, 2, 4, 6, or 8")

            if panes is not None:
                if not isinstance(panes, list):
                    raise ValueError("Workspace panes must be a list")
                if len(panes) != target_slots:
                    raise ValueError(f"Workspace needs exactly {target_slots} panes")
                if known_agents is None:
                    known_agents = {agent.id for agent in load_agents(project_path)}

                overrides = pane_cwds if pane_cwds is not None else []
                if overrides and len(overrides) != target_slots:
                    raise ValueError(f"Workspace needs exactly {target_slots} pane folders")

                parsed_panes: list[WorkspacePane] = []
                for index, value in enumerate(panes):
                    agent_id = _text(value)
                    if not agent_id:
                        raise ValueError("Workspace pane agent is required")
                    if agent_id not in known_agents:
                        raise ValueError(f"Unknown agent: {agent_id}")
                    override = ""
                    if overrides and index < len(overrides):
                        raw_override = _text(overrides[index])
                        if raw_override:
                            override = _validate_cwd(raw_override, root)
                    elif index < len(workspace.panes) and workspace.panes[index].cwd:
                        override = workspace.panes[index].cwd
                    keep = (
                        workspace.panes[index].model
                        if index < len(workspace.panes) and workspace.panes[index].agent_id == agent_id
                        else ""
                    )
                    parsed_panes.append(WorkspacePane(agent_id=agent_id, cwd=override, model=keep))
                workspace.panes = parsed_panes
                workspace.slots = target_slots
            else:
                if target_slots < len(workspace.panes):
                    workspace.panes = workspace.panes[:target_slots]
                elif target_slots > len(workspace.panes):
                    last_agent = workspace.panes[-1].agent_id if workspace.panes else ""
                    if not last_agent:
                        if known_agents is None:
                            known_agents = {agent.id for agent in load_agents(project_path)}
                        last_agent = next(iter(known_agents), "")
                    for _ in range(target_slots - len(workspace.panes)):
                        workspace.panes.append(WorkspacePane(agent_id=last_agent, cwd=""))
                workspace.slots = target_slots
        elif pane_cwds is not None:
            if not isinstance(pane_cwds, list) or len(pane_cwds) != workspace.slots:
                raise ValueError(f"Workspace needs exactly {workspace.slots} pane folders")
            for pane, value in zip(workspace.panes, pane_cwds):
                raw = _text(value)
                pane.cwd = _validate_cwd(raw, root) if raw else ""

        if icon is not None:
            workspace.icon = _text(icon)[:16] or "▦"
        if emblem is not None:
            workspace.emblem = _text(emblem)[:_MAX_EMBLEM]
        if logo_path is not None:
            clean_logo = _text(logo_path)
            if clean_logo != workspace.logo_path:
                old_logo = workspace.logo_path
                if clean_logo:
                    try:
                        workspace.logo_path = _import_logo(root, workspace.id, clean_logo)
                    except Exception as exc:
                        raise ValueError(f"Could not import workspace logo: {exc}") from exc
                else:
                    workspace.logo_path = ""
                if old_logo and old_logo != workspace.logo_path:
                    _remove_managed_logo(root, old_logo)
        if folder_id is not None:
            candidate = _text(folder_id)
            known_folder_ids = {item.id for item in _read_workspace_folders(root)}
            if candidate and candidate not in known_folder_ids:
                raise ValueError("Unknown workspace folder")
            workspace.folder_id = candidate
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
        workspace = next((item for item in workspaces if item.id == target), None)
        if workspace is None:
            return False
        if workspace.logo_path:
            _remove_managed_logo(root, workspace.logo_path)
        _write_workspaces(
            root,
            [item for item in workspaces if item.id != target],
        )
        return True


def reorder_workspaces(project_path: str, workspace_ids: list[str]) -> list[Workspace]:
    root = resolve_project_dir(project_path)
    if not (root / ".zani").is_dir():
        return []
    with project_lock(root):
        workspaces = _read_workspaces(root)
        ws_by_id = {ws.id: ws for ws in workspaces}
        ordered: list[Workspace] = []
        seen: set[str] = set()
        for wid in workspace_ids:
            if wid in ws_by_id and wid not in seen:
                ordered.append(ws_by_id[wid])
                seen.add(wid)
        for ws in workspaces:
            if ws.id not in seen:
                ordered.append(ws)
        _write_workspaces(root, ordered)
        return ordered


def set_workspace_roster(project_path: str, workspace_id: str, panes: list[dict]) -> Workspace:
    """Replace a workspace's agents in one go: [{agent_id, cwd, model}, ...].

    Used by Swarm, which can hold any number of agents up to MAX_SLOTS; the
    grid themes lay out whatever count they get.
    """
    if not isinstance(panes, list) or not panes:
        raise ValueError("A workspace needs at least one agent")
    if len(panes) > MAX_SLOTS:
        raise ValueError(f"A workspace can hold at most {MAX_SLOTS} agents")
    root = resolve_project_dir(project_path)
    known_agents = {agent.id for agent in load_agents(project_path)}
    parsed: list[WorkspacePane] = []
    for row in panes:
        if not isinstance(row, dict):
            raise ValueError("Each agent must be an object")
        agent_id = _text(row.get("agent_id"))
        if agent_id not in known_agents:
            raise ValueError(f"Unknown agent: {agent_id or '(none)'}")
        cwd = _text(row.get("cwd"))
        parsed.append(
            WorkspacePane(
                agent_id=agent_id,
                cwd=_validate_cwd(cwd, root) if cwd else "",
                model=_clean_model(row.get("model")),
            )
        )
    with project_lock(root):
        workspaces = _read_workspaces(root)
        workspace = next((item for item in workspaces if item.id == _text(workspace_id)), None)
        if workspace is None:
            raise KeyError(workspace_id)
        workspace.panes = parsed
        workspace.slots = len(parsed)
        _write_workspaces(root, workspaces)
        return workspace


def set_pane_model(project_path: str, workspace_id: str, pane_index: int, model: str) -> Workspace:
    """Remember the model one pane's agent starts with."""
    root = resolve_project_dir(project_path)
    with project_lock(root):
        workspaces = _read_workspaces(root)
        workspace = next((item for item in workspaces if item.id == _text(workspace_id)), None)
        if workspace is None:
            raise KeyError(workspace_id)
        if not isinstance(pane_index, int) or not 0 <= pane_index < len(workspace.panes):
            raise ValueError("Invalid pane index")
        cleaned = _clean_model(model)
        if _text(model) and not cleaned:
            raise ValueError("That model name has characters a model name never has")
        workspace.panes[pane_index].model = cleaned
        _write_workspaces(root, workspaces)
        return workspace
