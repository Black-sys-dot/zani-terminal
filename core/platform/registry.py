"""Load harness catalog from install config + optional project overrides."""

from __future__ import annotations

import os
from pathlib import Path

import yaml

from core.platform.harness_spec import HarnessSpec

_INSTALL_CONFIG = Path(__file__).resolve().parents[2] / "config" / "harnesses.yaml"


def _parse_row(row: dict) -> HarnessSpec | None:
    if not isinstance(row, dict):
        return None
    hid = (row.get("id") or "").strip()
    if not hid:
        return None
    cmd = row.get("command") or []
    if isinstance(cmd, str):
        cmd = cmd.split()
    if not isinstance(cmd, (list, tuple)):
        cmd = []
    kind = row.get("kind")
    kind = kind.strip() if isinstance(kind, str) else "cli"
    if kind not in ("builtin", "cli"):
        kind = "cli"
    return HarnessSpec(
        id=hid,
        name=(row.get("name") or hid).strip(),
        description=(row.get("description") or "").strip(),
        kind=kind,
        command=tuple(str(c) for c in cmd),
        detect=(row.get("detect") or "").strip(),
        builtin=(row.get("builtin") or "").strip(),
        default=bool(row.get("default")),
        enabled=bool(row.get("enabled", True)),
    )


def _load_yaml(path: Path) -> list[HarnessSpec]:
    if not path.is_file():
        return []
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except (OSError, yaml.YAMLError):
        return []
    if not isinstance(data, dict):
        return []
    rows = data.get("harnesses")
    if not isinstance(rows, list):
        return []
    out: list[HarnessSpec] = []
    for row in rows:
        try:
            spec = _parse_row(row)
        except (TypeError, ValueError, AttributeError):
            continue
        if spec:
            out.append(spec)
    return out


def load_harness_registry(project_path: str | None = None) -> dict[str, HarnessSpec]:
    merged: dict[str, HarnessSpec] = {}
    for spec in _load_yaml(_INSTALL_CONFIG):
        merged[spec.id] = spec
    if project_path:
        override = Path(project_path) / ".zani" / "harnesses.yaml"
        for spec in _load_yaml(override):
            merged[spec.id] = spec
    return merged


def default_harness_id(registry: dict[str, HarnessSpec]) -> str:
    for spec in registry.values():
        if spec.default:
            return spec.id
    if "zani" in registry:
        return "zani"
    return next(iter(registry.keys()), "zani")
