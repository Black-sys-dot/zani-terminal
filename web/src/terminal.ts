import { FitAddon } from "xterm-addon-fit";
import { Terminal } from "xterm";

import type { Agent } from "./api";
import { el } from "./dom";
import { logoUrl, shortenPath, statusLabel } from "./format";
import { createEmblem, isMissionUI } from "./emblem";
import { setLogoSrc } from "./logo-motion";
import { icons } from "./icons";
import { nativePaste, openExternalUrl, pastedFilePaths, readClipboard, writeClipboard } from "./platform";
import type { Connection, PaneSession } from "./state";
import { createTerminalLinkProvider } from "./terminal-links";

export type TerminalActions = {
  onPhase: (sessionId: string, phase: Connection, note?: string) => void;
  onRestart: (tab: PaneSession) => void;
  onToast: (message: string, kind: "info" | "success" | "error") => void;
  onToggleMaximize?: () => void;
  onActivity?: (sessionId: string, busy: boolean) => void;
  fontSize?: number;
};

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function withAlpha(color: string, alpha: number): string {
  const hex = color.match(/^#([\da-f]{6})$/i);
  if (hex) {
    const n = Number.parseInt(hex[1], 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  const short = color.match(/^#([\da-f]{3})$/i);
  if (short) {
    const [r, g, b] = short[1].split("").map((channel) => Number.parseInt(channel + channel, 16));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

function terminalTheme() {
  const bg = cssVar("--term-bg", "#0a0b0e");
  // Frequency, while an agent is on: the glyph canvas stays translucent so
  // the waves behind the speaker show through empty cells, but dim enough that
  // text stays in front.
  const background = document.body.classList.contains("fq-carrier") ? withAlpha(bg, 0.58) : bg;
  return {
    background,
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

const ACTIVITY_BUCKETS = 24;
const ACTIVITY_BUCKET_MS = 5000;

// Questions an agent CLI asks before it can continue.
const INPUT_PROMPT =
  /do you want to (proceed|make|create|run|allow|continue|apply|overwrite|delete)|allow (this )?command\?|approve (this|the)\b|\b(y\/n|yes\/no)\b|\[y\/n\]|press enter to continue|waiting for (your )?(approval|confirmation|input)|❯\s*1\.\s*yes/i;

// Footer hints and empty prompts that TUIs keep at the bottom of the screen.
const PREVIEW_NOISE =
  /^[>❯›$#%]\s*$|for shortcuts|shift\+tab to cycle|bypass permissions|auto-accept edits|accept edits on|ctrl\+[a-z] to |press enter to|\? for help/i;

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
  private readonly avatar: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly cwdText: HTMLElement;
  private readonly recoverBtn: HTMLButtonElement;
  private readonly maximizeBtn: HTMLButtonElement;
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
  private resizeTimer: number | null = null;
  private activityTimer: number | null = null;
  private busy = false;
  private lastOutput = 0;
  private currentAgent: Agent | undefined;
  /** Bytes of output per ACTIVITY_BUCKET_MS bucket, newest last. */
  private readonly activityBuckets: number[] = new Array(ACTIVITY_BUCKETS).fill(0);
  private activityBucketAt = 0;

  constructor(tab: PaneSession, agent: Agent | undefined, actions: TerminalActions) {
    this.tab = tab;
    this.currentAgent = agent;
    this.actions = actions;

    this.pip = el("span", { class: "pip" });
    this.nameEl = el("strong", { class: "session-name", text: tab.agent_name });
    this.statusEl = el("span", { class: "session-state" });
    this.cwdText = el("span", { class: "cwd-text" });

    this.avatar = el("span", { class: "session-avatar" });
    this.renderAgentAvatar(agent);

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

    this.maximizeBtn = toolButton("Maximize pane", icons.maximize, () => {
      this.actions.onToggleMaximize?.();
    });

    const header = el("header", {
      class: "session-head",
      children: [
        el("div", {
          class: "session-title",
          children: [this.pip, this.avatar, this.nameEl, this.statusEl],
        }),
        cwdButton,
        el("div", {
          class: "session-tools",
          children: [
            toolButton("Copy terminal buffer", icons.copy, () => void this.copyBuffer()),
            toolButton("Clear terminal", icons.broom, () => this.term.clear()),
            this.maximizeBtn,
            this.recoverBtn,
          ],
        }),
      ],
    });
    header.addEventListener("dblclick", (event) => {
      if ((event.target as HTMLElement | null)?.closest("button")) return;
      this.actions.onToggleMaximize?.();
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
      fontSize: actions.fontSize ?? 13,
      lineHeight: 1.25,
      fontFamily: cssVar("--mono", '"Adwaita Mono", ui-monospace, monospace'),
      theme: terminalTheme(),
      linkHandler: {
        activate: (_event, text) => {
          this.actions.onToast("Opening link in browser…", "info");
          void openExternalUrl(text);
        },
      },
    });
    this.fitAddon = new FitAddon();
    this.term.loadAddon(this.fitAddon);
    this.term.registerLinkProvider(
      createTerminalLinkProvider(this.term, (url) => {
        this.actions.onToast("Opening link in browser…", "info");
        void openExternalUrl(url);
      }),
    );
    this.term.open(this.body);
    this.inputDisposable = this.term.onData((data) => this.send(data));

    // Custom key handler: Ctrl+Shift+C / Ctrl+C for copy, Ctrl+Shift+V / Ctrl+V for paste
    this.term.attachCustomKeyEventHandler((event: KeyboardEvent) => {
      if (event.type !== "keydown") return true;

      const isCtrlOrCmd = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Copy: Ctrl+Shift+C always; Ctrl+C / Cmd+C when text is selected
      if (isCtrlOrCmd && key === "c") {
        if (event.shiftKey || this.term.hasSelection()) {
          const selection = this.term.getSelection();
          if (selection) {
            void writeClipboard(selection).then((ok) => {
              this.actions.onToast(ok ? "Copied selection" : "Failed to copy", ok ? "info" : "error");
            });
          }
          return false; // Prevent sending \x03 (SIGINT) to CLI
        }
        return true; // No selection: let Ctrl+C send SIGINT to process
      }

      // Paste: Ctrl+Shift+V, Ctrl+V, or Cmd+V. Returning false only stops xterm
      // from turning the key into ^V; the browser's native paste still fires on
      // xterm's textarea and xterm's own paste handler sends it (with bracketed
      // paste). Reading the clipboard here as well would paste the text twice.
      if (isCtrlOrCmd && key === "v") {
        return false;
      }

      return true;
    });

    // xterm's own paste handler only takes text. When the paste carries an
    // image or copied files instead, take over before xterm (capture phase)
    // and paste their paths, which agent CLIs turn into attachments. Files
    // must be read from the event now: the DataTransfer empties afterwards.
    this.body.addEventListener(
      "paste",
      (event: ClipboardEvent) => {
        const data = event.clipboardData;
        if (!data || data.getData("text/plain")) return; // xterm pastes text
        const files = Array.from(data.files);
        if (!files.length) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void this.pasteFiles(files);
      },
      true,
    );

    // Right-click context menu in terminal
    this.body.addEventListener("contextmenu", (event: MouseEvent) => {
      event.preventDefault();
      this.openContextMenu(event.clientX, event.clientY);
    });

    // Middle-click to paste (standard Linux terminal behavior)
    this.body.addEventListener("auxclick", (event: MouseEvent) => {
      if (event.button === 1) {
        event.preventDefault();
        void this.pasteFromClipboard();
      }
    });

    this.resizeObserver = new ResizeObserver(() => {
      if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.fit(), 40);
    });
    this.resizeObserver.observe(this.body);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("resize", this.onWindowResize);

    this.applyPhase(tab.phase, tab.note, false);
    this.updateTab(tab);
  }

  /** Connection phase, for overviews such as the Mission Control board. */
  get connection(): Connection {
    return this.phase;
  }

  /** True while the agent is printing output (cleared ~1.6s after it stops). */
  get isBusy(): boolean {
    return this.busy;
  }

  /** Epoch ms of the last output received, or 0 if none yet. */
  get lastOutputAt(): number {
    return this.lastOutput;
  }

  /**
   * Output volume over the last ACTIVITY_BUCKETS * ACTIVITY_BUCKET_MS ms,
   * oldest first, for activity sparklines.
   */
  activity(): number[] {
    this.rollActivity(Date.now());
    return [...this.activityBuckets];
  }

  private recordActivity(bytes: number): void {
    this.rollActivity(Date.now());
    this.activityBuckets[this.activityBuckets.length - 1] += bytes;
  }

  private rollActivity(now: number): void {
    const bucket = Math.floor(now / ACTIVITY_BUCKET_MS);
    if (!this.activityBucketAt) this.activityBucketAt = bucket;
    const shift = Math.min(ACTIVITY_BUCKETS, bucket - this.activityBucketAt);
    if (shift <= 0) return;
    this.activityBuckets.splice(0, shift);
    for (let i = 0; i < shift; i += 1) this.activityBuckets.push(0);
    this.activityBucketAt = bucket;
  }

  /**
   * The question on screen when the agent is waiting for the user ("" if none): a permission
   * prompt (Claude Code, Codex), a y/n question, "press enter". Only checked
   * while the agent is quiet, so streamed text does not trigger it.
   */
  inputPrompt(): string {
    if (this.disposed || this.busy || this.phase !== "live") return "";
    // The last 14 lines with text on screen, wherever the agent drew them.
    const buffer = this.term.buffer.active;
    const bottom = Math.min(buffer.length, buffer.viewportY + this.term.rows);
    const lines: string[] = [];
    for (let y = bottom - 1; y >= buffer.viewportY && lines.length < 14; y -= 1) {
      const text = buffer.getLine(y)?.translateToString(true) ?? "";
      if (text.trim() || lines.length) lines.unshift(text);
    }
    const hit = lines.findIndex((line) => INPUT_PROMPT.test(line));
    if (hit < 0) return "";
    // Matched a menu option ("❯ 1. Yes"): show the question above it instead.
    let index = hit;
    for (let y = hit; y >= 0; y -= 1) {
      if (lines[y].includes("?")) {
        index = y;
        break;
      }
    }
    const text = lines[index].replace(/[│┃║╭╮╰╯─━]/g, "").trim();
    return text.length > 160 ? `${text.slice(0, 159)}…` : text || "Waiting for your input";
  }


  /**
   * The bottom-most meaningful line on screen: what the agent is doing or
   * said last. Box-drawing, spinners and footer hints are skipped.
   */
  previewLine(): string {
    if (this.disposed) return "";
    const buffer = this.term.buffer.active;
    const bottom = Math.min(buffer.length, buffer.viewportY + this.term.rows);
    const top = Math.max(0, bottom - this.term.rows);
    for (let y = bottom - 1; y >= top; y -= 1) {
      const raw = buffer.getLine(y)?.translateToString(true) ?? "";
      const text = raw
        .replace(/[\u2500-\u259f\u2800-\u28ff]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (text.replace(/[^\p{L}\p{N}]/gu, "").length < 3) continue;
      if (PREVIEW_NOISE.test(text)) continue;
      return text.length > 220 ? `${text.slice(0, 219)}…` : text;
    }
    return "";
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

  /** Redraw the header avatar (after a UI theme switch). */
  refreshAvatar(): void {
    this.renderAgentAvatar(this.currentAgent);
  }

  updateAgent(agent: Agent | undefined): void {
    this.currentAgent = agent;
    this.renderAgentAvatar(agent);
  }

  applyAppearance(fontSize: number): void {
    if (this.disposed) return;
    this.term.options.theme = terminalTheme();
    this.term.options.fontFamily = cssVar("--mono", '"Adwaita Mono", ui-monospace, monospace');
    if (this.term.options.fontSize !== fontSize) {
      this.term.options.fontSize = fontSize;
    }
    this.scheduleFit();
  }

  setMaximized(maximized: boolean): void {
    this.maximizeBtn.innerHTML = maximized ? icons.minimize : icons.maximize;
    const label = maximized ? "Restore pane grid" : "Maximize pane";
    this.maximizeBtn.title = label;
    this.maximizeBtn.setAttribute("aria-label", label);
    this.maximizeBtn.classList.toggle("is-active", maximized);
    this.scheduleFit();
  }

  private markActivity(): void {
    if (!this.busy) {
      this.busy = true;
      this.view.classList.add("is-busy");
      this.actions.onActivity?.(this.tab.session_id, true);
    }
    if (this.activityTimer !== null) window.clearTimeout(this.activityTimer);
    this.activityTimer = window.setTimeout(() => {
      this.activityTimer = null;
      this.busy = false;
      this.view.classList.remove("is-busy");
      this.actions.onActivity?.(this.tab.session_id, false);
    }, 1600);
  }

  private renderAgentAvatar(agent: Agent | undefined): void {
    const name = agent?.name ?? this.tab.agent_name;
    this.avatar.replaceChildren();
    this.avatar.classList.toggle("has-emblem", isMissionUI());
    if (isMissionUI()) {
      this.avatar.append(createEmblem(name, "agent"));
      return;
    }
    if (agent?.logo_path) {
      const image = new Image();
      image.alt = "";
      setLogoSrc(image, logoUrl(agent.id, agent.logo_path));
      image.onerror = () => {
        this.avatar.textContent = (name.charAt(0) || "?").toUpperCase();
      };
      this.avatar.append(image);
      return;
    }
    this.avatar.textContent = (name.charAt(0) || "?").toUpperCase();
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
      this.lastOutput = Date.now();
      this.recordActivity(
        typeof event.data === "string" ? event.data.length : (event.data as ArrayBuffer).byteLength,
      );
      this.markActivity();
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
      this.scheduleFit();
      if (focus && this.phase !== "ended") this.term.focus();
      return;
    }
    this.view.hidden = false;
    this.scheduleFit();
    if (focus && this.phase !== "ended") this.term.focus();
  }

  refresh(): void {
    this.scheduleFit();
  }

  hide(): void {
    if (this.view.hidden) return;
    this.view.hidden = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    if (this.resizeTimer !== null) {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
    }
    if (this.activityTimer !== null) {
      window.clearTimeout(this.activityTimer);
      this.activityTimer = null;
    }
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("resize", this.onWindowResize);
    this.inputDisposable.dispose();
    this.closeSocket();
    this.term.dispose();
    this.view.remove();
  }

  private scheduleFit(): void {
    if (this.disposed) return;
    this.fit();
    requestAnimationFrame(() => this.fit());
    for (const delay of [80, 250, 600]) {
      window.setTimeout(() => this.fit(), delay);
    }
  }

  private readonly onVisibility = (): void => {
    if (!document.hidden) this.scheduleFit();
  };

  private readonly onWindowResize = (): void => {
    this.scheduleFit();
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

  /** Context-menu / middle-click paste. */
  private async pasteFromClipboard(): Promise<void> {
    // In the app, run a real native paste into xterm's textarea so text,
    // files and images take exactly the same route as Ctrl+V.
    this.term.focus();
    if (await nativePaste()) return;
    try {
      const text = await readClipboard();
      // term.paste() applies bracketed paste and newline normalisation.
      if (text) this.term.paste(text);
    } catch {
      /* ignore read errors */
    }
  }

  /** Paste copied files or images as paths the agent CLI can attach. */
  private async pasteFiles(files: File[]): Promise<void> {
    const paths = await pastedFilePaths(files);
    if (paths === null) {
      // Plain browser: no paths available. Send ^V so agents that read the
      // clipboard themselves (Claude Code, Codex) can attach the image.
      this.send("\x16");
      return;
    }
    if (!paths.length) {
      this.actions.onToast("Could not paste that clipboard item", "error");
      return;
    }
    this.term.paste(`${paths.map(shellQuote).join(" ")} `);
  }

  private openContextMenu(x: number, y: number): void {
    document.querySelectorAll(".term-context-menu").forEach((el) => el.remove());

    const menu = el("div", { class: "term-context-menu" });
    const selection = this.term.getSelection().trim();
    const hasSel = Boolean(selection);

    const makeItem = (label: string, shortcut: string, action: () => void) => {
      const item = el("button", {
        class: "term-context-item",
        attrs: { type: "button" },
        children: [
          el("span", { text: label }),
          shortcut ? el("span", { class: "term-context-shortcut", text: shortcut }) : el("span"),
        ],
      });
      item.addEventListener("click", () => {
        menu.remove();
        action();
      });
      return item;
    };

    if (hasSel) {
      menu.append(
        makeItem("Copy", "Ctrl+C", () => {
          void writeClipboard(selection).then((ok) => {
            this.actions.onToast(ok ? "Copied selection" : "Failed to copy", ok ? "info" : "error");
          });
        }),
      );

      if (/^https?:\/\//i.test(selection)) {
        menu.append(
          makeItem("Open link in browser", "", () => {
            this.actions.onToast("Opening link in browser…", "info");
            void openExternalUrl(selection);
          }),
        );
      }
      menu.append(el("div", { class: "term-context-sep" }));
    }

    menu.append(
      makeItem("Paste", "Ctrl+V", () => {
        void this.pasteFromClipboard();
      }),
    );

    menu.append(el("div", { class: "term-context-sep" }));

    menu.append(
      makeItem("Select all", "Ctrl+A", () => {
        this.term.selectAll();
      }),
    );

    menu.append(
      makeItem("Clear terminal", "", () => {
        this.term.clear();
      }),
    );

    document.body.append(menu);
    const rect = menu.getBoundingClientRect();
    const posX = Math.min(x, window.innerWidth - rect.width - 8);
    const posY = Math.min(y, window.innerHeight - rect.height - 8);
    menu.style.left = `${Math.max(8, posX)}px`;
    menu.style.top = `${Math.max(8, posY)}px`;

    const closeHandler = (e: MouseEvent) => {
      if (!menu.contains(e.target as Node)) {
        menu.remove();
        document.removeEventListener("pointerdown", closeHandler);
      }
    };
    setTimeout(() => {
      document.addEventListener("pointerdown", closeHandler);
    }, 0);
  }

  private writeNotice(text: string): void {
    this.term.write(`\r\n\x1b[90m${text}\x1b[0m\r\n`);
  }

  private async copyCwd(): Promise<void> {
    const ok = await writeClipboard(this.tab.cwd);
    this.actions.onToast(ok ? "Working directory copied" : "Could not copy directory", ok ? "success" : "error");
  }

  private async copyBuffer(): Promise<void> {
    const buffer = this.term.buffer.active;
    const lines: string[] = [];
    for (let index = 0; index < buffer.length; index += 1) {
      lines.push(buffer.getLine(index)?.translateToString(true) ?? "");
    }
    const text = lines.join("\n").replace(/\s+$/, "");
    const ok = await writeClipboard(text);
    this.actions.onToast(ok ? "Terminal copied" : "Could not copy terminal", ok ? "success" : "error");
  }
}

/** Quote a path the way terminals do for drag-and-drop, only when needed. */
function shellQuote(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replace(/'/g, "'\\''")}'`;
}
