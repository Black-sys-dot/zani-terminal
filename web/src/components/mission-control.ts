import type { Agent, Workspace } from "../api";
import { el } from "../dom";
import { shortenPath } from "../format";
import { createEmblem } from "../emblem";
import { icons } from "../icons";

/**
 * Mission Control UI theme: a control room for agents.
 *
 * - Top command bar: workspace tabs, live counters, notifications bell.
 * - Board: a "Needs you" lane (agents waiting for approval or finished while
 *   unwatched), then every agent as an instrument card with a status light,
 *   its latest line, an activity sparkline and uptime.
 * - Dock: while a terminal is open, a left column of every running agent to
 *   hop between them.
 *
 * Agents and workspaces are drawn as generated emblems rather than uploaded
 * images, so the theme has one consistent look and no animated-GIF cost.
 * This component only renders a model built by the app; it never starts or
 * owns sessions.
 */

export type MCStatus =
  | "working"
  | "waiting"
  | "idle"
  | "connecting"
  | "starting"
  | "off"
  | "exited"
  | "lost"
  | "missing";

export type MCPane = {
  index: number;
  agent: Agent | undefined;
  agentName: string;
  status: MCStatus;
  line: string;
  lastActivity: number;
  /** Epoch ms the session started, 0 when not running. */
  startedAt: number;
  /** Output volume per 5 s over the last 2 minutes, oldest first. */
  activity: number[];
  /** Printed something since it was last on screen. */
  unseen: boolean;
  error?: string;
};

export type MCWorkspace = {
  workspace: Workspace;
  panes: MCPane[];
  folderName: string;
};

export type MCModel = {
  workspaces: MCWorkspace[];
  activeWorkspaceId: string | null;
  boardOpen: boolean;
  /** `${workspaceId}:${index}` of the pane shown full-size, if any. */
  focusedKey: string | null;
};

export type MCHandlers = {
  onShowBoard: () => void;
  onOpenWorkspace: (workspaceId: string) => void;
  onOpenPane: (workspaceId: string, index: number) => void;
  onStartPane: (workspaceId: string, index: number) => void;
  onStartWorkspace: (workspaceId: string) => void;
  onStopWorkspace: (workspaceId: string) => void;
  onStopPane: (workspaceId: string, index: number) => void;
  onRestartPane: (workspaceId: string, index: number) => void;
  onNewWorkspace: () => void;
  onPalette: () => void;
  onSettings: () => void;
};

type Filter = "all" | "running" | "working";
type Attention = "waiting" | "finished";

const LS_FILTER = "zani.mc.filter";
const LS_NOTIFY = "zani.mc.notify";
/** An unseen agent counts as finished once it has been quiet this long. */
const FINISHED_QUIET_MS = 6000;

const STATUS_LABEL: Record<MCStatus, string> = {
  working: "Working",
  waiting: "Needs you",
  idle: "Idle",
  connecting: "Linking",
  starting: "Starting",
  off: "Offline",
  exited: "Exited",
  lost: "Signal lost",
  missing: "No agent",
};

const RUNNING: ReadonlySet<MCStatus> = new Set([
  "working",
  "waiting",
  "idle",
  "connecting",
  "starting",
  "lost",
]);

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* best effort */
  }
}

