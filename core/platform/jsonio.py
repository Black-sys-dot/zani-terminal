"""Small JSON persistence helpers shared by platform state stores.

Every `.zani/*.json` write goes through here so that concurrent readers never
see a truncated file and read-modify-write cycles are serialized per project.
"""

from __future__ import annotations

import fcntl
import json
import os
import tempfile
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

_guard = threading.Lock()
_locks: dict[str, threading.RLock] = {}


def resolve_project_dir(project_path: str) -> Path:
    """Expand and validate a project path without creating it."""
    if not isinstance(project_path, str) or not project_path.strip():
        raise ValueError("project path is required")
    path = Path(project_path).expanduser()
    if not path.is_absolute():
        path = Path.cwd() / path
    try:
        path = path.resolve(strict=False)
    except TypeError:
        path = path.resolve()
    if path.exists() and not path.is_dir():
        raise ValueError(f"project path is not a directory: {path}")
    return path


def _lock_for(root: Path) -> threading.RLock:
    key = str(root)
    with _guard:
        lock = _locks.get(key)
        if lock is None:
            lock = threading.RLock()
            _locks[key] = lock
        return lock


@contextmanager
def project_lock(root: Path) -> Iterator[None]:
    """Serialize read-modify-write for one project, in-process and across processes."""
    zani = root / ".zani"
    zani.mkdir(parents=True, exist_ok=True)
    lock = _lock_for(root)
    with lock:
        fd = os.open(zani, os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)


def read_json(path: Path) -> object | None:
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError, TypeError):
        return None


def atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            if not text.endswith("\n"):
                handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp_path, path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    try:
        dir_fd = os.open(path.parent, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(dir_fd)
    except OSError:
        pass
    finally:
        os.close(dir_fd)


def atomic_write_json(path: Path, data: object) -> None:
    atomic_write_text(path, json.dumps(data, indent=2, ensure_ascii=False) + "\n")
