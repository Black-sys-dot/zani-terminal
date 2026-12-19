"""The `zani` MCP server every swarm agent is connected to.

Each agent gets its own URL, ``/swarm-mcp/<token>/mcp``. The dispatcher strips
the token, passes it on as a header, and every tool resolves the caller from
it, so agents never have to say who they are.
"""

from __future__ import annotations

from typing import Any

import anyio
from mcp.server.fastmcp import Context, FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.fastmcp.server import StreamableHTTPASGIApp
from pydantic import BaseModel, Field

from core.swarm.hub import SwarmError, get_hub

TOKEN_HEADER = b"x-zani-swarm-token"
PREFIX = "/swarm-mcp/"

INSTRUCTIONS = """\
You are inside a ZANI SWARM — not a bare terminal.
(Zani Swarm is the Zani Harness desktop app's multi-agent mode. It is not your own CLI's swarm, team or
subagent feature: do not start one of those for this mission; your teammates are the agents listed here.)

What that means:
- Several AI agents (Claude, Codex, Cursor, …) work on the SAME codebase at the SAME time, each in its own
  terminal inside the Zani Harness desktop app. A human watches everything live: every tool call you make here
  moves your coloured cursor on their screen, opens the file you work on, and shows in the activity feed.
- One agent is the MASTER (callsign LEAD). It plans, splits the mission into tasks, assigns them with a reason,
  reviews results and closes rounds. It never writes code itself. Everyone else is a CHILD with a callsign like CLD-1.
- Work happens in ROUNDS: plan → everyone builds at once → the master closes the round (a build/test check runs)
  → failures become fix tasks → next round. Breaking things is allowed; fixing them fast is the point.
- The shared memory is a discussion file (path in situation()). Read it with your normal file tools.
  Write to it ONLY with note() — kinds: note, decision (contracts/APIs/names), gotcha (traps for others).

How to work (all agents):
1. Call situation() FIRST, and again whenever you are unsure. It tells you who you are, the mission, your task,
   WHY you are doing it, what you own, what you must not touch, what teammates are doing and what changed.
2. Prefer these tools for files: open() to read, edit() / write() to change. They keep ownership and versions
   straight and drive the live view. (Your own editor tools still work; the harness watches the disk too.)
3. Stay inside the files your task gives you. Need a change in someone else's file? post() to its owner.
4. Every tool reply may end with "since your last call" lines: news for you (messages, new tasks, a teammate
   changing your file, a new round). Read them and react.
5. When a task is finished: done(task_id, summary). Stuck: done(task_id, summary, status="blocked") or post to master.
6. Record anything others must build on (API shapes, names, env vars, ports) with note(kind="decision").
7. Messages addressed to you may also arrive typed into your terminal by the harness ("[zani] …"). Answer them
   by calling situation().

Master only: plan(), assign(), reassign(), broadcast(), overview(), round_done(), finish().
Each task you assign MUST say why (how it serves the mission, what waits on it), done_when (a checkable finish
line) and the files the child owns. One owner per file per round. Keep children busy; keep your own context free.
"""


class TaskSpec(BaseModel):
    title: str = Field(description="Short imperative title, e.g. 'Product cards section'.")
    owner: str = Field(description="Callsign of the child who does it, e.g. 'CLD-1'.")
    why: str = Field(description="How this task serves the mission and what depends on it. Children read this.")
    done_when: str = Field(description="A finish line the child can check, e.g. '6 cards render from products.json'.")
    files: list[str] = Field(default_factory=list, description="Files (or folders ending in /) the child owns this round, relative to the project root.")
    depends_on: list[int] = Field(default_factory=list, description="Task numbers that must be done first.")


def _token(ctx: Context) -> str:
    request = getattr(ctx.request_context, "request", None)
    if request is None:
        raise ToolError("No request context: the swarm tools only work over the harness HTTP endpoint.")
    token = request.headers.get(TOKEN_HEADER.decode())
    if not token:
        raise ToolError("Missing swarm token. This agent was not launched by a Zani Swarm.")
    return token


