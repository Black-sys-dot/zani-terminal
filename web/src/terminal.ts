import { FitAddon } from "xterm-addon-fit";
import { Terminal } from "xterm";

import type { Agent } from "./api";
import { el } from "./dom";
import { copyText, logoUrl, shortenPath, statusLabel } from "./format";
import { icons } from "./icons";
import type { Connection, PaneSession } from "./state";

export type TerminalActions = {
  onPhase: (sessionId: string, phase: Connection, note?: string) => void;
  onRestart: (tab: PaneSession) => void;
  onToast: (message: string, kind: "info" | "success" | "error") => void;
};

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function terminalTheme() {
  return {
    background: cssVar("--term-bg", "#0a0b0e"),
    foreground: cssVar("--term-fg", "#ece6d8"),
    cursor: cssVar("--signal", "#e4b15a"),
    cursorAccent: cssVar("--signal-ink", "#1c1408"),
    selectionBackground: cssVar("--term-selection", "#3d3628"),
    black: cssVar("--term-black", "#1a1c22"),
    red: cssVar("--danger", "#e08b84"),
    green: cssVar("--ok", "#8fbf8a"),
    yellow: cssVar("--signal", "#e4b15a"),
    blue: cssVar("--struct", "#8aa4c8"),
    magenta: cssVar("--term-magenta", "#c4a0c0"),
    cyan: cssVar("--term-cyan", "#8fb8b0"),
    white: cssVar("--term-fg", "#e7e2d6"),
    brightBlack: cssVar("--ink-3", "#6e7480"),
    brightWhite: cssVar("--term-bright", "#f6f1e6"),
  };
}

function toolButton(label: string, icon: string, action: () => void): HTMLButtonElement {
  const button = el("button", {
    class: "icon-btn",
    html: icon,
    attrs: { type: "button", title: label, "aria-label": label },
  });
  button.addEventListener("click", action);
  return button;
}

export class SessionTerminal {
  readonly view: HTMLElement;
  private readonly body: HTMLDivElement;
  private readonly pip: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly cwdText: HTMLElement;
  private readonly recoverBtn: HTMLButtonElement;
  private readonly term: Terminal;
  private readonly fitAddon: FitAddon;
  private readonly resizeObserver: ResizeObserver;
  private readonly inputDisposable: { dispose(): void };
  private readonly actions: TerminalActions;
  private tab: PaneSession;
  private ws: WebSocket | null = null;
  private pending: string[] = [];
  private phase: Connection = "idle";
  private note: string | undefined;
  private disposed = false;

