"""Zani Harness — orchestrator TUI with external terminal agents."""

from __future__ import annotations

import os
import sys

from textual import on
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Horizontal, Vertical
from textual.widgets import Footer, Input, Static

from core.platform.agents_store import (
    ZANI_BUILTIN_ID,
    AgentDef,
    PlatformSettings,
    add_agent,
    load_agents,
    load_settings,
    remove_agent,
    save_settings,
)
from core.platform.sessions import AgentSession, drop_session, prune_sessions, register_session
from core.platform.terminal_spawn import spawn_in_terminal
from core.platform.window_focus import focus_process
from core.themes import get_theme


class HarnessTUI(App):
    TITLE = "Zani Harness"
    CSS = """
    Screen { background: ansi_black; color: ansi_white; }
    #root { height: 100%; }
    #header {
        height: 1;
        padding: 0 1;
        background: ansi_black;
        color: ansi_bright_black;
    }
    #body { height: 1fr; }
    #sidebar {
        width: 26;
        height: 100%;
        border-right: solid ansi_bright_black;
        padding: 0 1;
    }
    #canvas {
        width: 1fr;
        height: 100%;
        padding: 0 1;
    }
    #prompt_row {
        height: auto;
        display: none;
        padding: 0 1 1 1;
        border-top: solid ansi_bright_black;
    }
    #prompt_row.-visible { display: block; }
    #path_input {
        height: 3;
        border: solid ansi_bright_black;
    }
    """

    BINDINGS = [
        Binding("q", "quit", "Quit"),
        Binding("ctrl+c", "quit", show=False),
        Binding("a", "add_agent", "Add agent"),
        Binding("d", "delete_agent", "Remove"),
        Binding("g", "toggle_global_cwd", "Global cwd"),
        Binding("tab", "switch_pane", "Pane"),
        Binding("left", "focus_sidebar", show=False),
        Binding("right", "focus_canvas", show=False),
    ]

    def __init__(self, project_path: str | None = None):
        super().__init__()
        self.project_path = os.path.abspath(project_path or os.getcwd())
        self.zani_theme = get_theme()
        self.settings = load_settings(self.project_path)
        self.agents: list[AgentDef] = []
        self.sessions: list[AgentSession] = []
        self.pane = "sidebar"
        self.agent_index = 0
        self.session_index = 0
        self._wizard: list[str] = []
        self._wizard_data: dict[str, str] = {}
        self._pending_agent: AgentDef | None = None
        self._status_msg = ""

    def compose(self) -> ComposeResult:
        yield Vertical(
            Static(id="header"),
            Horizontal(
                Static(id="sidebar"),
                Static(id="canvas"),
                id="body",
            ),
            Vertical(
                Input(placeholder="", id="path_input"),
                id="prompt_row",
            ),
            Footer(),
            id="root",
        )

    def on_mount(self) -> None:
        self._reload()
        self.set_interval(1.0, self._tick)
        self.query_one("#path_input", Input).display = False

    def _reload(self) -> None:
        self.agents = load_agents(self.project_path)
        self.sessions = prune_sessions(self.project_path)
        self.agent_index = min(self.agent_index, max(0, len(self.agents) - 1))
        self.session_index = min(self.session_index, max(0, len(self.sessions) - 1))
        self._paint()

    def _tick(self) -> None:
        before = len(self.sessions)
        self.sessions = prune_sessions(self.project_path)
        if len(self.sessions) != before:
            self.session_index = min(self.session_index, max(0, len(self.sessions) - 1))
            self._paint()

    def _paint(self) -> None:
        g = "ON" if self.settings.global_cwd else "OFF"
        self.query_one("#header", Static).update(
            f" Zani Harness · project {self.project_path} · global cwd {g} · Tab switch pane"
        )
        self._paint_sidebar()
        self._paint_canvas()

    def _paint_sidebar(self) -> str:
        lines = [f"[bold {self.zani_theme.mauve}]Agents[/]", ""]
        for i, agent in enumerate(self.agents):
            mark = "›" if self.pane == "sidebar" and i == self.agent_index else " "
            glyph = agent.glyph()
            name = agent.name
            if agent.builtin:
                name += f" [{self.zani_theme.subtext}]built-in[/]"
            if self.pane == "sidebar" and i == self.agent_index:
                lines.append(f"[reverse]{mark} {glyph} {name}[/]")
            else:
                lines.append(f"{mark} {glyph} [{self.zani_theme.text}]{name}[/]")
        lines.append("")
        lines.append(f"[{self.zani_theme.subtext}]Enter launch · a add · d remove[/]")
        body = "\n".join(lines)
        self.query_one("#sidebar", Static).update(body)
        return body

    def _paint_canvas(self) -> None:
        lines = [f"[bold {self.zani_theme.mauve}]Running[/]", ""]
        if not self.sessions:
            lines.append(f"[{self.zani_theme.subtext}]No open terminals. Select an agent and press Enter.[/]")
        else:
            cols = 2
            for i, sess in enumerate(self.sessions):
                selected = self.pane == "canvas" and i == self.session_index
                border = self.zani_theme.mauve if selected else self.zani_theme.subtext
                title = sess.agent_name
                status = "open" if sess.running() else "closed"
                card = (
                    f"[{border}]╭─ {title} ─╮[/]\n"
                    f"[{self.zani_theme.text}] {status} · {sess.uptime_label()}[/]\n"
                    f"[{self.zani_theme.subtext}] {sess.command[:40]}[/]\n"
                    f"[{self.zani_theme.subtext}] {sess.cwd}[/]\n"
                    f"[{border}]╰{'─' * (len(title) + 4)}╯[/]"
                )
                if selected:
                    card = f"[reverse]{card}[/]"
                lines.append(card)
                if (i + 1) % cols == 0:
                    lines.append("")
        lines.append("")
        if self._status_msg:
            lines.append(f"[{self.zani_theme.peach}]{self._status_msg}[/]")
        lines.append(f"[{self.zani_theme.subtext}]Enter focus terminal · ↑↓ move[/]")
        self.query_one("#canvas", Static).update("\n".join(lines))

    def action_switch_pane(self) -> None:
        self.pane = "canvas" if self.pane == "sidebar" else "sidebar"
        self._paint()

    def action_focus_sidebar(self) -> None:
        self.pane = "sidebar"
        self._paint()

    def action_focus_canvas(self) -> None:
        self.pane = "canvas"
        self._paint()

    def on_key(self, event) -> None:
        if self._wizard:
            return
        key = event.key
        if key == "up":
            if self.pane == "sidebar" and self.agents:
                self.agent_index = (self.agent_index - 1) % len(self.agents)
                self._paint()
                event.prevent_default()
            elif self.pane == "canvas" and self.sessions:
                self.session_index = (self.session_index - 1) % len(self.sessions)
                self._paint()
                event.prevent_default()
        elif key == "down":
            if self.pane == "sidebar" and self.agents:
                self.agent_index = (self.agent_index + 1) % len(self.agents)
                self._paint()
                event.prevent_default()
            elif self.pane == "canvas" and self.sessions:
                self.session_index = (self.session_index + 1) % len(self.sessions)
                self._paint()
                event.prevent_default()
        elif key == "enter":
            event.prevent_default()
            if self.pane == "sidebar":
                self._launch_selected_agent()
            else:
                self._focus_selected_session()

    def _launch_selected_agent(self) -> None:
        if not self.agents:
            return
        agent = self.agents[self.agent_index]
        self._pending_agent = agent
        if self.settings.global_cwd:
            self._spawn_agent(agent, self.project_path)
        else:
            self._begin_path_prompt(agent)

    def _begin_path_prompt(self, agent: AgentDef) -> None:
        self._pending_agent = agent
        row = self.query_one("#prompt_row")
        row.add_class("-visible")
        inp = self.query_one("#path_input", Input)
        inp.display = True
        inp.value = self.project_path
        inp.placeholder = f"Directory for {agent.name}"
        inp.focus()

    def _end_path_prompt(self) -> None:
        row = self.query_one("#prompt_row")
        row.remove_class("-visible")
        inp = self.query_one("#path_input", Input)
        inp.display = False
        inp.blur()

    @on(Input.Submitted, "#path_input")
    def on_path_submitted(self, event: Input.Submitted) -> None:
        if self._wizard:
            self._wizard_submit(event.value)
            return
        path = os.path.expanduser(event.value.strip())
        agent = self._pending_agent
        self._end_path_prompt()
        if agent:
            self._spawn_agent(agent, path)

    def _spawn_agent(self, agent: AgentDef, cwd: str) -> None:
        self._status_msg = ""
        try:
            result = spawn_in_terminal(cwd, agent.command)
        except (OSError, RuntimeError) as exc:
            self._status_msg = str(exc)
            self._paint()
            return
        register_session(
            self.project_path,
            agent_id=agent.id,
            agent_name=agent.name,
            command=agent.command,
            cwd=cwd,
            pid=result.pid,
            terminal=result.terminal,
        )
        self.sessions = prune_sessions(self.project_path)
        self.pane = "canvas"
        self.session_index = len(self.sessions) - 1
        self._status_msg = f"Opened {agent.name} in {result.terminal} (pid {result.pid})"
        self._paint()
        self._focus_pid(result.pid)

    def _focus_selected_session(self) -> None:
        if not self.sessions:
            return
        sess = self.sessions[self.session_index]
        if not sess.running():
            drop_session(self.project_path, sess.session_id)
            self.sessions = prune_sessions(self.project_path)
            self._status_msg = "Session ended — removed card."
            self._paint()
            return
        ok = self._focus_pid(sess.pid)
        self._status_msg = (
            "Focused terminal." if ok else "Could not auto-focus — Alt+Tab to the window."
        )
        self._paint()

    def _focus_pid(self, pid: int) -> bool:
        return focus_process(pid)

    def action_add_agent(self) -> None:
        self._wizard = ["name", "command", "logo"]
        self._wizard_data = {}
        self._status_msg = "Add agent: type display name"
        self._show_prompt("Agent name")

    def action_delete_agent(self) -> None:
        if not self.agents or self.pane != "sidebar":
            self._status_msg = "Select an agent in the sidebar to remove."
            self._paint()
            return
        agent = self.agents[self.agent_index]
        if agent.id == ZANI_BUILTIN_ID:
            self._status_msg = "Cannot remove built-in Zani agent."
            self._paint()
            return
        remove_agent(self.project_path, agent.id)
        self._reload()
        self._status_msg = f"Removed {agent.name}."
        self._paint()

    def action_toggle_global_cwd(self) -> None:
        self.settings.global_cwd = not self.settings.global_cwd
        save_settings(self.project_path, self.settings)
        self._paint()

    def _show_prompt(self, placeholder: str) -> None:
        row = self.query_one("#prompt_row")
        row.add_class("-visible")
        inp = self.query_one("#path_input", Input)
        inp.display = True
        inp.value = ""
        inp.placeholder = placeholder
        inp.focus()

    def _wizard_submit(self, value: str) -> None:
        if not self._wizard:
            return
        step = self._wizard.pop(0)
        text = value.strip()
        if step == "name" and not text:
            self._status_msg = "Name required."
            self._wizard.insert(0, "name")
            self._paint()
            return
        if step == "command" and not text:
            self._status_msg = "Command required (e.g. agy, claude)."
            self._wizard.insert(0, "command")
            self._paint()
            return
        self._wizard_data[step] = text
        if self._wizard:
            next_step = self._wizard[0]
            labels = {
                "name": "Agent name",
                "command": "Launch command (e.g. agy)",
                "logo": "Logo file path (optional, Enter to skip)",
            }
            self._show_prompt(labels.get(next_step, ""))
            return
        self._end_path_prompt()
        add_agent(
            self.project_path,
            self._wizard_data.get("name", "Agent"),
            self._wizard_data.get("command", ""),
            self._wizard_data.get("logo", ""),
        )
        self._wizard_data = {}
        self._reload()
        self._status_msg = "Agent added."
        self._paint()


def run_harness_tui(project_path: str | None = None) -> None:
    if sys.platform != "linux":
        raise SystemExit("Zani Harness terminal spawning is Linux-only for now.")
    if os.environ.get("ZANI_DOCKER") == "1" and not os.environ.get("DISPLAY"):
        raise SystemExit(
            "Zani Harness must run on the host to open external terminals "
            "(install zani locally or use `python -m zani platform` outside Docker)."
        )
    app = HarnessTUI(project_path)
    app.run()
