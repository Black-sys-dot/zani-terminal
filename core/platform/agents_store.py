"""User-defined agents stored per project (`.zani/agents.json`)."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from dataclasses import asdict, dataclass
from pathlib import Path

from core.platform.jsonio import (
    atomic_write_text,
    project_lock,
    read_json,
    resolve_project_dir,
)

ZANI_BUILTIN_ID = "zani"
ZANI_BUILTIN_COMMAND = "__zani_tui__"
_FOCUS_VALUES = frozenset({"sidebar", "canvas"})
LOGO_MEDIA = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
}
_MEDIA_EXT = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "image/svg+xml": ".svg",
    "image/x-icon": ".ico",
}
MAX_LOGO_BYTES = 10 * 1024 * 1024
AGENTS_SCHEMA_VERSION = 1
SETTINGS_SCHEMA_VERSION = 1
BACKUP_LIMIT = 10

@dataclass
class AgentDef:
    id: str
    name: str
    command: str
    logo_path: str = ""
    builtin: bool = False

    def glyph(self) -> str:
        if self.logo_path and os.path.isfile(self.logo_path):
            return "◆"
        return (self.name[:1] or "?").upper()


@dataclass
class PlatformSettings:
    global_cwd: bool = True
    last_focus: str = "sidebar"  # sidebar | canvas

    @classmethod
    def from_dict(cls, data: dict) -> PlatformSettings:
        if not isinstance(data, dict):
            return cls()
        if "global_cwd" in data:
            global_cwd = _as_bool(data.get("global_cwd"), True)
        else:
            global_cwd = True
        return cls(global_cwd=global_cwd, last_focus=_as_focus(data.get("last_focus")))


def _as_bool(value: object, default: bool) -> bool:
    """Parse a JSON bool without treating every non-empty string as true."""
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str):
        token = value.strip().lower()
        if token in {"1", "true", "yes", "on"}:
            return True
        if token in {"0", "false", "no", "off"}:
            return False
    return default


def _as_focus(value: object) -> str:
    if isinstance(value, str):
        token = value.strip().lower()
        if token in _FOCUS_VALUES:
            return token
    return "sidebar"


def _text(value: object) -> str:
    if isinstance(value, str):
        return value.strip()
    return ""


def _require_text(value: object, label: str) -> str:
    text = _text(value)
    if not text:
        raise ValueError(f"Agent {label} is required")
    return text


def _project_dir(project_path: str) -> Path:
    return resolve_project_dir(project_path)


def _agents_path(root: Path) -> Path:
    return root / ".zani" / "agents.json"


def _settings_path(root: Path) -> Path:
    return root / ".zani" / "platform.json"


def _backup_agents(root: Path, reason: str) -> Path | None:
    source = _agents_path(root)
    if not source.is_file():
        return None
    backups = root / ".zani" / "backups"
    backups.mkdir(parents=True, exist_ok=True)
    target = backups / f"agents-{reason}-{time.strftime('%Y%m%d-%H%M%S')}.json"
    try:
        shutil.copy2(source, target)
    except OSError:
        return None
    for old in sorted(backups.glob("agents-*.json"))[:-BACKUP_LIMIT]:
        try:
            old.unlink()
        except OSError:
            pass
    return target


def backup_agents(project_path: str, reason: str) -> Path | None:
    """Explicit backup hook for future data migrations."""
    root = _project_dir(project_path)
    with project_lock(root):
        return _backup_agents(root, reason)


def default_zani_agent() -> AgentDef:
    return AgentDef(
        id=ZANI_BUILTIN_ID,
        name="Zani",
        command=ZANI_BUILTIN_COMMAND,
        builtin=True,
    )


def _canonical_zani(logo_path: str = "") -> AgentDef:
    agent = default_zani_agent()
    agent.logo_path = _text(logo_path)
    return agent


def _row_agent(row: object) -> AgentDef | None:
    if not isinstance(row, dict):
        return None
    aid = _text(row.get("id"))
    if not aid:
        return None
    logo_path = _text(row.get("logo_path"))
    if aid == ZANI_BUILTIN_ID:
        return _canonical_zani(logo_path)
    if "name" in row and row.get("name") is not None:
        name = _text(row.get("name"))
        if not name:
            return None
    else:
        name = aid
    command = _text(row.get("command"))
    if not command:
        return None
    return AgentDef(id=aid, name=name, command=command, logo_path=logo_path, builtin=False)


def _normalize(agents: list[AgentDef]) -> list[AgentDef]:
    zani_logo = ""
    users: list[AgentDef] = []
    seen: set[str] = set()
    for agent in agents:
        aid = _text(agent.id)
        if not aid:
            continue
        if aid == ZANI_BUILTIN_ID:
            if not zani_logo:
                zani_logo = _text(agent.logo_path)
            continue
        if aid in seen:
            continue
        name = _text(agent.name)
        command = _text(agent.command)
        if not name or not command:
            continue
        seen.add(aid)
        users.append(
            AgentDef(
                id=aid,
                name=name,
                command=command,
                logo_path=_text(agent.logo_path),
                builtin=False,
            )
        )
    return [_canonical_zani(zani_logo), *users]


def _read_agents(root: Path) -> list[AgentDef]:
    data = read_json(_agents_path(root))
    if isinstance(data, list):
        rows: object = data
    elif isinstance(data, dict):
        rows = data.get("agents")
    else:
        rows = None
    if not isinstance(rows, list):
        return [_canonical_zani()]
    parsed: list[AgentDef] = []
    for row in rows:
        try:
            agent = _row_agent(row)
        except (TypeError, ValueError, AttributeError):
            continue
        if agent is not None:
            parsed.append(agent)
    return _normalize(parsed)


def _write_agents(root: Path, agents: list[AgentDef]) -> list[AgentDef]:
    cleaned = _normalize(agents)
    existing = read_json(_agents_path(root))
    payload = dict(existing) if isinstance(existing, dict) else {}
    payload["agents"] = [asdict(agent) for agent in cleaned]
    payload.setdefault("schema_version", AGENTS_SCHEMA_VERSION)
    text = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    atomic_write_text(_agents_path(root), text)
    return cleaned


def _fresh_id(existing: set[str]) -> str:
    for _ in range(8):
        aid = uuid.uuid4().hex[:10]
        if aid not in existing and aid != ZANI_BUILTIN_ID:
            return aid
    while True:
        aid = uuid.uuid4().hex
        if aid not in existing and aid != ZANI_BUILTIN_ID:
            return aid


def load_agents(project_path: str) -> list[AgentDef]:
    root = _project_dir(project_path)
    zani = root / ".zani"
    if not zani.is_dir():
        return [_canonical_zani()]
    with project_lock(root):
        return _read_agents(root)


def save_agents(project_path: str, agents: list[AgentDef]) -> None:
    root = _project_dir(project_path)
    with project_lock(root):
        _write_agents(root, agents)


def get_agent(project_path: str, agent_id: str) -> AgentDef | None:
    target = _text(agent_id)
    if not target:
        return None
    return next((agent for agent in load_agents(project_path) if agent.id == target), None)


def update_agent(
    project_path: str,
    agent_id: str,
    *,
    name: str | None = None,
    command: str | None = None,
    logo_path: str | None = None,
) -> AgentDef:
    target = _text(agent_id)
    if not target:
        raise KeyError(agent_id)
    if target == ZANI_BUILTIN_ID:
        raise ValueError("The built-in Zani agent cannot be edited")
    root = _project_dir(project_path)
    with project_lock(root):
        agents = _read_agents(root)
        current = next((agent for agent in agents if agent.id == target), None)
        if current is None:
            raise KeyError(target)
        next_name = _require_text(name, "name") if name is not None else current.name
        next_command = _require_text(command, "command") if command is not None else current.command
        previous_logo = current.logo_path
        next_logo = previous_logo
        if logo_path is not None:
            logo_source = _text(logo_path)
            if not logo_source:
                next_logo = ""
            elif logo_source != previous_logo:
                next_logo = _import_logo(root, target, logo_source)
        updated = AgentDef(
            id=target,
            name=next_name,
            command=next_command,
            logo_path=next_logo,
            builtin=False,
        )
        _write_agents(root, [updated if agent.id == target else agent for agent in agents])
        if previous_logo and previous_logo != next_logo:
            _remove_managed_logo(root, previous_logo)
        return updated


def _sniff_image(path: Path) -> str | None:
    try:
        with path.open("rb") as handle:
            head = handle.read(256)
    except OSError:
        return None
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if head.startswith(b"RIFF") and head[8:12] == b"WEBP":
        return "image/webp"
    if head.startswith(b"\x00\x00\x01\x00"):
        return "image/x-icon"
    start = head.lstrip().lower()
    if start.startswith(b"<svg") or (start.startswith(b"<?xml") and b"<svg" in head.lower()):
        return "image/svg+xml"
    return None


def logo_media_type(path: Path) -> str:
    media = LOGO_MEDIA.get(path.suffix.lower()) or _sniff_image(path)
    if not media:
        raise ValueError("Logo must be an image file (png, jpg, gif, webp, svg, or ico)")
    return media


def resolve_logo(project_path: str, logo_path: str) -> Path:
    """Absolute image file for a stored or typed logo path."""
    raw = _text(logo_path)
    if not raw:
        raise ValueError("Logo path is empty")
    expanded = os.path.expanduser(raw)
    if not os.path.isabs(expanded):
        expanded = os.path.join(str(_project_dir(project_path)), expanded)
    try:
        path = Path(expanded).resolve()
    except (OSError, RuntimeError, ValueError) as exc:
        raise ValueError(f"Logo file not found: {raw}") from exc
    if not path.is_file():
        raise ValueError(f"Logo file not found: {raw}")
    logo_media_type(path)
    return path


def _logos_dir(root: Path) -> Path:
    return root / ".zani" / "logos"


def _managed_logo_path(root: Path, value: str) -> Path | None:
    raw = _text(value)
    if not raw:
        return None
    path = Path(os.path.expanduser(raw))
    if not path.is_absolute():
        path = root / path
    try:
        resolved = path.resolve(strict=False)
    except (OSError, RuntimeError):
        return None
    try:
        resolved.relative_to(_logos_dir(root).resolve(strict=False))
    except ValueError:
        return None
    return resolved


def _remove_managed_logo(root: Path, value: str) -> None:
    path = _managed_logo_path(root, value)
    if path is None or not path.is_file():
        return
    try:
        path.unlink()
    except OSError:
        pass


def _download_logo(url: str, target: Path) -> None:
    request = urllib.request.Request(url, headers={"User-Agent": "Zani/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            length = response.headers.get("Content-Length")
            if length:
                try:
                    declared = int(length)
                except (TypeError, ValueError):
                    declared = 0
                if declared > MAX_LOGO_BYTES:
                    raise ValueError("Logo image is too large")
            total = 0
            with target.open("wb") as handle:
                while True:
                    chunk = response.read(64 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_LOGO_BYTES:
                        raise ValueError("Logo image is too large")
                    handle.write(chunk)
    except (urllib.error.URLError, OSError) as exc:
        raise ValueError(f"Could not download logo: {exc}") from exc


def _file_digest(path: Path) -> str:
    digest = hashlib.sha1()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(64 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()[:10]


def _import_logo(root: Path, agent_id: str, source: str) -> str:
    """Copy or download an image into `.zani/logos` and return its project-relative path."""
    source = _text(source)
    if not source:
        raise ValueError("Logo path is empty")
    logos = _logos_dir(root)
    logos.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{agent_id}.", suffix=".tmp", dir=logos)
    os.close(fd)
    tmp = Path(tmp_name)
    try:
        if source.lower().startswith(("http://", "https://")):
            _download_logo(source, tmp)
        else:
            path = resolve_logo(str(root), source)
            try:
                size = path.stat().st_size
            except OSError as exc:
                raise ValueError(f"Could not read logo: {exc}") from exc
            if size > MAX_LOGO_BYTES:
                raise ValueError("Logo image is too large")
            try:
                shutil.copyfile(path, tmp)
            except OSError as exc:
                raise ValueError(f"Could not import logo: {exc}") from exc
        media = logo_media_type(tmp)
        target = logos / f"{agent_id}-{_file_digest(tmp)}{_MEDIA_EXT.get(media, '.png')}"
        os.replace(tmp, target)
        try:
            os.chmod(target, 0o644)
        except OSError:
            pass
        return target.relative_to(root).as_posix()
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def migrate_external_logos(project_path: str) -> int:
    """Copy legacy external agent logos into the project's managed logo folder."""
    root = _project_dir(project_path)
    if not _agents_path(root).is_file():
        return 0
    migrated = 0
    with project_lock(root):
        agents = _read_agents(root)
        changed = False
        for agent in agents:
            if agent.builtin or not agent.logo_path:
                continue
            if _managed_logo_path(root, agent.logo_path) is not None:
                continue
            try:
                imported = _import_logo(root, agent.id, agent.logo_path)
            except (ValueError, OSError):
                continue
            agent.logo_path = imported
            changed = True
            migrated += 1
        if changed:
            _backup_agents(root, "logo-migration")
            _write_agents(root, agents)
    return migrated


