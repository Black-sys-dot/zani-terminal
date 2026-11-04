"""Harness descriptors: built-in Zani TUI or external CLI processes."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

HarnessKind = Literal["builtin", "cli"]


@dataclass(frozen=True)
class HarnessSpec:
    id: str
    name: str
    description: str = ""
    kind: HarnessKind = "cli"
    command: tuple[str, ...] = ()
    detect: str = ""
    builtin: str = ""
    default: bool = False
    enabled: bool = True


@dataclass
class HarnessStatus:
    spec: HarnessSpec
    installed: bool
    detect_path: str | None = None

    @property
    def runnable(self) -> bool:
        if not self.spec.enabled:
            return False
        if self.spec.kind == "builtin":
            return True
        return self.installed
