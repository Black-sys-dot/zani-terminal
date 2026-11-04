"""Spawn agent commands in a host terminal emulator (Linux-first)."""

from __future__ import annotations

import os
import shlex
import shutil
import subprocess
import sys
from dataclasses import dataclass


@dataclass(frozen=True)
class SpawnResult:
    pid: int
    terminal: str
    argv: tuple[str, ...]


def _zani_tui_command() -> str:
    return f"{shlex.quote(sys.executable)} -m zani tui"


def resolve_command(agent_command: str) -> str:
    if agent_command == "__zani_tui__":
        return _zani_tui_command()
    return agent_command.strip()


def _shell_line(cwd: str, command: str) -> str:
    inner = resolve_command(command)
    return f"cd {shlex.quote(cwd)} && exec {inner}"


def _candidates(cwd: str, command: str) -> list[tuple[str, list[str]]]:
    line = _shell_line(cwd, command)
    sh = ["sh", "-lc", line]
    return [
        ("kitty", ["kitty", "--directory", cwd, "sh", "-lc", line]),
        ("wezterm", ["wezterm", "start", "--cwd", cwd, "--", "sh", "-lc", line]),
        (
            "gnome-terminal",
            ["gnome-terminal", "--working-directory", cwd, "--", "sh", "-lc", line],
        ),
        ("foot", ["foot", "sh", "-lc", line]),
        ("alacritty", ["alacritty", "--working-directory", cwd, "-e", "sh", "-lc", line]),
        ("xterm", ["xterm", "-e", "sh", "-lc", line]),
    ]


def pick_terminal() -> str | None:
    for name, argv in _candidates("/tmp", "true"):
        if shutil.which(argv[0]):
            return name
    return None


def spawn_in_terminal(cwd: str, command: str, *, env: dict[str, str] | None = None) -> SpawnResult:
    cwd = os.path.abspath(cwd)
    if not os.path.isdir(cwd):
        raise FileNotFoundError(f"Working directory does not exist: {cwd}")

    run_env = os.environ.copy()
    run_env["ZANI_PROJECT"] = cwd
    if env:
        run_env.update(env)

    last_err: Exception | None = None
    for name, argv in _candidates(cwd, command):
        if not shutil.which(argv[0]):
            continue
        try:
            proc = subprocess.Popen(
                argv,
                cwd=cwd,
                env=run_env,
                start_new_session=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return SpawnResult(pid=proc.pid, terminal=name, argv=tuple(argv))
        except OSError as exc:
            last_err = exc
            continue

    msg = "No supported terminal emulator found (install kitty, wezterm, foot, or xterm)."
    if last_err:
        msg += f" Last error: {last_err}"
    raise RuntimeError(msg)