export function relativeTime(at: number, now = Date.now()): string {
  if (!at) return "";
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function uptime(startedAt: number, now: number): string {
  if (!startedAt) return "";
  const minutes = Math.floor(Math.max(0, now - startedAt) / 60000);
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** Short call sign such as CLD-03: first letter plus consonants, and pane. */
export function callsign(name: string, index: number): string {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, "");
  let code = letters.charAt(0);
  for (const char of letters.slice(1)) {
    if (code.length >= 3) break;
    if (!"AEIOU".includes(char)) code += char;
  }
  code = (code + letters.slice(1)).slice(0, 3).padEnd(3, "X");
  return `${code}-${String(index + 1).padStart(2, "0")}`;
}

const SPARK_W = 96;
const SPARK_H = 22;

function sparkline(values: number[]): string {
  const max = Math.max(...values, 1);
  const step = SPARK_W / values.length;
  const bar = Math.max(1, step - 1.2);
  const rects = values
    .map((value, i) => {
      const height = value > 0 ? Math.max(2, (Math.log1p(value) / Math.log1p(max)) * SPARK_H) : 1;
      return `<rect x="${(i * step).toFixed(2)}" y="${(SPARK_H - height).toFixed(2)}" width="${bar.toFixed(2)}" height="${height.toFixed(2)}" rx="0.6"${value > 0 ? "" : ' class="is-empty"'}/>`;
    })
    .join("");
  return `<svg viewBox="0 0 ${SPARK_W} ${SPARK_H}" preserveAspectRatio="none" aria-hidden="true">${rects}</svg>`;
}

function attentionOf(pane: MCPane, now: number): Attention | null {
  if (pane.status === "waiting") return "waiting";
  if (pane.unseen && pane.status === "idle" && now - pane.lastActivity >= FINISHED_QUIET_MS) {
    return "finished";
  }
  return null;
}

type CardRefs = {
  root: HTMLElement;
  sigilHost: HTMLElement;
  code: HTMLElement;
  name: HTMLElement;
  status: HTMLElement;
  line: HTMLElement;
  spark: HTMLElement;
  meta: HTMLElement;
  fresh: HTMLElement;
  start: HTMLButtonElement;
  tools: HTMLElement;
  seedKey: string;
};

type GroupRefs = {
  root: HTMLElement;
  sigilHost: HTMLElement;
  name: HTMLElement;
  meta: HTMLElement;
  startAll: HTMLButtonElement;
  stopAll: HTMLButtonElement;
  cards: HTMLElement;
  seedKey: string;
};

type TabRefs = {
  root: HTMLButtonElement;
  sigilHost: HTMLElement;
  name: HTMLElement;
  badge: HTMLElement;
  seedKey: string;
};

type Entry = { ws: MCWorkspace; pane: MCPane; key: string };

export class MissionControl {
  readonly bar: HTMLElement;
  readonly board: HTMLElement;
  readonly dock: HTMLElement;
  private readonly handlers: MCHandlers;
  private filter: Filter;
  private query = "";
  private notify: boolean;
  private model: MCModel = { workspaces: [], activeWorkspaceId: null, boardOpen: true, focusedKey: null };
  /** Last attention per pane, to notify only on transitions. Null until first render. */
  private attention: Map<string, Attention> | null = null;

  private readonly boardBtn: HTMLButtonElement;
  private readonly boardCount: HTMLElement;
  private readonly tabsHost: HTMLElement;
  private readonly counters: HTMLElement;
  private readonly bellBtn: HTMLButtonElement;
  private readonly summary: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly filterButtons = new Map<Filter, HTMLButtonElement>();
  private readonly laneHost: HTMLElement;
  private readonly laneItems: HTMLElement;
  private readonly groupsHost: HTMLElement;
  private readonly emptyHost: HTMLElement;
  private readonly dockList: HTMLElement;
  private readonly dockCount: HTMLElement;

  private readonly tabs = new Map<string, TabRefs>();
  private readonly groups = new Map<string, GroupRefs>();
  private readonly cards = new Map<string, CardRefs>();

  constructor(handlers: MCHandlers) {
    this.handlers = handlers;
    const savedFilter = readStorage(LS_FILTER);
    this.filter = savedFilter === "running" || savedFilter === "working" ? savedFilter : "all";
    this.notify = readStorage(LS_NOTIFY) !== "off";

    // ---------------------------------------------------------- top bar
    this.boardCount = el("span", { class: "mc-board-count" });
    this.boardBtn = el("button", {
      class: "mc-nav-btn mc-board-btn",
      attrs: { type: "button", title: "Board: every agent (Ctrl+Shift+B)" },
      children: [el("span", { class: "mc-nav-icon", html: icons.grid }), el("span", { text: "Board" }), this.boardCount],
    });
    this.boardBtn.addEventListener("click", () => this.handlers.onShowBoard());

    this.tabsHost = el("div", { class: "mc-tabs", attrs: { role: "tablist", "aria-label": "Workspaces" } });
    // Many workspaces overflow the bar: let a normal mouse wheel scroll it sideways.
    this.tabsHost.addEventListener(
      "wheel",
      (event) => {
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        if (this.tabsHost.scrollWidth <= this.tabsHost.clientWidth) return;
        event.preventDefault();
        this.tabsHost.scrollLeft += event.deltaY;
      },
      { passive: false },
    );
    this.counters = el("div", { class: "mc-counters", attrs: { "aria-live": "polite" } });

    this.bellBtn = el("button", {
      class: "icon-btn mc-action mc-bell",
      attrs: { type: "button" },
    });
    this.bellBtn.addEventListener("click", () => void this.toggleNotify());
    this.syncBell();

    const action = (label: string, icon: string, run: () => void) => {
      const btn = el("button", {
        class: "icon-btn mc-action",
        html: icon,
        attrs: { type: "button", title: label, "aria-label": label },
      });
      btn.addEventListener("click", run);
      return btn;
    };

    this.bar = el("header", {
      class: "mc-bar",
      attrs: { id: "mc-bar" },
      children: [
        el("div", {
          class: "mc-brand",
          children: [
            el("span", { class: "mc-brand-mark", html: BRAND_SVG }),
            el("div", {
              class: "mc-brand-copy",
              children: [el("strong", { text: "Mission Control" }), el("span", { text: "Zani ops" })],
            }),
          ],
        }),
        this.boardBtn,
        this.tabsHost,
        this.counters,
        el("div", {
          class: "mc-actions",
          children: [
            this.bellBtn,
            action("New workspace", icons.plus, () => this.handlers.onNewWorkspace()),
            action("Command palette (Ctrl+Shift+K)", icons.search, () => this.handlers.onPalette()),
            action("Settings (Ctrl+,)", icons.settings, () => this.handlers.onSettings()),
          ],
        }),
      ],
    });

    // ------------------------------------------------------------ board
    this.summary = el("p", { class: "mc-summary" });
    const filterRow = el("div", { class: "mc-filter", attrs: { role: "radiogroup", "aria-label": "Show" } });
    for (const [id, label] of [
      ["all", "All"],
      ["running", "Running"],
      ["working", "Working"],
    ] as Array<[Filter, string]>) {
      const btn = el("button", {
        class: "mc-filter-btn",
        text: label,
        attrs: { type: "button", role: "radio" },
      });
      btn.addEventListener("click", () => {
        this.filter = id;
        writeStorage(LS_FILTER, id);
        this.render(this.model);
      });
      this.filterButtons.set(id, btn);
      filterRow.append(btn);
    }

    this.search = el("input", {
      class: "mc-search",
      attrs: {
        type: "search",
        placeholder: "Find agent or workspace  ( / )",
        "aria-label": "Find agent or workspace",
        spellcheck: "false",
        autocomplete: "off",
      },
    });
    this.search.addEventListener("input", () => {
      this.query = this.search.value.trim().toLowerCase();
      this.render(this.model);
    });
    this.search.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && this.search.value) {
        event.preventDefault();
        event.stopPropagation();
        this.clearSearch();
      }
    });

    this.laneItems = el("div", { class: "mc-lane-items" });
    this.laneHost = el("section", {
      class: "mc-lane",
      attrs: { "aria-label": "Agents that need you", hidden: true },
      children: [
        el("header", {
          class: "mc-lane-head",
          children: [el("span", { class: "mc-lane-led" }), el("strong", { text: "Needs you" })],
        }),
        this.laneItems,
      ],
    });

    this.groupsHost = el("div", { class: "mc-groups" });
    this.emptyHost = el("div", { class: "mc-empty", attrs: { hidden: true } });

    this.board = el("section", {
      class: "mc-board",
      attrs: { id: "mc-board", "aria-label": "Mission Control board" },
      children: [
        el("header", {
          class: "mc-board-head",
          children: [
            el("div", {
              class: "mc-board-title",
              children: [el("span", { class: "mc-eyebrow", text: "Control room" }), el("h2", { text: "All agents" }), this.summary],
            }),
            el("div", { class: "mc-board-tools", children: [this.search, filterRow] }),
          ],
        }),
        this.laneHost,
        this.groupsHost,
        this.emptyHost,
      ],
    });

    // ------------------------------------------------------------- dock
    this.dockCount = el("span", { class: "mc-dock-count" });
    this.dockList = el("div", { class: "mc-dock-list" });
    const dockBoard = el("button", {
      class: "mc-dock-board",
      attrs: { type: "button", title: "Back to the board (Ctrl+Shift+B)" },
      children: [el("span", { html: icons.grid }), el("span", { text: "Board" })],
    });
    dockBoard.addEventListener("click", () => this.handlers.onShowBoard());
    this.dock = el("aside", {
      class: "mc-dock",
      attrs: { "aria-label": "Running agents" },
      children: [
        el("header", {
          class: "mc-dock-head",
          children: [el("span", { class: "mc-eyebrow", text: "Live agents" }), this.dockCount],
        }),
        this.dockList,
        dockBoard,
      ],
    });
  }

  /** Focus the board's search box (the "/" shortcut). */
  focusSearch(): void {
    this.search.focus();
    this.search.select();
  }

  render(model: MCModel): void {
    this.model = model;
    const now = Date.now();
    const entries: Entry[] = model.workspaces.flatMap((ws) =>
      ws.panes.map((pane) => ({ ws, pane, key: `${ws.workspace.id}:${pane.index}` })),
    );
    const count = (status: MCStatus) => entries.filter((e) => e.pane.status === status).length;
    const running = entries.filter((e) => RUNNING.has(e.pane.status)).length;
    const working = count("working");
    const waiting = count("waiting");
    const idle = count("idle");

    this.notifyTransitions(entries, now);

    this.boardBtn.classList.toggle("is-active", model.boardOpen);
    this.boardBtn.setAttribute("aria-pressed", String(model.boardOpen));
    this.boardCount.textContent = running ? String(running) : "";
    this.renderCounters([
      ["is-working", working, "Working"],
      ["is-waiting", waiting, "Needs you"],
      ["is-idle", idle, "Idle"],
      ["is-running", running, "Live"],
    ]);
    this.renderTabs(model, now);

    this.summary.textContent = model.workspaces.length
      ? `${running} live · ${working} working · ${waiting} need${waiting === 1 ? "s" : ""} you · ${model.workspaces.length} workspace${model.workspaces.length === 1 ? "" : "s"}`
      : "No workspaces yet";
    for (const [id, btn] of this.filterButtons) {
      btn.classList.toggle("is-selected", id === this.filter);
      btn.setAttribute("aria-checked", String(id === this.filter));
    }

    if (model.boardOpen) {
      this.renderLane(entries, now);
      this.renderGroups(model, now);
    } else {
      this.renderDock(entries, model.focusedKey);
    }
  }

  // ------------------------------------------------------------ top bar

  private renderCounters(items: Array<[string, number, string]>): void {
    this.counters.replaceChildren(
      ...items.map(([cls, value, label]) =>
        el("span", {
          class: `mc-counter ${cls} ${value ? "" : "is-zero"}`,
          attrs: { title: `${value} ${label.toLowerCase()}` },
          children: [el("i"), el("strong", { text: String(value) }), el("span", { text: label })],
        }),
      ),
    );
  }

  private renderTabs(model: MCModel, now: number): void {
    const seen = new Set<string>();
    const nodes: HTMLElement[] = [];
    for (const entry of model.workspaces) {
      const ws = entry.workspace;
      seen.add(ws.id);
      let refs = this.tabs.get(ws.id);
      if (!refs) {
        const sigilHost = el("span", { class: "mc-tab-sigil" });
        const name = el("span", { class: "mc-tab-name" });
        const badge = el("span", { class: "mc-tab-badge" });
        const root = el("button", {
          class: "mc-tab",
          attrs: { type: "button", role: "tab" },
          children: [sigilHost, name, badge],
        });
        root.addEventListener("click", () => this.handlers.onOpenWorkspace(ws.id));
        refs = { root, sigilHost, name, badge, seedKey: "" };
        this.tabs.set(ws.id, refs);
      }
      if (refs.seedKey !== `${ws.name}:${ws.emblem ?? ""}`) {
        refs.seedKey = `${ws.name}:${ws.emblem ?? ""}`;
        refs.sigilHost.replaceChildren(createEmblem(ws.name, "workspace", "", ws.emblem));
      }
      const runningCount = entry.panes.filter((pane) => RUNNING.has(pane.status)).length;
      const active = !model.boardOpen && ws.id === model.activeWorkspaceId;
      refs.name.textContent = ws.name;
      refs.badge.textContent = runningCount ? String(runningCount) : "";
      refs.root.title = `${ws.name} — ${runningCount}/${ws.slots} live`;
      refs.root.classList.toggle("is-active", active);
      refs.root.classList.toggle("is-running", runningCount > 0);
      refs.root.classList.toggle("is-busy", entry.panes.some((pane) => pane.status === "working"));
      refs.root.classList.toggle(
        "has-attention",
        entry.panes.some((pane) => attentionOf(pane, now) !== null),
      );
      refs.root.setAttribute("aria-selected", String(active));
      nodes.push(refs.root);
    }
    for (const id of [...this.tabs.keys()]) if (!seen.has(id)) this.tabs.delete(id);
    this.tabsHost.replaceChildren(...nodes);
  }

  private syncBell(): void {
    this.bellBtn.innerHTML = this.notify ? BELL_SVG : BELL_OFF_SVG;
    const label = this.notify
      ? "Desktop notifications on: when an agent needs you or finishes while Zani is in the background"
      : "Desktop notifications off";
    this.bellBtn.title = label;
    this.bellBtn.setAttribute("aria-label", label);
    this.bellBtn.setAttribute("aria-pressed", String(this.notify));
    this.bellBtn.classList.toggle("is-off", !this.notify);
  }

  private async toggleNotify(): Promise<void> {
    this.notify = !this.notify;
    writeStorage(LS_NOTIFY, this.notify ? "on" : "off");
    if (this.notify && "Notification" in window && Notification.permission === "default") {
      try {
        await Notification.requestPermission();
      } catch {
        /* ignore */
      }
    }
    this.syncBell();
  }

  /** Desktop notification when an agent starts needing you while Zani is in the background. */
  private notifyTransitions(entries: Entry[], now: number): void {
    const next = new Map<string, Attention>();
    for (const { pane, key } of entries) {
      const state = attentionOf(pane, now);
      if (state) next.set(key, state);
    }
    const previous = this.attention;
    this.attention = next;
    if (!previous || !this.notify) return; // first render is a baseline
    if (!("Notification" in window) || Notification.permission === "denied") return;
    if (document.hasFocus() && !document.hidden) return;
    for (const { ws, pane, key } of entries) {
      const state = next.get(key);
      if (!state || previous.get(key) === state) continue;
      const title =
        state === "waiting" ? `${pane.agentName} needs you` : `${pane.agentName} finished`;
      try {
        const note = new Notification(title, {
          body: `${ws.workspace.name}${pane.line ? ` — ${pane.line}` : ""}`,
          tag: `zani-${key}`,
        });
        note.onclick = () => {
          window.focus();
          this.handlers.onOpenPane(ws.workspace.id, pane.index);
          note.close();
        };
      } catch {
        /* notifications unavailable */
      }
    }
  }

  // -------------------------------------------------------------- board

  private clearSearch(): void {
    this.search.value = "";
    this.query = "";
    this.render(this.model);
  }

  private matches(entry: Entry): boolean {
    if (!this.query) return true;
    const haystack = `${entry.pane.agentName} ${entry.ws.workspace.name} ${entry.ws.folderName}`.toLowerCase();
    return haystack.includes(this.query);
  }

  private visible(entry: Entry): boolean {
    if (!this.matches(entry)) return false;
    const status = entry.pane.status;
    if (this.filter === "running") return RUNNING.has(status);
    if (this.filter === "working") return status === "working" || status === "waiting";
    return true;
  }

  private renderLane(entries: Entry[], now: number): void {
    const items = entries
      .map((entry) => ({ entry, state: attentionOf(entry.pane, now) }))
      .filter((item): item is { entry: Entry; state: Attention } => item.state !== null && this.matches(item.entry))
      .sort((a, b) => {
        if (a.state !== b.state) return a.state === "waiting" ? -1 : 1;
        return b.entry.pane.lastActivity - a.entry.pane.lastActivity;
      });
    this.laneHost.hidden = items.length === 0;
    this.laneItems.replaceChildren(
      ...items.map(({ entry, state }) => {
        const { ws, pane } = entry;
        const item = el("button", {
          class: `mc-lane-item is-${state}`,
          attrs: { type: "button", title: "Open this terminal" },
          children: [
            createEmblem(pane.agentName, "agent", "mc-emblem--sm"),
            el("div", {
              class: "mc-lane-copy",
              children: [
                el("div", {
                  class: "mc-lane-title",
                  children: [
                    el("strong", { text: pane.agentName }),
                    el("span", { class: "mc-lane-ws", text: ws.workspace.name }),
                  ],
                }),
                el("span", { class: "mc-lane-line", text: pane.line || "No output yet." }),
              ],
            }),
            el("span", {
              class: "mc-lane-reason",
              text: state === "waiting" ? "Approval" : `Done ${relativeTime(pane.lastActivity, now)}`,
            }),
          ],
        });
        item.addEventListener("click", () => this.handlers.onOpenPane(ws.workspace.id, pane.index));
        return item;
      }),
    );
  }

  private renderGroups(model: MCModel, now: number): void {
    const seenGroups = new Set<string>();
    const seenCards = new Set<string>();
    const groupNodes: HTMLElement[] = [];

    for (const ws of model.workspaces) {
      const workspace = ws.workspace;
      const entries = ws.panes
        .map((pane) => ({ ws, pane, key: `${workspace.id}:${pane.index}` }))
        .filter((entry) => this.visible(entry));
      if (!entries.length) continue;
      seenGroups.add(workspace.id);
      const group = this.groupFor(workspace);
      const runningCount = ws.panes.filter((pane) => RUNNING.has(pane.status)).length;
      const parts = [`${runningCount}/${workspace.slots} live`];
      if (ws.folderName) parts.push(ws.folderName);
      if (workspace.cwd) parts.push(shortenPath(workspace.cwd, 40));
      group.meta.textContent = parts.join(" · ");
      group.meta.title = workspace.cwd || "";
      group.name.textContent = workspace.name;
      group.startAll.hidden = runningCount >= ws.panes.filter((pane) => pane.status !== "missing").length;
      group.stopAll.hidden = runningCount === 0;
      group.root.classList.toggle("is-busy", ws.panes.some((pane) => pane.status === "working"));
      // Nothing running: compact rows so a long board stays scannable.
      group.root.classList.toggle("is-dormant", runningCount === 0);

      const cardNodes: HTMLElement[] = [];
      for (const entry of entries) {
        seenCards.add(entry.key);
        const card = this.cardFor(workspace.id, entry.pane.index, entry.key);
        this.fillCard(card, entry.pane, now);
        cardNodes.push(card.root);
      }
      group.cards.replaceChildren(...cardNodes);
      groupNodes.push(group.root);
    }

    for (const id of [...this.groups.keys()]) if (!seenGroups.has(id)) this.groups.delete(id);
    for (const key of [...this.cards.keys()]) if (!seenCards.has(key)) this.cards.delete(key);
    this.groupsHost.replaceChildren(...groupNodes);
    this.renderEmpty(model, groupNodes.length === 0);
  }

  private renderEmpty(model: MCModel, empty: boolean): void {
    this.emptyHost.hidden = !empty;
    if (!empty) return;
    if (!model.workspaces.length) {
      const create = el("button", {
        class: "btn btn-primary",
        attrs: { type: "button" },
        children: [el("span", { html: icons.grid }), el("span", { text: "New workspace" })],
      });
      create.addEventListener("click", () => this.handlers.onNewWorkspace());
      this.emptyHost.replaceChildren(
        el("h3", { text: "No workspaces yet" }),
        el("p", { text: "Create a workspace to put agents on the board." }),
        create,
      );
      return;
    }
    const reset = el("button", { class: "btn btn-ghost", text: "Show all agents", attrs: { type: "button" } });
    reset.addEventListener("click", () => {
      this.filter = "all";
      writeStorage(LS_FILTER, "all");
      this.clearSearch();
    });
    const title = this.query
      ? `Nothing matches "${this.search.value.trim()}"`
      : this.filter === "working"
        ? "Nobody is working right now"
        : "No agents are live";
    const hint = this.query
      ? "Try another name, or clear the search."
      : "Start a pane from the full board, or open a workspace from the tabs above.";
    this.emptyHost.replaceChildren(el("h3", { text: title }), el("p", { text: hint }), reset);
  }

  private groupFor(ws: Workspace): GroupRefs {
    let refs = this.groups.get(ws.id);
    if (!refs) {
      const sigilHost = el("span", { class: "mc-group-sigil" });
      const name = el("strong", { class: "mc-group-name" });
      const meta = el("span", { class: "mc-group-meta" });
      const open = el("button", {
        class: "btn btn-ghost btn-sm",
        text: "Open",
        attrs: { type: "button", title: "Open this workspace's pane grid" },
      });
      open.addEventListener("click", () => this.handlers.onOpenWorkspace(ws.id));
      const startAll = el("button", {
        class: "btn btn-ghost btn-sm",
        attrs: { type: "button" },
        children: [el("span", { html: icons.play }), el("span", { text: "Start all" })],
      });
      startAll.addEventListener("click", () => this.handlers.onStartWorkspace(ws.id));
      const stopAll = el("button", {
        class: "btn btn-ghost btn-sm",
        attrs: { type: "button" },
        children: [el("span", { html: icons.stop }), el("span", { text: "Stop all" })],
      });
      stopAll.addEventListener("click", () => this.handlers.onStopWorkspace(ws.id));
      const cards = el("div", { class: "mc-cards" });
      const root = el("section", {
        class: "mc-group",
        children: [
          el("header", {
            class: "mc-group-head",
            children: [
              sigilHost,
              el("div", { class: "mc-group-copy", children: [name, meta] }),
              el("div", { class: "mc-group-actions", children: [startAll, stopAll, open] }),
            ],
          }),
          cards,
        ],
      });
      refs = { root, sigilHost, name, meta, startAll, stopAll, cards, seedKey: "" };
      this.groups.set(ws.id, refs);
    }
    if (refs.seedKey !== `${ws.name}:${ws.emblem ?? ""}`) {
      refs.seedKey = `${ws.name}:${ws.emblem ?? ""}`;
      refs.sigilHost.replaceChildren(createEmblem(ws.name, "workspace", "", ws.emblem));
    }
    return refs;
  }

  private cardFor(workspaceId: string, index: number, key: string): CardRefs {
    const existing = this.cards.get(key);
    if (existing) return existing;
    const sigilHost = el("span", { class: "mc-card-sigil" });
    const code = el("span", { class: "mc-card-code" });
    const name = el("strong", { class: "mc-card-name" });
    const status = el("span", { class: "mc-status" });
    const line = el("p", { class: "mc-card-line" });
    const spark = el("span", { class: "mc-spark" });
    const meta = el("span", { class: "mc-card-meta" });
    const fresh = el("span", { class: "mc-card-fresh", text: "New output" });
    const start = el("button", {
      class: "btn btn-primary btn-sm mc-card-start",
      attrs: { type: "button" },
      children: [el("span", { html: icons.play }), el("span", { text: "Start" })],
    });
    start.addEventListener("click", (event) => {
      event.stopPropagation();
      this.handlers.onStartPane(workspaceId, index);
    });
    const tool = (label: string, icon: string, run: () => void) => {
      const btn = el("button", {
        class: "icon-btn mc-card-tool",
        html: icon,
        attrs: { type: "button", title: label, "aria-label": label },
      });
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        run();
      });
      return btn;
    };
    const tools = el("div", {
      class: "mc-card-tools",
      children: [
        tool("Restart agent", icons.refresh, () => this.handlers.onRestartPane(workspaceId, index)),
        tool("Stop agent", icons.stop, () => this.handlers.onStopPane(workspaceId, index)),
      ],
    });
    const root = el("div", {
      class: "mc-card",
      attrs: { role: "button", tabindex: "0" },
      children: [
        el("div", { class: "mc-card-strip", children: [code, tools, status] }),
        el("div", { class: "mc-card-head", children: [sigilHost, name] }),
        line,
        el("div", { class: "mc-card-foot", children: [spark, meta, fresh, start] }),
      ],
    });
    const open = () => this.handlers.onOpenPane(workspaceId, index);
    root.addEventListener("click", open);
    root.addEventListener("keydown", (event) => {
      if (event.target !== root) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
    const refs: CardRefs = { root, sigilHost, code, name, status, line, spark, meta, fresh, start, tools, seedKey: "" };
    this.cards.set(key, refs);
    return refs;
  }

  private fillCard(card: CardRefs, pane: MCPane, now: number): void {
    if (card.seedKey !== pane.agentName) {
      card.seedKey = pane.agentName;
      card.sigilHost.replaceChildren(createEmblem(pane.agentName, "agent"));
    }
    card.root.dataset.status = pane.status;
    card.code.textContent = callsign(pane.agentName, pane.index);
    card.name.textContent = pane.agentName;
    card.status.textContent = STATUS_LABEL[pane.status];
    card.status.className = `mc-status mc-status--${pane.status}`;

    let line = pane.line;
    if (!line) {
      if (pane.status === "off") line = pane.error ? `Failed to start: ${pane.error}` : "Offline. Start it to bring it up.";
      else if (pane.status === "missing") line = "This agent was removed. Open the workspace to pick another.";
      else if (pane.status === "exited") line = "The agent exited.";
      else if (pane.status === "starting" || pane.status === "connecting") line = "Linking…";
      else line = "No output yet.";
    }
    card.line.textContent = line;
    card.line.classList.toggle("is-placeholder", !pane.line);
    card.line.title = pane.line;

    const live = RUNNING.has(pane.status);
    card.spark.hidden = !live;
    if (live) card.spark.innerHTML = sparkline(pane.activity);

    const bits: string[] = [];
    const up = uptime(pane.startedAt, now);
    if (up) bits.push(`UP ${up}`);
    const ago = relativeTime(pane.lastActivity, now);
    if (ago) bits.push(ago);
    if (!bits.length) bits.push(`Pane ${pane.index + 1}`);
    card.meta.textContent = bits.join(" · ");

    card.start.hidden = pane.status !== "off" && pane.status !== "exited";
    card.tools.hidden = !live && pane.status !== "exited";
    const fresh = pane.unseen && pane.status === "idle";
    card.fresh.hidden = !fresh;
    card.root.classList.toggle("has-unseen", fresh);
    card.root.setAttribute(
      "aria-label",
      `${pane.agentName}, ${STATUS_LABEL[pane.status]}. ${line}. Open terminal.`,
    );
  }

  // --------------------------------------------------------------- dock

  private renderDock(entries: Entry[], focusedKey: string | null): void {
    const live = entries.filter((entry) => RUNNING.has(entry.pane.status) || entry.key === focusedKey);
    this.dockCount.textContent = String(live.filter((e) => RUNNING.has(e.pane.status)).length);
    const now = Date.now();
    this.dockList.replaceChildren(
      ...live.map(({ ws, pane, key }) => {
        const item = el("button", {
          class: `mc-dock-item ${key === focusedKey ? "is-active" : ""}`,
          attrs: { type: "button", "data-status": pane.status, title: pane.line || pane.agentName },
          children: [
            createEmblem(pane.agentName, "agent", "mc-emblem--sm"),
            el("div", {
              class: "mc-dock-copy",
              children: [
                el("strong", { text: pane.agentName }),
                el("span", { text: `${ws.workspace.name} · ${callsign(pane.agentName, pane.index)}` }),
              ],
            }),
            el("span", { class: `mc-led mc-led--${pane.status} ${attentionOf(pane, now) ? "is-attention" : ""}` }),
          ],
        });
        item.addEventListener("click", () => this.handlers.onOpenPane(ws.workspace.id, pane.index));
        return item;
      }),
    );
    if (!live.length) {
      this.dockList.append(el("p", { class: "mc-dock-empty", text: "No agents are live." }));
    }
  }
}