  constructor(tab: PaneSession, agent: Agent | undefined, actions: TerminalActions) {
    this.tab = tab;
    this.actions = actions;

    this.pip = el("span", { class: "pip" });
    this.nameEl = el("strong", { class: "session-name", text: tab.agent_name });
    this.statusEl = el("span", { class: "session-state" });
    this.cwdText = el("span", { class: "cwd-text" });

    const avatar = el("span", { class: "session-avatar" });
    if (agent?.logo_path) {
      const image = new Image();
      image.alt = "";
      image.src = logoUrl(agent.id);
      image.onerror = () => {
        avatar.textContent = (agent.name.charAt(0) || "?").toUpperCase();
      };
      avatar.append(image);
    } else {
      avatar.textContent = ((agent?.name ?? tab.agent_name).charAt(0) || "?").toUpperCase();
    }

    const cwdButton = el("button", {
      class: "cwd-chip",
      attrs: { type: "button", title: "Copy working directory" },
      children: [el("span", { class: "cwd-icon", html: icons.folder }), this.cwdText],
    });
    cwdButton.addEventListener("click", () => void this.copyCwd());

    this.recoverBtn = el("button", {
      class: "btn btn-ghost btn-sm session-recover",
      attrs: { type: "button", hidden: true },
    });
    this.recoverBtn.addEventListener("click", () => {
      if (this.phase === "lost") this.connect();
      else if (this.phase === "ended") this.actions.onRestart(this.tab);
    });

    const header = el("header", {
      class: "session-head",
      children: [
        el("div", {
          class: "session-title",
          children: [this.pip, avatar, this.nameEl, this.statusEl],
        }),
        cwdButton,
        el("div", {
          class: "session-tools",
          children: [
            toolButton("Copy terminal buffer", icons.copy, () => void this.copyBuffer()),
            toolButton("Clear terminal", icons.broom, () => this.term.clear()),
            this.recoverBtn,
          ],
        }),
      ],
    });

    this.body = el("div", { class: "term-body" });
    this.view = el("section", {
      class: "session-view session-view--pane",
      attrs: {
        role: "region",
        "aria-label": `${tab.agent_name} terminal`,
        hidden: true,
      },
      children: [header, this.body],
    });

    this.term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: cssVar("--mono", '"Adwaita Mono", ui-monospace, monospace'),
      theme: terminalTheme(),
    });
    this.fitAddon = new FitAddon();
    this.term.loadAddon(this.fitAddon);
    this.term.open(this.body);
    this.inputDisposable = this.term.onData((data) => this.send(data));

    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(this.body);
    document.addEventListener("visibilitychange", this.onVisibility);

    this.applyPhase(tab.phase, tab.note, false);
    this.updateTab(tab);
  }

  get sessionId(): string {
    return this.tab.session_id;
  }

  updateTab(tab: PaneSession): void {
    this.tab = tab;
    this.nameEl.textContent = tab.agent_name;
    this.cwdText.textContent = shortenPath(tab.cwd, 44);
    if (tab.phase !== this.phase || tab.note !== this.note) {
      this.applyPhase(tab.phase, tab.note, false);
    }
  }

  connect(): void {
    if (this.disposed) return;
    this.closeSocket();
    this.pending = [];
    this.applyPhase("connecting", undefined, true);
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(
      `${protocol}//${location.host}/ws/terminal/${encodeURIComponent(this.tab.session_id)}`,
    );
    ws.binaryType = "arraybuffer";
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.applyPhase("live", undefined, true);
      this.sendResize();
      for (const chunk of this.pending.splice(0)) {
        if (ws.readyState === WebSocket.OPEN) ws.send(chunk);
      }
      if (!this.view.hidden) this.term.focus();
    };
    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      if (typeof event.data === "string") this.term.write(event.data);
      else this.term.write(new Uint8Array(event.data as ArrayBuffer));
    };
    ws.onerror = () => {
      /* onclose reports the failure */
    };
    ws.onclose = (event: CloseEvent) => {
      if (this.ws !== ws || this.disposed) return;
      this.ws = null;
      this.handleClose(event.code);
    };
  }

  show(focus = true): void {
    if (this.disposed) return;
    if (!this.view.hidden) {
      this.fit();
      if (focus && this.phase !== "ended") this.term.focus();
      return;
    }
    this.view.hidden = false;
    requestAnimationFrame(() => {
      this.fit();
      if (focus && this.phase !== "ended") this.term.focus();
    });
  }

  refresh(): void {
    this.fit();
  }

  hide(): void {
    if (this.view.hidden) return;
    this.view.hidden = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.inputDisposable.dispose();
    this.closeSocket();
    this.term.dispose();
    this.view.remove();
  }

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.fit();
  };

  private applyPhase(phase: Connection, note: string | undefined, notify: boolean): void {
    this.phase = phase;
    this.note = note;
    this.pip.className = `pip pip--${phase}`;
    this.statusEl.textContent = note || statusLabel(phase);
    this.view.classList.toggle("is-ended", phase === "ended");
    this.view.classList.toggle("is-lost", phase === "lost");

    if (phase === "lost") {
      this.recoverBtn.hidden = false;
      this.recoverBtn.innerHTML = `${icons.refresh}<span>Reconnect</span>`;
    } else if (phase === "ended") {
      this.recoverBtn.hidden = false;
      this.recoverBtn.innerHTML = `${icons.refresh}<span>Restart</span>`;
    } else {
      this.recoverBtn.hidden = true;
    }

    if (notify) this.actions.onPhase(this.tab.session_id, phase, note);
  }

  get session(): PaneSession {
    return this.tab;
  }

  private handleClose(code: number): void {
    if (code === 4409) {
      this.writeNotice("[already open in another tab]");
      this.applyPhase("lost", "Open in another tab", true);
      return;
    }
    if (code === 1000 || code === 4404) {
      this.writeNotice("[session ended]");
      this.applyPhase("ended", undefined, true);
      return;
    }
    this.writeNotice("[connection lost — reconnect]");
    this.applyPhase("lost", "Connection lost", true);
  }

  private send(data: string): void {
    if (this.phase === "ended") return;
    const ws = this.ws;
    if (ws?.readyState === WebSocket.OPEN) ws.send(data);
    else if (ws?.readyState === WebSocket.CONNECTING) this.pending.push(data);
  }

  private sendResize(): void {
    const ws = this.ws;
    if (ws?.readyState !== WebSocket.OPEN) return;
    if (this.term.cols < 2 || this.term.rows < 1) return;
    ws.send(JSON.stringify({ type: "resize", cols: this.term.cols, rows: this.term.rows }));
  }

  private fit(): void {
    if (this.disposed || this.view.hidden) return;
    const rect = this.body.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    this.fitAddon.fit();
    this.sendResize();
  }

  private closeSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) ws.close();
  }

  private writeNotice(text: string): void {
    this.term.write(`\r\n\x1b[90m${text}\x1b[0m\r\n`);
  }

  private async copyCwd(): Promise<void> {
    const ok = await copyText(this.tab.cwd);
    this.actions.onToast(ok ? "Working directory copied" : "Could not copy directory", ok ? "success" : "error");
  }

  private async copyBuffer(): Promise<void> {
    const buffer = this.term.buffer.active;
    const lines: string[] = [];
    for (let index = 0; index < buffer.length; index += 1) {
      lines.push(buffer.getLine(index)?.translateToString(true) ?? "");
    }
    const text = lines.join("\n").replace(/\s+$/, "");
    const ok = await copyText(text);
    this.actions.onToast(ok ? "Terminal copied" : "Could not copy terminal", ok ? "success" : "error");
  }
}
