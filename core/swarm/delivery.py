"""Type briefings and nudges into agents' terminals, only while they are quiet.

Typing into a TUI that is showing an approval prompt would answer it, so the
loop never types while the last screen output looks like a question.
"""

from __future__ import annotations

import asyncio
import re
import time

from typing import TYPE_CHECKING

from core.swarm.hub import SwarmHub

if TYPE_CHECKING:
    from core.web.pty_pool import PtyPool

_CURSOR_RIGHT = re.compile(r"\x1b\[(\d*)C")
_CURSOR_MOVE = re.compile(r"\x1b\[\d*(?:;\d*)?[ABEFGHJKdf]")
_ANSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\x1b[@-Z\\-_]")
# Matched against the screen tail with all whitespace removed, because TUIs
# such as Claude Code draw spaces as cursor movements.
_PROMPT_COMPACT = (
    "(y/n)",
    "[y/n]",
    "doyouwant",
    "entertoconfirm",
    "esctocancel",
    "esctoexit",
    "trustthisfolder",
    "trustthefiles",
    "doyoutrust",
    "allowonce",
    "alwaysallow",
    "yes,and",
    "yes,allow",
    "pressentertocontinue",
    "waitingforapproval",
    "waitingforconfirmation",
    "approvethis",
    "allowthis",
    "selectanoption",
    "1.yes",
)


def screen_text(tail: str) -> str:
    text = _CURSOR_RIGHT.sub(lambda m: " " * min(int(m.group(1) or 1), 8), tail)
    text = _CURSOR_MOVE.sub("\n", text)
    return _ANSI.sub("", text)


def looks_like_prompt(tail: str) -> bool:
    compact = re.sub(r"\s+", "", screen_text(tail)[-1500:]).lower()
    return any(pattern in compact for pattern in _PROMPT_COMPACT)


QUIET_FOR_KICKOFF = 3.0
QUIET_FOR_NUDGE = 4.0
WORKING_WINDOW = 2.5

async def _type(session, text: str) -> None:
    session.write(text.encode("utf-8"))
    await asyncio.sleep(0.35)
    session.write(b"\r")


async def delivery_loop(hub: SwarmHub, pool: "PtyPool") -> None:
    while True:
        await asyncio.sleep(1.0)
        try:
            await _tick(hub, pool)
        except Exception:  # never let the loop die
            pass


async def _tick(hub: SwarmHub, pool: "PtyPool") -> None:
    now = time.time()
    actions: list[tuple[object, str]] = []
    dirty = []
    with hub.lock:
        for run in list(hub.runs.values()):
            changed = False
            for member in run.members.values():
                if not member.session_id:
                    continue
                session = pool.get(member.session_id)
                if session is None or not session.running():
                    changed |= hub.set_presence(run, member, "exited" if session else "offline", "idle")
                    continue
                quiet = now - session.last_output_at
                prompt = looks_like_prompt(session.tail_text())
                activity = "needs-you" if (prompt and quiet > 1.5) else ("working" if quiet < WORKING_WINDOW else "idle")
                status = "online" if (member.kicked_off or member.last_call_at) else "starting"
                changed |= hub.set_presence(run, member, status, activity)
                if prompt:
                    continue
                age = now - session.started_at
                if not member.kicked_off:
                    if age > 4.0 and quiet > QUIET_FOR_KICKOFF and member.kickoff_text:
                        member.kicked_off = True
                        member.status = "online"
                        actions.append((session, member.kickoff_text))
                        hub._activity(run, "ZANI", "brief", f"briefed {member.callsign}")
                        changed = True
                    continue
                if member.nudges and quiet > QUIET_FOR_NUDGE and run.status != "stopped":
                    reasons = "; ".join(member.nudges[:4])
                    member.nudges.clear()
                    actions.append((session, f"[zani] {reasons}. Call the zani situation tool."))
                    hub._activity(run, "ZANI", "nudge", f"pinged {member.callsign}: {reasons}")
                    changed = True
            if changed:
                dirty.append(run)
    for session, text in actions:
        await _type(session, text)
    for run in dirty:
        hub._dirty(run)
