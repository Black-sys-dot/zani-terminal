"""Best-effort focus of an external terminal window by launcher PID (Linux)."""

from __future__ import annotations

import shutil
import subprocess


def focus_process(pid: int) -> bool:
    if pid <= 0:
        return False
    if _hypr_focus(pid):
        return True
    if _sway_focus(pid):
        return True
    if _wmctrl_xdotool_focus(pid):
        return True
    return False


def _hypr_focus(pid: int) -> bool:
    if not shutil.which("hyprctl"):
        return False
    proc = subprocess.run(
        ["hyprctl", "dispatch", "focuswindow", f"pid:{pid}"],
        capture_output=True,
        timeout=3,
    )
    return proc.returncode == 0


def _sway_focus(pid: int) -> bool:
    if not shutil.which("swaymsg"):
        return False
    proc = subprocess.run(
        ["swaymsg", f"[pid={pid}] focus"],
        capture_output=True,
        timeout=3,
    )
    return proc.returncode == 0


def _wmctrl_xdotool_focus(pid: int) -> bool:
    if not shutil.which("xdotool") or not shutil.which("wmctrl"):
        return False
    win = subprocess.run(
        ["xdotool", "search", "--pid", str(pid)],
        capture_output=True,
        text=True,
        timeout=3,
    )
    if win.returncode != 0 or not win.stdout.strip():
        return False
    wid = win.stdout.strip().splitlines()[0]
    proc = subprocess.run(
        ["wmctrl", "-i", "-a", wid],
        capture_output=True,
        timeout=3,
    )
    return proc.returncode == 0
