"""Zani Platform — harness orchestration (bring-your-own CLI agents).

Keep this package initializer light: the web server imports
``core.platform.agents_store`` on startup and must not pull in Textual.
"""

from core.platform.harness_spec import HarnessSpec, HarnessStatus
from core.platform.orchestrator import HarnessOrchestrator

__all__ = ["HarnessOrchestrator", "HarnessSpec", "HarnessStatus", "run_harness_tui"]


def __getattr__(name: str):
    if name == "run_harness_tui":
        from core.platform.harness_tui import run_harness_tui

        return run_harness_tui
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