def add_agent(project_path: str, name: str, command: str, logo_path: str = "") -> AgentDef:
    name = _require_text(name, "name")
    command = _require_text(command, "command")
    if logo_path is None:
        logo_source = ""
    elif isinstance(logo_path, str):
        logo_source = logo_path.strip()
    else:
        raise ValueError("Agent logo_path must be a string")
    root = _project_dir(project_path)
    with project_lock(root):
        agents = _read_agents(root)
        agent_id = _fresh_id({item.id for item in agents})
        logo = _import_logo(root, agent_id, logo_source) if logo_source else ""
        agent = AgentDef(
            id=agent_id,
            name=name,
            command=command,
            logo_path=logo,
            builtin=False,
        )
        agents.append(agent)
        _write_agents(root, agents)
        return agent


def remove_agent(project_path: str, agent_id: str) -> bool:
    agent_id = _text(agent_id)
    if not agent_id or agent_id == ZANI_BUILTIN_ID:
        return False
    root = _project_dir(project_path)
    if not (root / ".zani").is_dir():
        return False
    with project_lock(root):
        agents = _read_agents(root)
        target = next((agent for agent in agents if agent.id == agent_id), None)
        if target is None:
            return False
        _write_agents(root, [agent for agent in agents if agent.id != agent_id])
        _remove_managed_logo(root, target.logo_path)
        return True


