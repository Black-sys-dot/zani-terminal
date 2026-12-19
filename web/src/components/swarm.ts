import {
  swarmApi,
  type Agent,
  type SwarmFx,
  type SwarmMember,
  type SwarmSnapshot,
  type SwarmTask,
  type Workspace,
} from "../api";
import { el, reconcile } from "../dom";
import { shortenPath } from "../format";
import { icons } from "../icons";

/**
 * Swarm UI theme (Theme 4): many agents, one codebase, live.
 *
 * A code-editor layout driven by the swarm hub: the project tree on the left,
 * split editor tiles in the middle (1 / 2 / 4 / 6 / 8, one per file being
 * worked on) with every agent's cursor moving live, and the team, board and
 * talk on the right. A status pill at the bottom counts rounds and tasks.
 *
 * Agents never drive cursors themselves: each swarm tool call (open, edit,
 * write, focus) and every file change on disk becomes an event here, and this
 * component animates it. It owns no sessions; terminals stay in the app.
 */

export type SwarmContext = {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  agents: Agent[];
  running: Map<string, number>;
};

export type SwarmHandlers = {
  onSelectWorkspace: (workspaceId: string) => void;
  onLaunch: (workspaceId: string, goal: string, masterPane: number, check: string) => Promise<boolean>;
  onStop: (workspaceId: string) => void;
  onTerminals: (open: boolean) => void;
  onOpenAgent: (workspaceId: string, paneIndex: number) => void;
  onNewWorkspace: () => void;
  onPalette: () => void;
  onSettings: () => void;
};

type FileState = { text: string; version: number; lines: string[]; loading: boolean; missing: boolean };

type TileRefs = {
  root: HTMLElement;
  path: HTMLElement;
  meta: HTMLElement;
  chips: HTMLElement;
  scroller: HTMLElement;
  code: HTMLElement;
  cursors: HTMLElement;
  boxes: HTMLElement;
  renderedVersion: number;
  renderedText: string;
  pinned: boolean;
};

type SideTab = "board" | "talk" | "feed";

const LINE_H = 19;
const CODE_PAD = 10;
const MAX_TILES = 8;
const MAX_RENDER_LINES = 4000;
const TILE_IDLE_MS = 150_000;
const LS_TAB = "zani.swarm.tab";
const LS_SHOW = "zani.swarm.showtime";

const STATUS_WORD: Record<SwarmSnapshot["run"]["status"], string> = {
  planning: "planning",
  building: "building",
  checking: "checking",
  fixing: "fixing",
  done: "done",
  stopped: "stopped",
};

const ACTION_WORD: Record<string, string> = {
  read: "reading",
  edit: "editing",
  write: "writing",
  create: "creating",
  focus: "working",
  delete: "deleted",
  done: "done",
};

const KEYWORDS = new Set(
  (
    "const let var function return if else for while do switch case break continue new class extends import from export default " +
    "async await try catch finally throw typeof instanceof in of this super null undefined true false void yield static get set " +
    "def lambda pass with as elif None True False self nonlocal global assert del raise is not and or interface type enum " +
    "public private protected readonly implements fn pub mut impl struct use mod match loop where package func go defer chan"
  ).split(" "),
);

function esc(text: string): string {
  return text.replace(/[&<>]/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : "&gt;"));
}

/** A small, safe highlighter: comments, strings, numbers and keywords. */
function highlight(line: string): string {
  if (line.length > 600) return esc(line);
  const re = /(\/\/.*$|#(?![\w-]*[:{]).*$|\/\*.*?\*\/|<!--.*?-->)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(\d[\d_.]*\w*)\b|\b([A-Za-z_][\w]*)\b/g;
  let out = "";
  let last = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    out += esc(line.slice(last, m.index));
    if (m[1]) out += `<span class="tk-c">${esc(m[1])}</span>`;
    else if (m[2]) out += `<span class="tk-s">${esc(m[2])}</span>`;
    else if (m[3]) out += `<span class="tk-n">${esc(m[3])}</span>`;
    else if (m[4]) {
      const word = m[4];
      if (KEYWORDS.has(word)) out += `<span class="tk-k">${word}</span>`;
      else if (/^[A-Z]/.test(word)) out += `<span class="tk-t">${word}</span>`;
      else if (line.charAt(re.lastIndex) === "(") out += `<span class="tk-f">${word}</span>`;
      else out += word;
    }
    last = re.lastIndex;
  }
  return out + esc(line.slice(last));
}

