"""Pick the "yes" answer for a question an agent CLI is showing on screen.

Backstop for runs with auto-approve on: agents start in their own no-prompt
mode with the folder trusted, but if a yes/no question still appears (a CLI
version that asks anyway, a config write that lost a race), the harness answers
it instead of leaving the swarm waiting on a human.

Only plain confirmations are answered. Sign-in, API key and password screens
are left alone: those need the person.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

DOWN = "\x1b[B"
UP = "\x1b[A"
ENTER = "\r"

_YES = re.compile(
    r"^(yes|y\b|allow|approve|accept|trust|proceed|continue|confirm|ok\b|run\b|always)", re.I
)
_YES_ANYWHERE = re.compile(r"\b(i trust|trust this|yes,|allow)\b", re.I)
_NO = re.compile(r"^(no\b|no,|deny|reject|cancel|exit|quit|don't|do not|skip|abort)", re.I)
_NEEDS_PERSON = re.compile(
    r"sign[ -]?in|log[ -]?in|api[ -]?key|password|passphrase|one[- ]time code|verification code|"
    r"choose (a|your) (theme|text style)|select (a|your) model",
    re.I,
)
_NUMBERED = re.compile(r"^(?:[❯›>▶●*→]\s*)?(\d)[.)]\s+(.{1,120})$")
_CURSOR = re.compile(r"^([❯›>▶→])\s+(.{1,120})$")
_HINT = re.compile(r"(enter|↵).{0,12}(confirm|select)|navigate|esc to (cancel|exit)|↑|↓", re.I)
_YN = re.compile(r"\((y/n|y/N|Y/n)\)|\[(y/n|y/N|Y/n)\]")


@dataclass
class Answer:
    keys: list[str]  # sent one after another, a moment apart
    label: str  # the option chosen, for the activity feed
    signature: str  # identifies this question, to avoid answering it twice
    retry: list[str] | None = None  # second try if the same question is still up


def _is_yes(text: str) -> bool:
    text = text.strip().strip("[]()").strip()
    if _NO.match(text):
        return False
    return bool(_YES.match(text) or _YES_ANYWHERE.search(text))


def _lines(screen: str) -> list[str]:
    lines = [line.strip() for line in screen.replace("\r", "\n").split("\n")]
    lines = [line.strip("│┃║|").strip() for line in lines if line.strip()]
    return [line for line in lines if line][-30:]


def find_answer(screen: str) -> Answer | None:
    """The keys that choose "yes" on the question at the bottom of `screen`, if any."""
    lines = _lines(screen)
    if not lines:
        return None
    joined = "\n".join(lines)
    if _NEEDS_PERSON.search(joined):
        return None
    question = next((line for line in reversed(lines) if line.endswith("?")), "")

    # 1. Numbered options ("1. Yes  2. Yes, don't ask again  3. No"): press the digit.
    numbered = [(i, m) for i, line in enumerate(lines) if (m := _NUMBERED.match(line))]
    if numbered:
        last = numbered[-1][0]
        block = [m for i, m in numbered if last - i <= 8]
        for match in block:
            if _is_yes(match.group(2)):
                sig = f"num|{question}|" + "|".join(m.group(2) for m in block)
                # Most CLIs submit on the digit; Enter only if the question stays up.
                return Answer([match.group(1)], match.group(2), sig, retry=[ENTER])

    # 2. A highlighted list ("❯ No, exit" / "Yes, I trust this folder"): move, then Enter.
    for index in range(len(lines) - 1, -1, -1):
        cursor = _CURSOR.match(lines[index])
        if not cursor:
            continue
        lo = index
        while lo > 0 and index - lo < 6 and not lines[lo - 1].endswith("?") and len(lines[lo - 1]) < 90:
            lo -= 1
        hi = index
        while hi + 1 < len(lines) and hi - index < 6 and not _HINT.search(lines[hi + 1]):
            hi += 1
        options = [_CURSOR.sub(r"\2", line) for line in lines[lo : hi + 1]]
        current = index - lo
        yes = [i for i, option in enumerate(options) if _is_yes(option)]
        if not yes or not any(_HINT.search(line) for line in lines[index:]) and not question:
            break
        target = min(yes, key=lambda i: abs(i - current))
        move = target - current
        keys = [DOWN if move > 0 else UP] * abs(move) + [ENTER]
        sig = f"list|{question}|" + "|".join(options)
        return Answer(keys, options[target], sig)

    # 3. A plain (y/n) question.
    tail = lines[-1]
    if _YN.search(tail) or (_YN.search(joined) and question):
        return Answer(["y", ENTER], "y", f"yn|{tail}")
    return None