async def _call(fn, *args: Any) -> str:
    try:
        return await anyio.to_thread.run_sync(lambda: fn(*args))
    except SwarmError as exc:
        raise ToolError(str(exc)) from exc


def build_server() -> FastMCP:
    hub = get_hub()
    mcp = FastMCP(
        name="zani",
        instructions=INSTRUCTIONS,
        stateless_http=True,
        json_response=True,
        log_level="WARNING",
    )

    # ------------------------------------------------------------ everyone

    @mcp.tool(description="Where am I and what should I do? Returns the environment, your role and callsign, the mission, your task with WHY and DONE WHEN, files you own and must not touch, what teammates are doing, decisions, and news since your last call. Call it first and whenever unsure.")
    async def situation(ctx: Context) -> str:
        return await _call(hub.situation, _token(ctx))

    @mcp.tool(name="open", description="Read a project file with line numbers (up to 400 lines per call). The harness moves your cursor to it so the human sees what you read. Also tells you who owns the file.")
    async def open_(ctx: Context, path: str, start_line: int = 1, end_line: int = 0) -> str:
        return await _call(hub.open_file, _token(ctx), path, start_line, end_line)

    @mcp.tool(description="Replace exact text in a project file (like a careful find-and-replace). old_text must match the current file exactly and be unique unless replace_all is true. The harness animates your edit live, bumps the file version and warns you if the file belongs to someone else.")
    async def edit(ctx: Context, path: str, old_text: str, new_text: str, replace_all: bool = False) -> str:
        return await _call(hub.edit_file, _token(ctx), path, old_text, new_text, replace_all)

    @mcp.tool(description="Create a file or overwrite it with the full content. Use edit() for small changes to existing files.")
    async def write(ctx: Context, path: str, content: str) -> str:
        return await _call(hub.write_file, _token(ctx), path, content)

    @mcp.tool(description="Run a shell command in the project root (build, tests, linters, package installs). Output is shown live to the human. Default timeout 120s, max 900s.")
    async def run(ctx: Context, command: str, timeout: int = 120) -> str:
        return await _call(hub.run_command, _token(ctx), command, timeout)

    @mcp.tool(description="Write to the shared discussion file every agent reads. kind='note' for progress or context, 'decision' for contracts others must build on (API shapes, names, ports; the master approves children's proposals; master: text='approve D3' approves one), 'gotcha' for traps others must avoid.")
    async def note(ctx: Context, text: str, kind: str = "note") -> str:
        return await _call(hub.note, _token(ctx), text, kind)

    @mcp.tool(description="Send a message to teammates. to = a callsign ('CDX-1'), several ('CLD-1, CDX-2'), 'master', 'all', or 'human' to answer the person watching (shown on their screen; the master uses it to reply when the human messages it). Children's direct messages are copied to the master. Use it to ask an owner for a change in their file, to hand over an interface, or to ask the master.")
    async def post(ctx: Context, to: str, text: str) -> str:
        return await _call(hub.post, _token(ctx), to, text)

    @mcp.tool(description="Before touching a file outside your task: who owns it this round, its version, who changed it last and whether someone is working in it right now.")
    async def check_file(ctx: Context, path: str) -> str:
        return await _call(hub.check_file, _token(ctx), path)

    @mcp.tool(description="Tell the harness where you are working when you use your own editor tools (moves your cursor on the human's screen). Cheap; call it when you switch files.")
    async def focus(ctx: Context, path: str, line: int = 1, what: str = "") -> str:
        return await _call(hub.focus, _token(ctx), path, line, what)

    @mcp.tool(description="Report a task finished (status='done'), blocked or failed, with a summary: what changed, where, and anything others must know. The master is told immediately.")
    async def done(ctx: Context, task_id: int, summary: str, status: str = "done") -> str:
        return await _call(hub.done, _token(ctx), task_id, summary, status)

    @mcp.tool(description="The live activity feed: who called what, recently (the same feed the human sees).")
    async def activity(ctx: Context, limit: int = 40) -> str:
        return await _call(hub.activity_text, _token(ctx), limit)

    # ------------------------------------------------------------- master

    @mcp.tool(description="MASTER ONLY. Start a round: assign a batch of tasks at once (each with owner, why, done_when, files, depends_on). Give every child work; one owner per file. summary = the plan in a few lines (goes into the discussion file).")
    async def plan(ctx: Context, summary: str, tasks: list[TaskSpec]) -> str:
        return await _call(hub.plan, _token(ctx), summary, [t.model_dump() for t in tasks])

    @mcp.tool(description="MASTER ONLY. Assign one more task (e.g. a fix after a failed check).")
    async def assign(
        ctx: Context,
        title: str,
        owner: str,
        why: str,
        done_when: str,
        files: list[str] | None = None,
        depends_on: list[int] | None = None,
    ) -> str:
        spec = {"title": title, "owner": owner, "why": why, "done_when": done_when, "files": files or [], "depends_on": depends_on or []}
        return await _call(hub.assign, _token(ctx), spec)

    @mcp.tool(description="MASTER ONLY. Move a task to another child, or owner='drop' to cancel it. Say why.")
    async def reassign(ctx: Context, task_id: int, owner: str, why: str = "") -> str:
        return await _call(hub.reassign, _token(ctx), task_id, owner, why)

    @mcp.tool(description="MASTER ONLY. Message every agent at once.")
    async def broadcast(ctx: Context, text: str) -> str:
        return await _call(hub.broadcast, _token(ctx), text)

    @mcp.tool(description="MASTER ONLY. The whole board: every task and status, idle agents, the last check result and questions waiting for you.")
    async def overview(ctx: Context) -> str:
        return await _call(hub.overview, _token(ctx))

    @mcp.tool(description="MASTER ONLY. Close the current round: runs the check command (build/tests), records a summary, starts the next round. Unfinished tasks carry over. If the check fails, assign fix tasks next.")
    async def round_done(ctx: Context, summary: str, check_command: str = "") -> str:
        return await _call(hub.round_done, _token(ctx), summary, check_command)

    @mcp.tool(description="MASTER ONLY. The mission is complete. Summarize what was built for the human.")
    async def finish(ctx: Context, summary: str) -> str:
        return await _call(hub.finish, _token(ctx), summary)

    return mcp


