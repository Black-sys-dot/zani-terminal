"""Which models each agent CLI offers, read from the CLI itself.

Each CLI lists the models the signed-in account can use; Claude Code takes
aliases that always point at the newest model of each family. Lists are cached
for a while, since asking a CLI takes a second or two.
"""

from __future__ import annotations

import json
import os
import shlex
import subprocess
import threading
import time
from dataclasses import asdict, dataclass

from core.swarm.launch import model_kind

CACHE_SECONDS = 600
_TIMEOUT = 25


@dataclass
class ModelChoice:
    id: str
    label: str
    default: bool = False


_CLAUDE = [
    ModelChoice("fable", "Fable (newest, most capable)"),
    ModelChoice("opus", "Opus"),
    ModelChoice("sonnet", "Sonnet"),
    ModelChoice("haiku", "Haiku (fastest)"),
]

_cache: dict[str, tuple[float, list[ModelChoice], str]] = {}
_lock = threading.Lock()


def _run(argv: list[str]) -> str:
    """Run through the login shell, like agent sessions, so PATH matches theirs."""
    env = dict(os.environ)
    env.setdefault("NO_COLOR", "1")
    shell = env.get("SHELL") or "/bin/bash"
    out = subprocess.run(
        [shell, "-lc", shlex.join(argv)],
        stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=_TIMEOUT, env=env,
    )
    return out.stdout


def _cursor_like(binary: str) -> list[ModelChoice]:
    choices = []
    for line in _run([binary, "--list-models"]).splitlines():
        line = line.strip()
        if line[:2] in ("- ", "* "):
            name = line[2:].strip()
            default = name.endswith("(default)")
            name = name.removesuffix("(default)").strip()
            if name:
                choices.append(ModelChoice(name, name, default))
    return choices


def _agy(binary: str) -> list[ModelChoice]:
    choices = []
    for line in _run([binary, "models"]).splitlines():
        parts = line.split("\t")
        if len(parts) >= 2 and parts[0].strip() and " " not in parts[0].strip():
            choices.append(ModelChoice(parts[0].strip(), parts[1].strip()))
    return choices


def _codex(binary: str) -> list[ModelChoice]:
    data = json.loads(_run([binary, "debug", "models"]) or "{}")
    return [
        ModelChoice(m["slug"], m.get("display_name") or m["slug"])
        for m in data.get("models", [])
        if m.get("slug") and m.get("visibility", "list") == "list"
    ]


def _cmd(binary: str) -> list[ModelChoice]:
    choices = []
    for line in _run([binary, "models"]).splitlines():
        line = line.strip().lstrip("-*• ").strip()
        if line and " " not in line and len(line) < 80 and any(c.isdigit() for c in line):
            choices.append(ModelChoice(line, line))
    return choices


def list_models(command: str, refresh: bool = False) -> dict:
    """{kind, models: [{id, label, default}], note} for an agent command."""
    kind = model_kind(command)
    try:
        binary = shlex.split(command)[0]
    except (ValueError, IndexError):
        binary = ""
    key = f"{kind}:{binary}"
    with _lock:
        hit = _cache.get(key)
        if hit and not refresh and time.time() - hit[0] < CACHE_SECONDS:
            return {"kind": kind, "models": [asdict(m) for m in hit[1]], "note": hit[2]}
    note = ""
    models: list[ModelChoice] = []
    try:
        if kind == "claude":
            models = list(_CLAUDE)
        elif kind == "grok":
            models = _cursor_like(binary)
        elif kind == "agy":
            models = _agy(binary)
        elif kind == "codex":
            models = _codex(binary)
        elif kind == "cmd":
            models = _cmd(binary)
        else:
            note = "Zani does not know how to pick a model for this agent."
    except (OSError, subprocess.SubprocessError, ValueError, KeyError) as exc:
        note = f"Could not ask the agent for its models ({type(exc).__name__})."
    if kind and not models and not note:
        note = "The agent listed no models. It may need you to sign in first; you can still type a model name."
    with _lock:
        _cache[key] = (time.time(), models, note)
    return {"kind": kind, "models": [asdict(m) for m in models], "note": note}
