"""Type briefings and nudges into agents' terminals, only while they are quiet.

Typing into a TUI that is showing an approval prompt would answer it, so the
loop never types while the last screen output looks like a question. With
auto-approve on, such a question is answered "yes" instead (autoanswer.py),
once, with one retry; if it stays up, the agent is marked "needs you".
"""

from __future__ import annotations

import asyncio
import re
import time

from typing import TYPE_CHECKING

from core.swarm.autoanswer import find_answer
from core.swarm.hub import SwarmHub
from core.swarm.launch import server_name, switches_in_session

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
QUIET_FOR_SWITCH = 3.0  # seconds of quiet before a queued model switch is applied
QUIET_FOR_ANSWER = 1.2
WORKING_WINDOW = 2.5
ANSWER_MEMORY = 20.0  # seconds before the same question counts as new again

# Per agent: the question last answered, how many tries, and when.
_answered: dict[str, tuple[str, int, float]] = {}


async def _type(session, text: str) -> None:
    session.write(text.encode("utf-8"))
    await asyncio.sleep(0.35)
    session.write(b"\r")


async def _press(session, keys: list[str]) -> None:
    for key in keys:
        session.write(key.encode("utf-8"))
        await asyncio.sleep(0.12)


def _auto_answer(member, tail: str, now: float):
    """Keys that answer "yes" for this agent, or None to leave it to the person."""
    answer = find_answer(screen_text(tail)[-4000:])
    if answer is None:
        return None, None
    sig, tries, at = _answered.get(member.token, ("", 0, 0.0))
    if sig != answer.signature or now - at > ANSWER_MEMORY:
        tries = 0
    if tries == 0:
        keys = answer.keys
    elif tries == 1 and answer.retry:
        keys = answer.retry
    else:
        return None, None  # answered and still there: the person has to look
    _answered[member.token] = (answer.signature, tries + 1, now)
    return keys, answer.label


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
    presses: list[tuple[object, list[str]]] = []
    dirty = []
    effects: list[tuple[object, dict]] = []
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
                tail = session.tail_text()
                prompt = looks_like_prompt(tail)
                if prompt and run.auto_approve and quiet > QUIET_FOR_ANSWER:
                    keys, label = _auto_answer(member, tail, now)
                    if keys:
                        presses.append((session, keys))
                        hub._activity(run, "ZANI", "approve", f"answered {member.callsign}'s prompt: {label}")
                        changed = True
                        continue
                activity = "needs-you" if (prompt and quiet > 1.5) else ("working" if quiet < WORKING_WINDOW else "idle")
                status = "online" if (member.kicked_off or member.last_call_at) else "starting"
                changed |= hub.set_presence(run, member, status, activity)
                if prompt:
                    continue
                # A model switch asked for mid-run waits for a quiet moment
                # between steps, then follows the CLI's own rules: Claude
                # switches in place with /model, the others restart on it.
                if member.pending_model is not None and member.kicked_off and quiet > QUIET_FOR_SWITCH:
                    model = member.pending_model
                    member.pending_model = None
                    member.model = model
                    shown = model or "its default model"
                    if switches_in_session(member.command):
                        actions.append((session, f"/model {model or 'default'}"))
                        hub._activity(run, "ZANI", "model", f"switched {member.callsign} to {shown}")
                    else:
                        effects.append((run, {"kind": "restart", "pane": member.pane_index, "by": member.callsign, "model": model}))
                        hub._activity(run, "ZANI", "model", f"restarting {member.callsign} on {shown}; it picks its task back up")
                    effects.append((run, {"kind": "model", "by": member.callsign, "model": model}))
                    changed = True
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
                    if member.linked:
                        follow = f"Call situation on the `{server_name(member.link_kind)}` MCP server."
                    else:
                        follow = f"Read {run.discussion_path()} for the details."
                    actions.append((session, f"[zani] {reasons}. {follow}"))
                    hub._activity(run, "ZANI", "nudge", f"pinged {member.callsign}: {reasons}")
                    changed = True
            if changed:
                dirty.append(run)
    # Updates go out first; typing into terminals is slow and must not hold them back.
    for run, fx in effects:
        hub._fx(run, fx)
    for run in dirty:
        hub._dirty(run)
    # Each agent's keys and messages in its own lane, so one agent never waits for another.
    lanes: dict[int, list] = {}
    for session, keys in presses:
        lanes.setdefault(id(session), []).append(("press", session, keys))
    for session, text in actions:
        lanes.setdefault(id(session), []).append(("type", session, text))

    async def lane(steps: list) -> None:
        for kind, session, payload in steps:
            if kind == "press":
                await _press(session, payload)
            else:
                await _type(session, payload)

    if lanes:
        await asyncio.gather(*(lane(steps) for steps in lanes.values()), return_exceptions=True)