EVERYONE_TOOLS = ["situation", "open", "edit", "write", "note", "post", "check_file", "focus", "done", "activity"]
MASTER_TOOLS = ["plan", "assign", "reassign", "broadcast", "overview", "round_done", "finish"]
# `run` executes shell commands, so it is left to each agent's own approval prompt.
AUTO_ALLOWED = EVERYONE_TOOLS + MASTER_TOOLS


class SwarmMcpDispatcher:
    """ASGI middleware: routes /swarm-mcp/<token>/mcp to the MCP app, everything else to FastAPI."""

    def __init__(self, app, mcp: FastMCP) -> None:
        self.app = app
        mcp.streamable_http_app()  # creates the session manager
        self.session_manager = mcp.session_manager
        self.handler = StreamableHTTPASGIApp(self.session_manager)

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http" and scope.get("path", "").startswith(PREFIX):
            rest = scope["path"][len(PREFIX) :]
            token, _, tail = rest.partition("/")
            if not token or tail.rstrip("/") not in ("mcp", ""):
                await _plain(send, 404, b"not found")
                return
            headers = [(k, v) for k, v in scope.get("headers", []) if k.lower() != TOKEN_HEADER]
            headers.append((TOKEN_HEADER, token.encode("latin-1", errors="ignore")))
            inner = dict(scope)
            inner["headers"] = headers
            inner["path"] = "/mcp"
            inner["raw_path"] = b"/mcp"
            inner["root_path"] = ""
            await self.handler(inner, receive, send)
            return
        await self.app(scope, receive, send)


async def _plain(send, status: int, body: bytes) -> None:
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"text/plain")]})
    await send({"type": "http.response.body", "body": body})