def _read_settings(root: Path) -> PlatformSettings:
    data = read_json(_settings_path(root))
    if not isinstance(data, dict):
        return PlatformSettings()
    return PlatformSettings.from_dict(data)


def _clean_settings(settings: PlatformSettings) -> PlatformSettings:
    global_cwd = settings.global_cwd if isinstance(settings.global_cwd, bool) else _as_bool(settings.global_cwd, True)
    return PlatformSettings(global_cwd=global_cwd, last_focus=_as_focus(settings.last_focus))


def load_settings(project_path: str) -> PlatformSettings:
    root = _project_dir(project_path)
    if not (root / ".zani").is_dir():
        return PlatformSettings()
    with project_lock(root):
        return _read_settings(root)


def save_settings(project_path: str, settings: PlatformSettings) -> None:
    root = _project_dir(project_path)
    cleaned = _clean_settings(settings)
    with project_lock(root):
        existing = read_json(_settings_path(root))
        payload = dict(existing) if isinstance(existing, dict) else {}
        payload.update(
            {"global_cwd": cleaned.global_cwd, "last_focus": cleaned.last_focus}
        )
        payload.setdefault("schema_version", SETTINGS_SCHEMA_VERSION)
        atomic_write_text(_settings_path(root), json.dumps(payload, indent=2))