/** Zani mark: a hexagon badge in the palette's accent with a Z crossed by an orbit. */
const BRAND_SVG =
  '<svg viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="mcBrandG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" style="stop-color:color-mix(in srgb, var(--signal) 78%, #fff6dc)"/><stop offset="1" style="stop-color:color-mix(in srgb, var(--signal) 58%, #c2260c)"/></linearGradient><radialGradient id="mcBrandH" cx=".3" cy=".2" r=".75"><stop offset="0" stop-color="#fff" stop-opacity=".4"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><path d="M42.62 34.75L24.00 45.50L5.38 34.75L5.38 13.25L24.00 2.50L42.62 13.25Z" fill="url(#mcBrandG)" stroke="color-mix(in srgb, var(--signal) 45%, #3a0a02)" stroke-width="1.2" stroke-linejoin="round"/><path d="M42.62 34.75L24.00 45.50L5.38 34.75L5.38 13.25L24.00 2.50L42.62 13.25Z" fill="url(#mcBrandH)"/><path d="M39.93 33.20L24.00 42.40L8.07 33.20L8.07 14.80L24.00 5.60L39.93 14.80Z" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="1" stroke-linejoin="round"/><g transform="rotate(-22 24 24)" fill="none" stroke-linecap="round"><path d="M3 24A21 7.6 0 0 1 45 24" stroke="#fff" stroke-opacity=".45" stroke-width="1.7"/></g><path d="M17 16.4h14.4L17 31.6h14.4" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" transform="translate(0 1)"/><path d="M17 16.4h14.4L17 31.6h14.4" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/><g transform="rotate(-22 24 24)" fill="none" stroke-linecap="round"><path d="M3 24A21 7.6 0 0 0 45 24" stroke="#fff" stroke-opacity=".95" stroke-width="1.8"/><circle cx="42.54" cy="27.57" r="3.4" fill="#fff" fill-opacity=".25"/><circle cx="42.54" cy="27.57" r="1.9" fill="#fff"/></g></svg>';
const BELL_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>';
const BELL_OFF_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 9.5-4.9M18 11v5l1.5 2H8"/><path d="M10 20a2 2 0 0 0 4 0"/><path d="M4 4l16 16"/></svg>';
