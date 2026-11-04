"""Harness orchestrator — select and launch BYO CLI agents for a project."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from core.platform.harness_spec import HarnessSpec, HarnessStatus
from core.platform.jsonio import (
    atomic_write_json,
    project_lock,
    read_json,
    resolve_project_dir,
)
from core.platform.registry import default_harness_id, load_harness_registry


class HarnessOrchestrator:
    """
    Platform shell for one project directory.

    Unlike `ZaniMCPOrchestrator` (agent loop + MCP inside the Zani TUI harness),
    this type only catalogs harnesses and spawns external CLIs or delegates to
    built-in entrypoints.
    """

    def __init__(self, project_path: str | None = None):
        self.project_path = str(resolve_project_dir(project_path or os.getcwd()))
        self._registry = load_harness_registry(self.project_path)

    def reload(self) -> None:
        self._registry = load_harness_registry(self.project_path)

    def list_specs(self) -> list[HarnessSpec]:
        return sorted(self._registry.values(), key=lambda s: (not s.default, s.name.lower()))

    def get(self, harness_id: str) -> HarnessSpec | None:
        return self._registry.get(harness_id)

    def status(self, spec: HarnessSpec) -> HarnessStatus:
        if spec.kind == "builtin":
            return HarnessStatus(spec=spec, installed=True, detect_path=None)
        token = spec.detect or (spec.command[0] if spec.command else "")
        path = shutil.which(token) if token else None
        return HarnessStatus(spec=spec, installed=bool(path), detect_path=path)

    def list_statuses(self) -> list[HarnessStatus]:
        return [self.status(s) for s in self.list_specs()]

    def default_id(self) -> str:
        state = self._read_state()
        last = (state.get("last_harness") or "").strip()
        if last and last in self._registry:
            return last
        return default_harness_id(self._registry)

    def remember_launch(self, harness_id: str) -> None:
        state = self._read_state()
        state["last_harness"] = harness_id
        self._write_state(state)

    def build_cli_argv(self, harness_id: str, extra: list[str] | None = None) -> list[str]:
        spec = self._require_runnable(harness_id)
        if spec.kind == "builtin":
            raise ValueError(f"Harness '{harness_id}' is built-in; use run_builtin() instead.")
        argv = list(spec.command)
        if extra:
            argv.extend(extra)
        return argv

    def run_cli(
        self,
        harness_id: str,
        extra: list[str] | None = None,
        *,
        env: dict[str, str] | None = None,
    ) -> int:
        spec = self._require_runnable(harness_id)
        if spec.kind != "cli":
            raise ValueError(f"Harness '{harness_id}' is not a CLI harness.")
        argv = self.build_cli_argv(harness_id, extra)
        run_env = os.environ.copy()
        if env:
            run_env.update(env)
        run_env.setdefault("ZANI_PROJECT", self.project_path)
        run_env.setdefault("ZANI_HARNESS", harness_id)
        self.remember_launch(harness_id)
        proc = subprocess.run(argv, cwd=self.project_path, env=run_env)
        return int(proc.returncode)

    def _require_runnable(self, harness_id: str) -> HarnessSpec:
        spec = self.get(harness_id)
        if not spec:
            raise KeyError(f"Unknown harness '{harness_id}'.")
        st = self.status(spec)
        if not st.runnable:
            if not spec.enabled:
                raise RuntimeError(f"Harness '{harness_id}' is disabled in config.")
            token = spec.detect or (spec.command[0] if spec.command else "")
            expected = f"(expected `{token}` on PATH)" if token else "(no command configured)"
            raise RuntimeError(f"Harness '{harness_id}' is not installed {expected}")
        return spec

    def _state_path(self) -> Path:
        # Kept separate from platform.json so the web settings writer and the
        # CLI harness runner never race on one document.
        return Path(self.project_path) / ".zani" / "harness_state.json"

    def _read_state(self) -> dict:
        data = read_json(self._state_path())
        return data if isinstance(data, dict) else {}

    def _write_state(self, data: dict) -> None:
        path = self._state_path()
        with project_lock(Path(self.project_path)):
            atomic_write_json(path, data)
