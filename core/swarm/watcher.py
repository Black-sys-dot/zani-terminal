"""Watch each live swarm's project folder and credit changes to agents.

Agents often edit with their own tools instead of the swarm's; this keeps the
live view honest about those edits too.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path

from watchfiles import Change, awatch

from core.swarm.hub import IGNORED_DIRS, SwarmHub


def _ignored(rel: str) -> bool:
    parts = rel.split("/")
    if any(part in IGNORED_DIRS for part in parts[:-1]):
        return True
    name = parts[-1]
    return name.endswith((".zani-tmp", ".swp", ".swx", "~", ".pyc")) or name.startswith(".#")


class SwarmWatchers:
    def __init__(self, hub: SwarmHub) -> None:
        self.hub = hub
        self.tasks: dict[str, tuple[str, asyncio.Task, asyncio.Event]] = {}

    async def supervise(self) -> None:
        while True:
            await asyncio.sleep(1.0)
            with self.hub.lock:
                wanted = {ws: run.cwd for ws, run in self.hub.runs.items()}
            for ws, (cwd, task, stop) in list(self.tasks.items()):
                if wanted.get(ws) != cwd or task.done():
                    stop.set()
                    task.cancel()
                    self.tasks.pop(ws, None)
            for ws, cwd in wanted.items():
                if ws not in self.tasks and os.path.isdir(cwd):
                    stop = asyncio.Event()
                    self.tasks[ws] = (cwd, asyncio.create_task(self._watch(ws, cwd, stop)), stop)

    async def _watch(self, workspace_id: str, cwd: str, stop: asyncio.Event) -> None:
        root = Path(cwd).resolve()

        def keep(_change: Change, path: str) -> bool:
            try:
                rel = Path(path).resolve().relative_to(root).as_posix()
            except ValueError:
                return False
            return not _ignored(rel)

        try:
            async for changes in awatch(root, watch_filter=keep, stop_event=stop, debounce=250, step=80):
                for change, path in changes:
                    try:
                        rel = Path(path).resolve().relative_to(root).as_posix()
                    except ValueError:
                        continue
                    if os.path.isdir(path):
                        continue
                    await asyncio.to_thread(self.hub.external_change, workspace_id, rel, change == Change.deleted)
        except (asyncio.CancelledError, FileNotFoundError):
            return
        except Exception:
            return