function ago(at: number | null | undefined): string {
  if (!at) return "";
  const s = Math.max(0, Math.round(Date.now() / 1000 - at));
  if (s < 5) return "now";
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

function clock(at: number): string {
  const d = new Date(at * 1000);
  return d.toTimeString().slice(0, 8);
}

function readLs(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeLs(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* best effort */
  }
}

const CURSOR_SVG =
  '<svg viewBox="0 0 16 20" aria-hidden="true"><path d="M1.5 1.5 L1.5 16.2 L5.4 12.6 L8.1 18.6 L10.6 17.5 L8 11.6 L13.6 11.4 Z"/></svg>';

const MARK_SVG =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="16" cy="16" r="3.2" fill="currentColor"/><circle cx="16" cy="16" r="11" opacity=".35"/><path d="M16 5v4M16 23v4M5 16h4M23 16h4M8.2 8.2l2.8 2.8M21 21l2.8 2.8M8.2 23.8 11 21M21 11l2.8-2.8"/></g></svg>';

export class Swarm {
  readonly bar: HTMLElement;
  readonly view: HTMLElement;

  private readonly handlers: SwarmHandlers;
  private ctx: SwarmContext = { workspaces: [], activeWorkspaceId: null, agents: [], running: new Map() };
  private snapshot: SwarmSnapshot | null = null;
  private socket: WebSocket | null = null;
  private socketFor: string | null = null;
  private reconnectTimer: number | null = null;
  private visible = false;
  private terminalsOpen = false;
  private showtime = readLs(LS_SHOW) === "1";
  private tab: SideTab = (readLs(LS_TAB) as SideTab) || "board";

  private files: string[] = [];
  private treeFetchedAt = 0;
  private treeFor = "";
  private readonly collapsed = new Set<string>();
  private readonly fileCache = new Map<string, FileState>();
  private readonly tiles = new Map<string, TileRefs>();
  private readonly pinned: string[] = [];
  /** path -> last time something happened there (tile ordering). */
  private readonly heat = new Map<string, number>();
  private readonly flashes: { at: number; text: string; color: string }[] = [];
  private renderFrame: number | null = null;
  private lastStatus = "";

  // bar
  private readonly tabsEl: HTMLElement;
  private readonly headline: HTMLElement;
  private readonly termBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly showBtn: HTMLButtonElement;
  // view
  private readonly launchEl: HTMLElement;
  private readonly liveEl: HTMLElement;
  private readonly treeEl: HTMLElement;
  private readonly treeHead: HTMLElement;
  private readonly tilesEl: HTMLElement;
  private readonly flashEl: HTMLElement;
  private readonly sideTeam: HTMLElement;
  private readonly sideTabs: HTMLElement;
  private readonly sideBody: HTMLElement;
  private readonly talkForm: HTMLFormElement;
  private readonly talkTo: HTMLSelectElement;
  private readonly talkInput: HTMLInputElement;
  private readonly pill: HTMLElement;
  private readonly goalEl: HTMLElement;

  constructor(handlers: SwarmHandlers) {
    this.handlers = handlers;

    // ------------------------------------------------------------- bar
    this.tabsEl = el("div", { class: "sw-tabs" });
    this.headline = el("div", { class: "sw-headline" });
    this.termBtn = el("button", {
      class: "sw-btn",
      attrs: { type: "button", title: "Show the agents' real terminals (Ctrl+Shift+B)" },
      html: `${icons.terminal}<span>Terminals</span>`,
    });
    this.showBtn = el("button", {
      class: "sw-btn",
      attrs: { type: "button", title: "Showtime: the cinematic view" },
      html: `${icons.bolt}<span>Showtime</span>`,
    });
    this.stopBtn = el("button", {
      class: "sw-btn sw-btn-danger",
      attrs: { type: "button", title: "End this swarm run" },
      html: `${icons.stop}<span>End run</span>`,
    });
    const palette = el("button", { class: "sw-icon", attrs: { type: "button", title: "Command palette (Ctrl+Shift+K)" }, html: icons.search });
    const settings = el("button", { class: "sw-icon", attrs: { type: "button", title: "Settings (Ctrl+,)" }, html: icons.settings });
    const newWs = el("button", { class: "sw-icon", attrs: { type: "button", title: "New workspace" }, html: icons.plus });
    this.bar = el("header", {
      class: "sw-bar",
      children: [
        el("div", {
          class: "sw-brand",
          children: [el("span", { class: "sw-mark", html: MARK_SVG }), el("span", { class: "sw-word", text: "SWARM" })],
        }),
        this.tabsEl,
        newWs,
        this.headline,
        el("div", { class: "sw-actions", children: [this.showBtn, this.termBtn, this.stopBtn, palette, settings] }),
      ],
    });
    this.termBtn.addEventListener("click", () => this.setTerminals(!this.terminalsOpen));
    this.showBtn.addEventListener("click", () => {
      this.showtime = !this.showtime;
      writeLs(LS_SHOW, this.showtime ? "1" : "0");
      this.scheduleRender();
    });
    this.stopBtn.addEventListener("click", () => {
      const id = this.ctx.activeWorkspaceId;
      if (id) this.handlers.onStop(id);
    });
    palette.addEventListener("click", () => this.handlers.onPalette());
    settings.addEventListener("click", () => this.handlers.onSettings());
    newWs.addEventListener("click", () => this.handlers.onNewWorkspace());

    // ------------------------------------------------------------- launch
    this.launchEl = el("section", { class: "sw-launch" });

    // ------------------------------------------------------------- live
    this.treeHead = el("div", { class: "sw-tree-head" });
    this.treeEl = el("div", { class: "sw-tree" });
    this.tilesEl = el("div", { class: "sw-tiles" });
    this.flashEl = el("div", { class: "sw-flash", attrs: { "aria-live": "polite" } });
    this.goalEl = el("div", { class: "sw-goal" });
    this.sideTeam = el("div", { class: "sw-team" });
    this.sideTabs = el("div", { class: "sw-side-tabs", attrs: { role: "tablist" } });
    this.sideBody = el("div", { class: "sw-side-body" });
    this.talkTo = el("select", { class: "sw-talk-to", attrs: { "aria-label": "Send to" } });
    this.talkInput = el("input", {
      class: "sw-talk-input",
      attrs: { type: "text", placeholder: "Tell the swarm something…", autocomplete: "off", spellcheck: "false" },
    });
    this.talkForm = el("form", {
      class: "sw-talk",
      children: [this.talkTo, this.talkInput, el("button", { class: "sw-send", attrs: { type: "submit", title: "Send" }, html: icons.play })],
    });
    this.talkForm.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.sendTalk();
    });
    for (const id of ["board", "talk", "feed"] as SideTab[]) {
      const button = el("button", {
        class: "sw-side-tab",
        text: id === "board" ? "Board" : id === "talk" ? "Talk" : "Feed",
        attrs: { type: "button", role: "tab", "data-tab": id },
      });
      button.addEventListener("click", () => {
        this.tab = id;
        writeLs(LS_TAB, id);
        this.scheduleRender();
      });
      this.sideTabs.append(button);
    }
    this.pill = el("div", { class: "sw-pill" });

    this.liveEl = el("section", {
      class: "sw-live",
      children: [
        el("aside", { class: "sw-left", children: [this.treeHead, this.treeEl] }),
        el("div", {
          class: "sw-center",
          children: [this.goalEl, el("div", { class: "sw-stage3d", children: [this.tilesEl] }), this.flashEl, this.pill],
        }),
        el("aside", {
          class: "sw-right",
          children: [this.sideTeam, this.sideTabs, this.sideBody, this.talkForm],
        }),
      ],
    });

    this.view = el("div", { class: "sw-view", children: [this.launchEl, this.liveEl] });

    window.setInterval(() => {
      if (!this.visible || document.hidden) return;
      // Age cursors, tiles and the "x ago" labels.
      this.scheduleRender();
      const ws = this.ctx.activeWorkspaceId;
      if (ws && this.snapshot && Date.now() - this.treeFetchedAt > 8000) void this.fetchTree(ws);
    }, 2000);
  }

  // ================================================================ public

  setVisible(on: boolean): void {
    this.visible = on;
    document.body.classList.toggle("sw-on", on);
    if (!on) {
      this.closeSocket();
      return;
    }
    this.connect();
    this.scheduleRender();
  }

  setContext(ctx: SwarmContext): void {
    this.ctx = ctx;
    if (this.visible) this.connect();
    this.scheduleRender();
  }

  get terminals(): boolean {
    return this.terminalsOpen;
  }

  setTerminals(open: boolean): void {
    this.terminalsOpen = open;
    document.body.classList.toggle("sw-terminals", open);
    this.handlers.onTerminals(open);
    this.scheduleRender();
  }

  hasRun(): boolean {
    return Boolean(this.snapshot);
  }

  // ============================================================ socket

  private connect(): void {
    const id = this.ctx.activeWorkspaceId;
    if (this.socketFor === id && this.socket) return;
    this.closeSocket();
    this.snapshot = null;
    this.resetLive();
    this.socketFor = id;
    if (!id) return;
    const ws = new WebSocket(swarmApi.socketUrl(id));
    this.socket = ws;
    ws.onmessage = (event) => {
      if (this.socket !== ws) return;
      let message: { type: string; snapshot?: SwarmSnapshot | null; fx?: SwarmFx };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type === "snapshot") this.applySnapshot(message.snapshot ?? null);
      else if (message.type === "fx" && message.fx) this.applyFx(message.fx);
    };
    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;
      if (this.visible && this.reconnectTimer === null) {
        this.reconnectTimer = window.setTimeout(() => {
          this.reconnectTimer = null;
          this.socketFor = null;
          if (this.visible) this.connect();
        }, 1500);
      }
    };
  }

  private closeSocket(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.socket;
    this.socket = null;
    this.socketFor = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
  }

  private resetLive(): void {
    this.files = [];
    this.treeFor = "";
    this.treeFetchedAt = 0;
    this.fileCache.clear();
    this.heat.clear();
    this.pinned.length = 0;
    for (const tile of this.tiles.values()) tile.root.remove();
    this.tiles.clear();
    this.lastStatus = "";
  }

  private applySnapshot(snapshot: SwarmSnapshot | null): void {
    const previous = this.snapshot;
    if (previous && snapshot && previous.run.id !== snapshot.run.id) this.resetLive();
    this.snapshot = snapshot;
    if (snapshot) {
      const ws = snapshot.run.workspace_id;
      if (this.treeFor !== ws) void this.fetchTree(ws);
      for (const member of snapshot.members) {
        if (member.focus) this.warm(member.focus.path, member.focus.at * 1000);
      }
      // Files the snapshot says changed: refetch open ones.
      for (const [path, info] of Object.entries(snapshot.files)) {
        const cached = this.fileCache.get(path);
        if (cached && !cached.loading && info.version > cached.version && this.tiles.has(path)) void this.loadFile(path, true);
      }
      for (const member of snapshot.members) {
        const before = previous?.members.find((m) => m.callsign === member.callsign);
        if (member.activity === "needs-you" && before?.activity !== "needs-you") {
          this.flash(`${member.callsign} is waiting for you · click its card to answer in its terminal`, "#fb7185");
        }
      }
      if (this.lastStatus && this.lastStatus !== snapshot.run.status) {
        if (snapshot.run.status === "done") this.flash("Mission complete", "#a3e635");
      }
      this.lastStatus = snapshot.run.status;
    }
    this.scheduleRender();
  }

  private applyFx(fx: SwarmFx): void {
    const snap = this.snapshot;
    const color = this.colorOf(fx.by);
    switch (fx.kind) {
      case "edit":
        if (fx.path) {
          this.warm(fx.path, Date.now());
          if (!this.files.includes(fx.path)) {
            this.files.push(fx.path);
            this.files.sort();
          }
          void this.loadFile(fx.path, true).then(() => this.animateEdit(fx));
        }
        break;
      case "focus":
        if (fx.path) {
          this.warm(fx.path, Date.now());
          void this.loadFile(fx.path, false);
        }
        break;
      case "assign":
        this.flash(`${fx.by} → ${fx.to} · #${fx.task} ${fx.title ?? ""}`, this.colorOf(fx.to));
        this.pulseMember(fx.to);
        break;
      case "done":
        {
          const status = (fx as { status?: string }).status ?? "done";
          const word = status === "done" ? "finished" : status === "blocked" ? "is blocked on" : "could not finish";
          this.flash(`${fx.by} ${word} #${fx.task}`, status === "done" ? color : "#fb7185");
        }
        this.pulseMember(fx.by);
        break;
      case "message":
        this.flash(`${fx.by} → ${fx.to}: ${(fx.text ?? "").slice(0, 90)}`, color);
        break;
      case "note":
        if ((fx as { note_kind?: string }).note_kind === "decision") {
          this.flash(`${fx.by} · decision: ${(fx.text ?? "").slice(0, 90)}`, color);
        }
        break;
      case "run":
        if (fx.state === "start") this.flash(`${fx.by} $ ${(fx.command ?? "").slice(0, 80)}`, color);
        else this.flash(`${fx.ok ? "✓" : "✗"} ${fx.by} $ ${(fx.command ?? "").slice(0, 60)}`, fx.ok ? "#a3e635" : "#fb7185");
        break;
      case "check":
        if (fx.state === "start") this.flash(`Round ${fx.round} closing · checking${fx.command ? ` \`${fx.command}\`` : ""}`, "#facc15");
        else if (fx.ok === false) this.flash(`Round ${fx.round} check failed · fixing`, "#fb7185");
        else this.flash(`Round ${fx.round} ${fx.ok ? "passed" : "closed"}`, "#a3e635");
        this.tilesEl.classList.remove("is-check-pass", "is-check-fail");
        if (fx.state === "end" && fx.ok !== null && fx.ok !== undefined) {
          void this.tilesEl.offsetWidth;
          this.tilesEl.classList.add(fx.ok ? "is-check-pass" : "is-check-fail");
        }
        break;
      case "finish":
        this.flash("Mission complete", "#a3e635");
        break;
    }
    void snap;
    this.scheduleRender();
  }

  private warm(path: string, at: number): void {
    const before = this.heat.get(path) ?? 0;
    if (at > before) this.heat.set(path, at);
  }

  private colorOf(callsign: string | undefined): string {
    if (callsign === "HUMAN") return "#f5f5f4";
    return this.snapshot?.members.find((m) => m.callsign === callsign)?.color ?? "#ff6a1a";
  }

  private flash(text: string, color: string): void {
    this.flashes.push({ at: Date.now(), text, color });
    if (this.flashes.length > 4) this.flashes.shift();
    this.renderFlashes();
  }

  private pulseMember(callsign: string | undefined): void {
    if (!callsign) return;
    const card = this.sideTeam.querySelector<HTMLElement>(`[data-key="${CSS.escape(callsign)}"]`);
    if (!card) return;
    card.classList.remove("is-pulse");
    void card.offsetWidth;
    card.classList.add("is-pulse");
  }

  // ============================================================ data

  private async fetchTree(workspaceId: string): Promise<void> {
    this.treeFetchedAt = Date.now();
    this.treeFor = workspaceId;
    try {
      const { files } = await swarmApi.tree(workspaceId);
      if (this.ctx.activeWorkspaceId !== workspaceId) return;
      this.files = files;
      if (this.collapsed.size === 0) {
        // Start with deep folders folded, except where work happens.
        for (const file of files) {
          const parts = file.split("/");
          for (let depth = 2; depth < parts.length; depth += 1) this.collapsed.add(parts.slice(0, depth).join("/"));
        }
      }
      this.scheduleRender();
    } catch {
      /* the run may have ended */
    }
  }

  private async loadFile(path: string, force: boolean): Promise<void> {
    const ws = this.ctx.activeWorkspaceId;
    if (!ws) return;
    const cached = this.fileCache.get(path);
    if (cached && (cached.loading || !force)) return;
    const state: FileState = cached ?? { text: "", version: -1, lines: [], loading: true, missing: false };
    state.loading = true;
    this.fileCache.set(path, state);
    try {
      const file = await swarmApi.file(ws, path);
      state.text = file.too_large ? "// file too large to preview" : file.text;
      state.lines = state.text.split("\n");
      state.version = file.version;
      state.missing = !file.exists;
    } catch {
      state.missing = true;
    } finally {
      state.loading = false;
      this.scheduleRender();
    }
  }

  private async sendTalk(): Promise<void> {
    const ws = this.ctx.activeWorkspaceId;
    const text = this.talkInput.value.trim();
    if (!ws || !text) return;
    this.talkInput.value = "";
    try {
      await swarmApi.say(ws, this.talkTo.value || "master", text);
    } catch (err) {
      this.flash(`Not sent: ${err instanceof Error ? err.message : String(err)}`, "#fb7185");
    }
  }

  // ============================================================ render

  private scheduleRender(): void {
    if (this.renderFrame !== null) return;
    this.renderFrame = requestAnimationFrame(() => {
      this.renderFrame = null;
      this.render();
    });
  }

  private render(): void {
    if (!this.visible) return;
    const snap = this.snapshot;
    const workspace = this.ctx.workspaces.find((w) => w.id === this.ctx.activeWorkspaceId);
    this.renderTabs();
    this.renderHeadline(workspace);
    this.stopBtn.hidden = !snap;
    this.showBtn.hidden = !snap;
    this.showBtn.classList.toggle("is-on", this.showtime);
    this.termBtn.classList.toggle("is-on", this.terminalsOpen);
    this.view.classList.toggle("is-showtime", this.showtime && Boolean(snap));
    this.view.dataset.status = snap?.run.status ?? "idle";
    if (!snap) {
      this.liveEl.hidden = true;
      this.launchEl.hidden = false;
      this.renderLaunch(workspace);
      return;
    }
    this.launchEl.hidden = true;
    this.liveEl.hidden = false;
    if (this.view.scrollTop) this.view.scrollTop = 0;
    this.goalEl.replaceChildren(
      el("span", { class: "sw-goal-label", text: "Mission" }),
      el("span", { class: "sw-goal-text", text: snap.run.goal }),
      el("span", { class: "sw-goal-path", text: shortenPath(snap.run.cwd) }),
    );
    this.renderTree(snap);
    this.renderTiles(snap);
    this.renderTeam(snap);
    this.renderSide(snap);
    this.renderPill(snap);
    this.renderFlashes();
  }

  private renderTabs(): void {
    reconcile(
      this.tabsEl,
      this.ctx.workspaces,
      (w) => w.id,
      (w) => {
        const button = el("button", { class: "sw-tab", attrs: { type: "button" } });
        button.addEventListener("click", () => this.handlers.onSelectWorkspace(w.id));
        return button;
      },
      (node, w) => {
        const running = this.ctx.running.get(w.id) ?? 0;
        node.classList.toggle("is-active", w.id === this.ctx.activeWorkspaceId);
        node.innerHTML = `<span class="sw-tab-name">${esc(w.name)}</span>${running ? `<span class="sw-tab-count">${running}</span>` : ""}`;
        node.title = `${w.name} · ${w.slots} agents${running ? ` · ${running} running` : ""}`;
      },
    );
  }

  private renderHeadline(workspace: Workspace | undefined): void {
    const count = this.snapshot?.members.length ?? workspace?.slots ?? 0;
    const status = this.snapshot ? STATUS_WORD[this.snapshot.run.status] : "ready";
    this.headline.innerHTML = `<strong>${count} AI agents.</strong><span>One codebase. ${status === "done" ? "Shipped." : "Live."}</span>`;
  }

  // -------------------------------------------------------------- launch

  private renderLaunch(workspace: Workspace | undefined): void {
    const key = workspace ? `${workspace.id}:${workspace.panes.join(",")}` : "none";
    if (this.launchEl.dataset.key === key) return;
    this.launchEl.dataset.key = key;
    if (!workspace) {
      this.launchEl.replaceChildren(
        el("div", {
          class: "sw-launch-card",
          children: [
            el("h1", { class: "sw-launch-title", html: "<em>Many agents.</em> One codebase. Live." }),
            el("p", { class: "sw-launch-sub", text: "Create a workspace with the agents you want in the swarm (2, 4, 6 or 8). One of them becomes the master." }),
            (() => {
              const b = el("button", { class: "sw-launch-go", attrs: { type: "button" }, text: "New workspace" });
              b.addEventListener("click", () => this.handlers.onNewWorkspace());
              return b;
            })(),
          ],
        }),
      );
      return;
    }
    const agents = workspace.panes.map((id) => this.ctx.agents.find((a) => a.id === id));
    let master = agents.findIndex((a) => a && /claude/i.test(`${a.name} ${a.command}`));
    if (master < 0) master = 0;
    const roster = el("div", { class: "sw-roster", attrs: { role: "radiogroup", "aria-label": "Master" } });
    const drawRoster = () => {
      roster.replaceChildren(
        ...agents.map((agent, index) => {
          const name = agent?.name ?? "missing agent";
          const linkable = agent ? /^(claude|codex)\b/.test((agent.command.split(/\s+/)[0] ?? "").split("/").pop() ?? "") : false;
          const card = el("button", {
            class: `sw-roster-card${index === master ? " is-master" : ""}`,
            attrs: { type: "button", role: "radio", "aria-checked": index === master ? "true" : "false" },
            children: [
              el("span", { class: "sw-roster-role", text: index === master ? "MASTER" : `CHILD` }),
              el("span", { class: "sw-roster-name", text: name }),
              el("span", {
                class: `sw-roster-link${linkable ? " is-ok" : ""}`,
                text: linkable ? "MCP link" : "no MCP · terminal only",
              }),
            ],
          });
          card.addEventListener("click", () => {
            master = index;
            drawRoster();
          });
          return card;
        }),
      );
    };
    drawRoster();
    const goal = el("textarea", {
      class: "sw-launch-goal",
      attrs: { rows: 3, placeholder: "What should the swarm build? e.g. A landing page for creator packs: hero, product cards, newsletter, footer.", spellcheck: "true" },
    });
    const check = el("input", {
      class: "sw-launch-check",
      attrs: { type: "text", placeholder: "Check command when a round closes (optional) — e.g. npm run build", autocomplete: "off", spellcheck: "false" },
    });
    const error = el("p", { class: "sw-launch-error", attrs: { hidden: true } });
    const go = el("button", { class: "sw-launch-go", attrs: { type: "submit" }, html: `${icons.bolt}<span>Launch swarm</span>` });
    const form = el("form", {
      class: "sw-launch-card",
      children: [
        el("div", { class: "sw-launch-eyebrow", text: `${workspace.name} · ${shortenPath(workspace.cwd || "project folder")}` }),
        el("h1", { class: "sw-launch-title", html: `<em>${agents.length} AI agents.</em> One codebase. Live.` }),
        el("p", {
          class: "sw-launch-sub",
          text: "Pick the master. It plans and hands out tasks with a reason; the others build at the same time, talk through the swarm and share one discussion file. Running agents restart so they join.",
        }),
        roster,
        goal,
        check,
        error,
        go,
      ],
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const text = goal.value.trim();
      if (!text) {
        error.hidden = false;
        error.textContent = "Give the swarm a mission.";
        goal.focus();
        return;
      }
      go.disabled = true;
      error.hidden = true;
      const ok = await this.handlers.onLaunch(workspace.id, text, master, check.value.trim());
      go.disabled = false;
      if (!ok) {
        error.hidden = false;
        error.textContent = "Could not start the swarm. See the message above.";
      }
    });
    this.launchEl.replaceChildren(form);
    requestAnimationFrame(() => goal.focus({ preventScroll: true }));
  }

  // -------------------------------------------------------------- tree

  private renderTree(snap: SwarmSnapshot): void {
    const touched = snap.files;
    this.treeHead.innerHTML = `<span>${esc(snap.run.workspace_name)}</span><span class="sw-tree-count">${this.files.length} files · ${Object.keys(touched).length} touched</span>`;
    const focusBy = new Map<string, SwarmMember[]>();
    for (const m of snap.members) {
      if (!m.focus) continue;
      const list = focusBy.get(m.focus.path) ?? [];
      list.push(m);
      focusBy.set(m.focus.path, list);
    }
    const owners = new Map<string, string>();
    for (const task of snap.tasks) {
      if (task.status === "done" || task.status === "failed") continue;
      for (const f of task.files) owners.set(f.replace(/^\.\//, ""), task.owner);
    }
    const hot = new Set<string>([...focusBy.keys(), ...Object.keys(touched)]);
    const rows: { key: string; depth: number; name: string; path: string; dir: boolean }[] = [];
    const seenDirs = new Set<string>();
    for (const file of this.files) {
      const parts = file.split("/");
      let hidden = false;
      for (let i = 0; i < parts.length - 1; i += 1) {
        const dir = parts.slice(0, i + 1).join("/");
        if (!seenDirs.has(dir)) {
          seenDirs.add(dir);
          if (!hidden) rows.push({ key: `d:${dir}`, depth: i, name: parts[i], path: dir, dir: true });
        }
        if (this.collapsed.has(dir) && ![...hot].some((h) => h.startsWith(`${dir}/`))) hidden = true;
      }
      if (!hidden) rows.push({ key: `f:${file}`, depth: parts.length - 1, name: parts[parts.length - 1], path: file, dir: false });
    }
    reconcile(
      this.treeEl,
      rows,
      (r) => r.key,
      (r) => {
        const row = el("button", { class: `sw-node${r.dir ? " is-dir" : ""}`, attrs: { type: "button" } });
        row.addEventListener("click", () => {
          if (r.dir) {
            if (this.collapsed.has(r.path)) this.collapsed.delete(r.path);
            else this.collapsed.add(r.path);
          } else {
            this.pin(r.path);
          }
          this.scheduleRender();
        });
        return row;
      },
      (node, r) => {
        node.style.setProperty("--depth", String(r.depth));
        const here = focusBy.get(r.path) ?? [];
        const owner = owners.get(r.path) ?? "";
        const info = touched[r.path];
        node.classList.toggle("is-hot", here.length > 0);
        node.classList.toggle("is-touched", Boolean(info));
        node.classList.toggle("is-open", this.tiles.has(r.path));
        const glyph = r.dir ? (this.collapsed.has(r.path) ? "▸" : "▾") : "";
        const dots = here.map((m) => `<i class="sw-dot" style="--c:${m.color}" title="${esc(m.callsign)}"></i>`).join("");
        const own = owner ? `<span class="sw-own" style="--c:${this.colorOf(owner)}">${esc(owner)}</span>` : "";
        const ver = info ? `<span class="sw-ver">v${info.version}</span>` : "";
        const html = `<span class="sw-node-glyph">${glyph}</span><span class="sw-node-name">${esc(r.name)}</span>${dots}${own}${ver}`;
        if (node.innerHTML !== html) node.innerHTML = html;
      },
    );
  }

  private pin(path: string): void {
    const at = this.pinned.indexOf(path);
    if (at >= 0) this.pinned.splice(at, 1);
    else this.pinned.unshift(path);
    if (this.pinned.length > 3) this.pinned.pop();
    this.warm(path, Date.now());
    void this.loadFile(path, true);
  }

  // -------------------------------------------------------------- tiles

  private tilePaths(snap: SwarmSnapshot): string[] {
    const now = Date.now();
    const score = new Map<string, number>();
    for (const m of snap.members) {
      if (!m.focus) continue;
      const at = m.focus.at * 1000;
      if (now - at > TILE_IDLE_MS && m.focus.action !== "edit") continue;
      score.set(m.focus.path, Math.max(score.get(m.focus.path) ?? 0, at));
    }
    for (const [path, at] of this.heat) {
      if (now - at < TILE_IDLE_MS) score.set(path, Math.max(score.get(path) ?? 0, at));
    }
    for (const path of this.pinned) score.set(path, Number.MAX_SAFE_INTEGER - this.pinned.indexOf(path));
    const ordered = [...score.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p).slice(0, MAX_TILES);
    // Keep existing tiles in place so they do not jump around.
    const kept = [...this.tiles.keys()].filter((p) => ordered.includes(p));
    const fresh = ordered.filter((p) => !kept.includes(p));
    return [...kept, ...fresh];
  }

  private renderTiles(snap: SwarmSnapshot): void {
    const paths = this.tilePaths(snap);
    const n = paths.length;
    this.liveEl.classList.toggle("is-crowded", n > 4);
    this.tilesEl.dataset.count = String(n === 0 ? 0 : n <= 2 ? n : n <= 4 ? (n === 3 ? 3 : 4) : n <= 6 ? 6 : 8);
    if (n === 0) {
      for (const tile of this.tiles.values()) tile.root.remove();
      this.tiles.clear();
      const waiting = snap.run.status === "planning";
      this.tilesEl.replaceChildren(
        el("div", {
          class: "sw-empty",
          children: [
            el("span", { class: "sw-empty-mark", html: MARK_SVG }),
            el("strong", { text: waiting ? "The master is planning round 1" : "Waiting for the next move" }),
            el("span", {
              text: waiting
                ? "Tiles open here as agents read and write files. Click a file on the left to open it yourself."
                : "Every file an agent touches opens a tile, with its cursor on the exact line.",
            }),
          ],
        }),
      );
      return;
    }
    this.tilesEl.querySelector(".sw-empty")?.remove();
    for (const [path, tile] of this.tiles) {
      if (!paths.includes(path)) {
        tile.root.classList.add("is-leaving");
        const root = tile.root;
        window.setTimeout(() => root.remove(), 220);
        this.tiles.delete(path);
      }
    }
    let previous: HTMLElement | null = null;
    for (const path of paths) {
      let tile = this.tiles.get(path);
      if (!tile) {
        tile = this.createTile(path);
        this.tiles.set(path, tile);
        void this.loadFile(path, false);
      }
      const next: Element | null = previous ? previous.nextElementSibling : this.tilesEl.firstElementChild;
      if (tile.root !== next) this.tilesEl.insertBefore(tile.root, next);
      previous = tile.root;
      this.updateTile(tile, path, snap);
    }
  }

  private createTile(path: string): TileRefs {
    const pathEl = el("span", { class: "sw-tile-path" });
    const meta = el("span", { class: "sw-tile-meta" });
    const chips = el("span", { class: "sw-tile-chips" });
    const close = el("button", { class: "sw-tile-close", attrs: { type: "button", title: "Unpin" }, html: icons.close });
    const code = el("div", { class: "sw-code" });
    const cursors = el("div", { class: "sw-cursors" });
    const boxes = el("div", { class: "sw-boxes" });
    const scroller = el("div", { class: "sw-scroll", children: [code, boxes, cursors] });
    const root = el("article", {
      class: "sw-tile is-entering",
      children: [el("header", { class: "sw-tile-head", children: [pathEl, chips, meta, close] }), scroller],
    });
    close.addEventListener("click", () => {
      const at = this.pinned.indexOf(path);
      if (at >= 0) this.pinned.splice(at, 1);
      this.heat.set(path, 0);
      this.scheduleRender();
    });
    window.setTimeout(() => root.classList.remove("is-entering"), 30);
    return { root, path: pathEl, meta, chips, scroller, code, cursors, boxes, renderedVersion: -2, renderedText: "", pinned: false };
  }

  private updateTile(tile: TileRefs, path: string, snap: SwarmSnapshot): void {
    const parts = path.split("/");
    const name = parts.pop() ?? path;
    const dir = parts.join("/");
    const pathHtml = `${dir ? `<span class="sw-tile-dir">${esc(dir)}/</span>` : ""}<span class="sw-tile-name">${esc(name)}</span>`;
    if (tile.path.innerHTML !== pathHtml) tile.path.innerHTML = pathHtml;
    tile.root.classList.toggle("is-pinned", this.pinned.includes(path));
    const info = snap.files[path];
    const owner = snap.tasks.find((t) => t.status !== "done" && t.files.some((f) => f.replace(/^\.\//, "") === path))?.owner;
    tile.meta.textContent = `${info ? `v${info.version} · ${info.edits} edit${info.edits === 1 ? "" : "s"}` : "read"}${owner ? ` · ${owner}` : ""}`;

    const file = this.fileCache.get(path);
    if (file && !file.loading && (file.version !== tile.renderedVersion || file.text !== tile.renderedText)) {
      this.renderCode(tile, file);
    }

    const here = snap.members.filter((m) => m.focus?.path === path);
    tile.root.style.setProperty("--tile-c", here[0]?.color ?? "transparent");
    tile.root.classList.toggle("is-live", here.some((m) => m.activity === "working" || Date.now() / 1000 - (m.focus?.at ?? 0) < 6));
    const chipsHtml = here
      .map((m) => `<span class="sw-chip" style="--c:${m.color}">${esc(m.callsign)}</span>`)
      .join("");
    if (tile.chips.innerHTML !== chipsHtml) tile.chips.innerHTML = chipsHtml;

    reconcile(
      tile.cursors,
      here,
      (m) => m.callsign,
      (m) => {
        const cursor = el("div", {
          class: `sw-cursor${m.role === "master" ? " is-master" : ""}`,
          html: `${CURSOR_SVG}<span class="sw-cursor-label"></span>`,
        });
        cursor.style.setProperty("--c", m.color);
        return cursor;
      },
      (node, m) => {
        const focus = m.focus!;
        const fresh = Date.now() / 1000 - focus.at;
        const top = CODE_PAD + (Math.max(1, focus.line) - 1) * LINE_H;
        // Spread cursors on the same line a little so labels do not stack exactly.
        const width = tile.scroller.clientWidth || 300;
        const x = Math.min(Math.max(40, width - 150), 52 + ((m.pane_index * 41) % 120));
        node.style.transform = `translate(${x}px, ${top}px)`;
        node.classList.toggle("is-stale", fresh > 45);
        node.classList.toggle("is-busy", m.activity === "working");
        const label = node.querySelector<HTMLElement>(".sw-cursor-label")!;
        const action = ACTION_WORD[focus.action] ?? focus.action;
        const text = `${m.role === "master" ? "♛ " : ""}${m.callsign} · ${action}${focus.line ? ` L${focus.line}` : ""}`;
        if (label.textContent !== text) label.textContent = text;
      },
    );

    // Keep the newest cursor in view.
    const newest = here.slice().sort((a, b) => (b.focus?.at ?? 0) - (a.focus?.at ?? 0))[0];
    if (newest?.focus) {
      const key = `${newest.callsign}:${newest.focus.at}`;
      if (tile.scroller.dataset.follow !== key) {
        tile.scroller.dataset.follow = key;
        const top = CODE_PAD + (newest.focus.line - 1) * LINE_H;
        const view = tile.scroller.clientHeight || 300;
        if (top < tile.scroller.scrollTop + 20 || top > tile.scroller.scrollTop + view - 60) {
          tile.scroller.scrollTo({ top: Math.max(0, top - view / 3), behavior: "smooth" });
        }
      }
    }
  }

  private renderCode(tile: TileRefs, file: FileState): void {
    tile.renderedVersion = file.version;
    tile.renderedText = file.text;
    if (file.missing) {
      tile.code.innerHTML = `<div class="sw-line"><span class="sw-ln">1</span><span class="sw-src tk-c">// not created yet</span></div>`;
      return;
    }
    const lines = file.lines.slice(0, MAX_RENDER_LINES);
    const html = lines
      .map((line, i) => `<div class="sw-line" data-ln="${i + 1}"><span class="sw-ln">${i + 1}</span><span class="sw-src">${highlight(line) || " "}</span></div>`)
      .join("");
    tile.code.innerHTML = html + (file.lines.length > MAX_RENDER_LINES ? `<div class="sw-line sw-more">… ${file.lines.length - MAX_RENDER_LINES} more lines</div>` : "");
  }

  /** Typing reveal and a wireframe box on the lines an agent just changed. */
  private animateEdit(fx: SwarmFx): void {
    if (!fx.path) return;
    const tile = this.tiles.get(fx.path);
    if (!tile) {
      this.scheduleRender();
      window.setTimeout(() => this.animateEdit(fx), 120);
      return;
    }
    const file = this.fileCache.get(fx.path);
    if (file && file.version !== tile.renderedVersion) this.renderCode(tile, file);
    const color = this.colorOf(fx.by);
    const start = Math.max(1, fx.line ?? 1);
    const end = Math.max(start, Math.min(fx.end_line ?? start, start + 80));
    for (let ln = start; ln <= end; ln += 1) {
      const row = tile.code.querySelector<HTMLElement>(`[data-ln="${ln}"]`);
      if (!row) continue;
      row.style.setProperty("--c", color);
      row.style.setProperty("--i", String(ln - start));
      row.classList.remove("is-typed");
      void row.offsetWidth;
      row.classList.add("is-typed");
    }
    const box = el("div", { class: "sw-box" });
    box.style.setProperty("--c", color);
    box.style.top = `${CODE_PAD + (start - 1) * LINE_H - 2}px`;
    box.style.height = `${(end - start + 1) * LINE_H + 4}px`;
    box.innerHTML = `<span class="sw-box-tag">${esc(fx.by ?? "?")} · L${start}${end > start ? `–${end}` : ""}</span>`;
    tile.boxes.append(box);
    window.setTimeout(() => box.remove(), 2600);
    tile.root.classList.remove("is-hit");
    void tile.root.offsetWidth;
    tile.root.classList.add("is-hit");
  }

  // -------------------------------------------------------------- side

  private renderTeam(snap: SwarmSnapshot): void {
    reconcile(
      this.sideTeam,
      snap.members,
      (m) => m.callsign,
      (m) => {
        const card = el("button", { class: "sw-member", attrs: { type: "button", title: "Open this agent's terminal" } });
        card.addEventListener("click", () => this.handlers.onOpenAgent(snap.run.workspace_id, m.pane_index));
        return card;
      },
      (node, m) => {
        const task =
          snap.tasks.find((t) => t.owner === m.callsign && t.status === "doing") ??
          snap.tasks.find((t) => t.owner === m.callsign && (t.status === "todo" || t.status === "blocked"));
        const state =
          m.status === "exited" || m.status === "offline"
            ? m.status
            : m.activity === "needs-you"
              ? "needs you"
              : m.activity === "working"
                ? "working"
                : m.status === "starting"
                  ? "starting"
                  : "idle";
        node.style.setProperty("--c", m.color);
        node.dataset.state = state.replace(" ", "-");
        const line = m.role === "master" ? (snap.run.status === "planning" ? "planning round 1" : `running round ${snap.run.round}`) : task ? `#${task.id} ${task.title}` : "no task yet";
        const html =
          `<span class="sw-av">${esc(m.callsign.slice(0, 1))}${m.role === "master" ? '<i class="sw-crown">♛</i>' : ""}</span>` +
          `<span class="sw-member-main"><span class="sw-member-top"><b>${esc(m.callsign)}</b><span class="sw-member-agent">${esc(m.agent_name)}</span>${m.linked || !m.session_id ? "" : '<span class="sw-unlinked" title="No MCP link: it follows discussion.md and gets messages typed into its terminal">no MCP</span>'}</span>` +
          `<span class="sw-member-line">${esc(line)}</span></span>` +
          `<span class="sw-member-state">${esc(state)}<small>${m.edits} edits</small></span>`;
        if (node.innerHTML !== html) node.innerHTML = html;
      },
    );
  }

  private renderSide(snap: SwarmSnapshot): void {
    for (const button of Array.from(this.sideTabs.children) as HTMLElement[]) {
      const active = button.dataset.tab === this.tab;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      if (button.dataset.tab === "talk") {
        const count = snap.messages.length + snap.notes.length;
        button.textContent = count ? `Talk ${count}` : "Talk";
      }
      if (button.dataset.tab === "board") button.textContent = snap.tasks.length ? `Board ${snap.run.tasks_done}/${snap.run.tasks_total}` : "Board";
    }
    this.talkForm.hidden = this.tab !== "talk";
    const options = ["master", "all", ...snap.members.filter((m) => m.role !== "master").map((m) => m.callsign)];
    const optionKey = options.join(",");
    if (this.talkTo.dataset.key !== optionKey) {
      const current = this.talkTo.value;
      this.talkTo.dataset.key = optionKey;
      this.talkTo.replaceChildren(...options.map((o) => el("option", { text: o === "master" ? "→ master" : o === "all" ? "→ everyone" : `→ ${o}`, attrs: { value: o } })));
      if (options.includes(current)) this.talkTo.value = current;
    }
    if (this.tab === "board") this.renderBoard(snap);
    else if (this.tab === "talk") this.renderTalk(snap);
    else this.renderFeed(snap);
  }

  private renderBoard(snap: SwarmSnapshot): void {
    const groups: { label: string; items: SwarmTask[] }[] = [
      { label: "In progress", items: snap.tasks.filter((t) => t.status === "doing") },
      { label: "Up next", items: snap.tasks.filter((t) => t.status === "todo" || t.status === "blocked") },
      { label: "Done", items: snap.tasks.filter((t) => t.status === "done" || t.status === "failed").reverse() },
    ];
    const check = snap.checks[snap.checks.length - 1];
    const key = JSON.stringify([snap.tasks.map((t) => [t.id, t.status, t.owner, t.summary]), check?.at, snap.decisions.length, snap.run.round]);
    if (this.sideBody.dataset.view === `board:${key}`) return;
    this.sideBody.dataset.view = `board:${key}`;
    const nodes: HTMLElement[] = [];
    if (check) {
      nodes.push(
        el("div", {
          class: `sw-check ${check.ok ? "is-ok" : "is-bad"}`,
          children: [
            el("div", { class: "sw-check-head", text: `Round ${check.round} check · ${check.ok ? "passed" : `failed (exit ${check.code})`}` }),
            el("code", { text: check.command }),
            check.ok ? null : el("pre", { text: check.output.slice(-1200) }),
          ],
        }),
      );
    }
    if (!snap.tasks.length) {
      nodes.push(el("p", { class: "sw-muted", text: "No tasks yet. The master assigns round 1 here: every task with an owner, a reason and a finish line." }));
    }
    for (const group of groups) {
      if (!group.items.length) continue;
      nodes.push(el("div", { class: "sw-group", text: `${group.label} · ${group.items.length}` }));
      for (const task of group.items) {
        const waits = task.depends_on.filter((d) => snap.tasks.find((t) => t.id === d && t.status !== "done"));
        nodes.push(
          el("div", {
            class: `sw-task is-${task.status}`,
            attrs: { style: `--c:${this.colorOf(task.owner)}` },
            children: [
              el("div", {
                class: "sw-task-top",
                children: [
                  el("span", { class: "sw-task-id", text: `#${task.id}` }),
                  el("span", { class: "sw-task-title", text: task.title }),
                  el("span", { class: "sw-chip", text: task.owner, attrs: { style: `--c:${this.colorOf(task.owner)}` } }),
                ],
              }),
              el("div", { class: "sw-task-why", text: task.summary ? `✓ ${task.summary}` : `why: ${task.why}` }),
              task.files.length || waits.length
                ? el("div", {
                    class: "sw-task-files",
                    text: [task.files.join("  "), waits.length ? `after ${waits.map((w) => `#${w}`).join(", ")}` : ""].filter(Boolean).join(" · "),
                  })
                : null,
            ],
          }),
        );
      }
    }
    if (snap.decisions.length) {
      nodes.push(el("div", { class: "sw-group", text: `Decisions · ${snap.decisions.length}` }));
      for (const d of snap.decisions.slice().reverse()) {
        nodes.push(el("div", { class: `sw-decision${d.approved ? "" : " is-proposed"}`, text: `D${d.id} ${d.text} — ${d.by}${d.approved ? "" : " (proposed)"}` }));
      }
    }
    this.sideBody.replaceChildren(...nodes);
  }

  private renderTalk(snap: SwarmSnapshot): void {
    type Item = { at: number; by: string; html: string; kind: string };
    const items: Item[] = [
      ...snap.messages.map((m) => ({ at: m.at, by: m.from, kind: "msg", html: `<span class="sw-to">→ ${esc(m.to)}</span> ${esc(m.text)}` })),
      ...snap.notes.map((n) => ({ at: n.at, by: n.by, kind: n.kind, html: `${n.kind !== "note" ? `<span class="sw-kind">${n.kind}</span> ` : ""}${esc(n.text)}` })),
    ].sort((a, b) => a.at - b.at).slice(-150);
    const key = `talk:${items.length}:${items[items.length - 1]?.at ?? 0}`;
    if (this.sideBody.dataset.view === key) return;
    const stick = this.sideBody.scrollTop + this.sideBody.clientHeight >= this.sideBody.scrollHeight - 30;
    this.sideBody.dataset.view = key;
    if (!items.length) {
      this.sideBody.replaceChildren(el("p", { class: "sw-muted", text: "Messages between agents, notes and decisions show up here. Everything is also in discussion.md." }));
      return;
    }
    this.sideBody.replaceChildren(
      ...items.map((item) =>
        el("div", {
          class: `sw-msg is-${item.kind}`,
          attrs: { style: `--c:${this.colorOf(item.by)}` },
          html: `<div class="sw-msg-head"><b>${esc(item.by)}</b><time>${clock(item.at)}</time></div><div class="sw-msg-body">${item.html}</div>`,
        }),
      ),
    );
    if (stick) this.sideBody.scrollTop = this.sideBody.scrollHeight;
  }

  private renderFeed(snap: SwarmSnapshot): void {
    const items = snap.activity.slice(-150).reverse();
    const key = `feed:${items.length}:${items[0]?.at ?? 0}`;
    if (this.sideBody.dataset.view === key) return;
    this.sideBody.dataset.view = key;
    this.sideBody.replaceChildren(
      ...items.map((a) =>
        el("div", {
          class: "sw-feed",
          attrs: { style: `--c:${a.by === "ZANI" ? "#a8a29e" : this.colorOf(a.by)}` },
          html: `<time>${clock(a.at)}</time><b>${esc(a.by)}</b><span class="sw-feed-tool">${esc(a.tool)}</span><span class="sw-feed-text">${esc(a.summary)}</span>`,
        }),
      ),
    );
  }

  private renderPill(snap: SwarmSnapshot): void {
    const run = snap.run;
    const pct = run.tasks_total ? Math.round((run.tasks_done / run.tasks_total) * 100) : run.status === "done" ? 100 : 0;
    const avatars = snap.members
      .slice(0, 6)
      .map((m) => `<span class="sw-pill-av" style="--c:${m.color}">${esc(m.callsign.slice(0, 1))}</span>`)
      .join("");
    const more = snap.members.length > 6 ? `<span class="sw-pill-av is-more">+${snap.members.length - 6}</span>` : "";
    const working = snap.members.filter((m) => m.activity === "working").length;
    const html =
      `<span class="sw-pill-avs">${avatars}${more}</span>` +
      `<span class="sw-pill-n"><b>${snap.members.length}</b> agents${working ? ` · ${working} working` : ""}</span>` +
      `<span class="sw-pill-sep"></span>` +
      `<span class="sw-pill-r">${run.round ? `Round ${run.round}` : "Round –"} · <b>${run.tasks_done}</b> / ${run.tasks_total} tasks · ${run.total_edits} edits</span>` +
      `<span class="sw-pill-bar"><i style="width:${pct}%"></i></span>` +
      `<span class="sw-pill-status is-${run.status}"><i></i>${STATUS_WORD[run.status]}</span>`;
    if (this.pill.innerHTML !== html) this.pill.innerHTML = html;
  }

  private renderFlashes(): void {
    const now = Date.now();
    while (this.flashes.length && now - this.flashes[0].at > 6000) this.flashes.shift();
    reconcile(
      this.flashEl,
      this.flashes,
      (f) => String(f.at) + f.text,
      (f) => {
        const node = el("div", { class: "sw-flash-item", text: f.text });
        node.style.setProperty("--c", f.color);
        return node;
      },
      () => {},
    );
  }
}
