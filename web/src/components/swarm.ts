import { swarmApi, type Agent, type ModelList, type RosterPane, type SwarmFx, type SwarmMode, type SwarmMember, type SwarmSnapshot, type Workspace } from "../api";
import { el, reconcile } from "../dom";
import { shortenPath } from "../format";
import { icons } from "../icons";
import { Blob } from "./blob";

/**
 * Swarm UI theme (Theme 4): many agents, one codebase, live.
 *
 * One window. Before a run: the orb (the master) and a prompt bar. Type the
 * mission and the agents start. During a run the orb moves to the top and an
 * editor window appears: the project tree on the left, one editor on the
 * right. Every agent has a cursor that travels to a file in the tree, clicks
 * it and works in the editor; the editor follows the action unless the user
 * picks a file. The prompt bar then talks to the master.
 *
 * Agents never drive cursors themselves: their swarm tool calls and file
 * changes become events here, and this component animates them. It owns no
 * sessions; terminals stay in the app (click an agent to open its terminal).
 */

export type SwarmContext = {
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  agents: Agent[];
  running: Map<string, number>;
  /** Settings: most agents one swarm may hold. */
  maxAgents: number;
};

export type SwarmHandlers = {
  onSelectWorkspace: (workspaceId: string) => void;
  onLaunch: (workspaceId: string, goal: string, masterPane: number, check: string, autoApprove: boolean, mode: SwarmMode) => Promise<boolean>;
  onStop: (workspaceId: string) => void;
  onTerminals: (open: boolean) => void;
  onOpenAgent: (workspaceId: string, paneIndex: number) => void;
  onNewWorkspace: () => void;
  onPalette: () => void;
  onSettings: () => void;
  onExitZen: () => void;
  /** The workspace changed here (agents added/removed, a model picked). */
  onWorkspaceChanged: (workspace: Workspace) => void;
  /** Restart one agent (a model switch for a CLI that only takes a model at start). */
  onRestartAgent: (workspaceId: string, paneIndex: number) => void;
  /** Edit (rename, move, delete) a workspace. */
  onEditWorkspace: (workspaceId: string) => void;
  /**
   * Show an agent's own terminal inside `host`. During a run it is the agent itself;
   * otherwise a separate session of that CLI in the workspace folder.
   */
  onAgentConsole: (workspaceId: string, paneIndex: number, host: HTMLElement) => Promise<AgentConsole | null>;
};

export type AgentConsole = { live: boolean; close: () => void };

type FileState = {
  text: string;
  version: number;
  lines: string[];
  loading: boolean;
  missing: boolean;
  /** A forced reload arrived while loading: fetch again when this one ends. */
  dirty?: boolean;
  /** Highlighted rows for `version`, built once and shared by the editor and cards. */
  html?: string;
  htmlVersion?: number;
};

type CursorState = {
  node: HTMLElement;
  path: string | null;
  visitUntil: number;
  placed: boolean;
  /** Until then a typing replay drives this cursor; placeCursors leaves it alone. */
  typingUntil: number;
  /** Bumped for every replay; timers of an older replay see a different id and stop. */
  replay: number;
  replayTimers: number[];
  /** The code element the current replay types into. */
  rideCode: HTMLElement | null;
};

type Row = { key: string; depth: number; name: string; path: string; dir: boolean };

const LINE_H = 22;
const CODE_TOP = 12;
const MAX_RENDER_LINES = 4000;
const MAX_TABS = 6;
const SWITCH_GAP = 4000;
const VISIT_MS = 1000;
const FOCUS_FRESH_MS = 10 * 60_000;

const KEYWORDS = new Set(
  (
    "const let var function return if else for while do switch case break continue new class extends import from export default " +
    "async await try catch finally throw typeof instanceof in of this super null undefined true false void yield static get set " +
    "def lambda pass with as elif None True False self nonlocal global assert del raise is not and or interface type enum " +
    "public private protected readonly implements fn pub mut impl struct use mod match loop where package func go defer chan"
  ).split(" "),
);

const ACTION_WORD: Record<string, string> = {
  read: "reading",
  edit: "editing",
  write: "writing",
  create: "creating",
  focus: "working",
};

function esc(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : "&quot;"));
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

/** The 1-based line range of `after` that differs from `before` (null when nothing was added or changed). */
function changedRange(before: string[], after: string[]): [number, number] | null {
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head += 1;
  let endA = before.length - 1;
  let endB = after.length - 1;
  while (endA >= head && endB >= head && before[endA] === after[endB]) {
    endA -= 1;
    endB -= 1;
  }
  if (endB < head) return null; // only lines removed
  return [head + 1, endB + 1];
}

function baseName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}

/** Dark or light text for a label on `hex`. */
function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#0b0b0c";
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? "#0b0b0c" : "#ffffff";
}

const CURSOR_SVG =
  '<svg viewBox="0 0 16 20" aria-hidden="true"><path d="M1.5 1.5 L1.5 16.2 L5.4 12.6 L8.1 18.6 L10.6 17.5 L8 11.6 L13.6 11.4 Z"/></svg>';

const SEND_SVG =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 15.5V4.5M10 4.5 5.5 9M10 4.5 14.5 9" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const STOP_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="6" y="6" width="8" height="8" rx="1.6" fill="currentColor"/></svg>';

const FOLDER_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.75 4.25c0-.69.56-1.25 1.25-1.25h3l1.5 1.5H13c.69 0 1.25.56 1.25 1.25v6.5c0 .69-.56 1.25-1.25 1.25H3c-.69 0-1.25-.56-1.25-1.25z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>';

// ---------------------------------------------------------------- Toybox stickers

const FILE_STICKER: Record<string, { bg: string; fg: string; label: string }> = {
  js: { bg: "#ffe14d", fg: "#141210", label: "JS" },
  mjs: { bg: "#ffe14d", fg: "#141210", label: "JS" },
  cjs: { bg: "#ffe14d", fg: "#141210", label: "JS" },
  jsx: { bg: "#ffe14d", fg: "#141210", label: "JSX" },
  ts: { bg: "#5ec8ff", fg: "#141210", label: "TS" },
  tsx: { bg: "#5ec8ff", fg: "#141210", label: "TSX" },
  py: { bg: "#2f5bff", fg: "#ffffff", label: "PY" },
  rs: { bg: "#ff9f1c", fg: "#141210", label: "RS" },
  go: { bg: "#14c7b8", fg: "#141210", label: "GO" },
  sh: { bg: "#7ddf3a", fg: "#141210", label: "$" },
  toml: { bg: "#c06bff", fg: "#ffffff", label: "TM" },
  yml: { bg: "#ff4f7b", fg: "#ffffff", label: "YML" },
  yaml: { bg: "#ff4f7b", fg: "#ffffff", label: "YML" },
  txt: { bg: "#ffffff", fg: "#141210", label: "TXT" },
  env: { bg: "#ffffff", fg: "#141210", label: "ENV" },
};

/** A sticker icon for a file, by its extension. */
function fileIcon(path: string): string {
  const name = baseName(path).toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  const box = (fill: string, inner: string) =>
    `<svg class="tb-fi" viewBox="0 0 20 20" aria-hidden="true"><rect x="1.8" y="1.8" width="16.4" height="16.4" rx="4" fill="${fill}" stroke="#141210" stroke-width="1.7"/>${inner}</svg>`;
  if (ext === "html" || ext === "htm" || ext === "svg" || ext === "xml" || ext === "vue")
    return box("#ff7a45", '<path d="M7.6 6.8 4.8 10l2.8 3.2M12.4 6.8l2.8 3.2-2.8 3.2" fill="none" stroke="#141210" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>');
  if (ext === "css" || ext === "scss" || ext === "less")
    return box("#9a7bff", '<text x="10" y="14.4" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="900" font-size="10" fill="#fff">#</text>');
  if (ext === "json" || ext === "lock")
    return box("#2fd38f", '<text x="10" y="14" text-anchor="middle" font-family="ui-monospace,monospace" font-weight="900" font-size="8.4" fill="#141210">{}</text>');
  if (ext === "md" || ext === "mdx" || ext === "rst")
    return box("#5ec8ff", '<path d="M5 13V7l2.5 3L10 7v6M12.5 10.5 14.5 13l2-2.5M14.5 7v6" fill="none" stroke="#141210" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>');
  if (["png", "jpg", "jpeg", "gif", "webp", "ico", "bmp"].includes(ext))
    return box("#ff74c4", '<circle cx="7.4" cy="7.6" r="1.7" fill="#141210"/><path d="M4.2 14.6 8.4 10.4l2.4 2.4 2-2 3 3.8z" fill="#141210"/>');
  const sticker = FILE_STICKER[ext] ?? (name.startsWith(".") ? FILE_STICKER.env : null);
  if (sticker) {
    const size = sticker.label.length > 2 ? 6.2 : 8.2;
    return box(sticker.bg, `<text x="10.4" y="${sticker.label.length > 2 ? 13.2 : 14.4}" text-anchor="middle" font-family="Inter,system-ui,sans-serif" font-weight="900" font-size="${size}" fill="${sticker.fg}">${sticker.label}</text>`);
  }
  return box("#f3efe6", '<path d="M6 7h8M6 10h8M6 13h5" stroke="#141210" stroke-width="1.5" stroke-linecap="round"/>');
}

function folderIcon(open: boolean): string {
  return open
    ? '<svg class="tb-fi" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 5.5c0-1 .8-1.8 1.8-1.8h4l1.8 2h6.6c1 0 1.8.8 1.8 1.8v1H6.2L3.6 15.2 2 14.8z" fill="#ffb800" stroke="#141210" stroke-width="1.7" stroke-linejoin="round"/><path d="M5.6 8.6h12.6l-2.6 7.6H3z" fill="#ffd34d" stroke="#141210" stroke-width="1.7" stroke-linejoin="round"/></svg>'
    : '<svg class="tb-fi" viewBox="0 0 20 20" aria-hidden="true"><path d="M2 5.5c0-1 .8-1.8 1.8-1.8h4l1.8 2h6.6c1 0 1.8.8 1.8 1.8v7.7c0 1-.8 1.8-1.8 1.8H3.8c-1 0-1.8-.8-1.8-1.8z" fill="#ffc928" stroke="#141210" stroke-width="1.7" stroke-linejoin="round"/></svg>';
}

/** A tiny face in an agent's colour. */
function avatar(color: string, size: "" | "s" | "xs" = ""): string {
  return `<span class="tb-ava${size ? ` is-${size}` : ""}" style="--c:${color}"></span>`;
}

const CROWN_SVG =
  '<svg class="tb-crown" viewBox="0 0 20 14" aria-hidden="true"><path d="M2 12 3 3l4.5 4L10 1l2.5 6L17 3l1 9z" fill="#ffc928" stroke="#141210" stroke-width="1.6" stroke-linejoin="round"/></svg>';

const MODE_ICON: Record<SwarmMode, string> = {
  vertical:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="2.5" width="12" height="4" rx="1.5"/><rect x="4" y="8" width="12" height="4" rx="1.5"/><rect x="4" y="13.5" width="12" height="4" rx="1.5"/></svg>',
  horizontal:
    '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2.5" y="4" width="4" height="12" rx="1.5"/><rect x="8" y="4" width="4" height="12" rx="1.5"/><rect x="13.5" y="4" width="4" height="12" rx="1.5"/></svg>',
};

const STAT_ICON = {
  round: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17V3l9 3.5L5 10"/></svg>',
  tasks: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="3"/><path d="m6.5 10 2.4 2.4 4.6-4.8"/></svg>',
  edits: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12.5 4.5 15.5 7.5 7 16H4v-3z"/></svg>',
  state: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 3.5h5v4h-5zM13.5 7.5V17"/></svg>',
};

const MODE_KEY = "zani.swarm.mode";
const MAX_CARDS = 8;
const CARD_FRESH_MS = FOCUS_FRESH_MS;
/** Cards never render more rows than this; they are small views. */
const MAX_CARD_LINES = 900;
/** Longest a typing replay may take, however many lines changed. */
const TYPE_BUDGET_MS = 5200;

type Card = {
  path: string;
  node: HTMLElement;
  code: HTMLElement;
  layer: HTMLElement;
  key: string;
  owner: string;
  headKey: string;
  scrollKey: string;
  /** No auto-scroll until then (a replay is keeping its own line in view). */
  scrollLockUntil: number;
  anim: Animation | null;
};

export class Swarm {
  readonly bar: HTMLElement;
  readonly view: HTMLElement;

  private readonly handlers: SwarmHandlers;
  private ctx: SwarmContext = { workspaces: [], activeWorkspaceId: null, agents: [], running: new Map(), maxAgents: 12 };
  private menu: HTMLElement | null = null;
  private menuCleanup: (() => void) | null = null;
  private readonly modelLists = new Map<string, Promise<ModelList>>();
  private snapshot: SwarmSnapshot | null = null;
  private socket: WebSocket | null = null;
  private socketFor: string | null = null;
  private reconnectTimer: number | null = null;
  private visible = false;
  private terminalsOpen = false;
  private renderFrame: number | null = null;

  // run state
  private files: string[] = [];
  private treeFetchedAt = 0;
  private treeFor = "";
  private readonly collapsed = new Set<string>();
  private readonly fileCache = new Map<string, FileState>();
  private openFiles: string[] = [];
  private activeFile: string | null = null;
  private follow = true;
  private lastSwitchAt = 0;
  private pendingFile: string | null = null;
  private pendingTimer: number | null = null;
  private renderedKey = "";
  private scrolledKey = "";
  private readonly cursors = new Map<string, CursorState>();
  private runMode: SwarmMode = localStorage.getItem(MODE_KEY) === "vertical" ? "vertical" : "horizontal";
  private readonly cards = new Map<string, Card>();
  private readonly deskEl: HTMLElement;
  private readonly crumbsEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly lastEditor = new Map<string, string>();
  private readonly fxEl: HTMLElement;
  private consoleEl: HTMLElement | null = null;
  /** Per file: the version last put on screen (typed or shown), to diff the next one against. */
  private shown = new Map<string, { version: number; lines: string[] }>();
  /** Per file: the latest edit message (who, which lines), for a file seen for the first time. */
  private recentEdits = new Map<string, { by: string; line: number; end: number; at: number; version: number }>();
  /** Per file: lines still waiting to be typed (absolute end time), kept across a refill. */
  private typing = new Map<string, { ln: number; until: number }[]>();
  private readonly chatBtn: HTMLButtonElement;
  private readonly chatEl: HTMLElement;
  private readonly chatList: HTMLElement;
  private chatOpen = false;
  private chatSeen = new Map<string, number>();
  private chatKey = "";
  /** After a finished run: the next message starts a fresh mission instead of continuing. */
  private attaching = 0;
  private freshNext = false;
  private readonly newBtn: HTMLButtonElement;
  private consoleClose: (() => void) | null = null;
  private consoleKey = "";
  private scrollFrame: number | null = null;
  private snapTimer: number | null = null;
  private ticker: { by: string; text: string; at: number } | null = null;
  private runId = "";
  private mode: "idle" | "live" = "idle";

  // launch state
  private masterPane = -1;
  private masterFor = "";
  private launching = false;
  private endArmed = 0;

  // bar
  private readonly tabsEl: HTMLElement;
  private readonly backBtn: HTMLButtonElement;
  // view
  private readonly orb: Blob;
  private readonly topEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly subEl: HTMLElement;
  private readonly rosterEl: HTMLElement;
  private readonly winEl: HTMLElement;
  private readonly projectEl: HTMLElement;
  private readonly chipsEl: HTMLElement;
  private readonly treeEl: HTMLElement;
  private readonly etabsEl: HTMLElement;
  private readonly followBtn: HTMLButtonElement;
  private readonly scrollerEl: HTMLElement;
  private readonly codeEl: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly tickerEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly cursorsEl: HTMLElement;
  private readonly composer: HTMLFormElement;
  private readonly input: HTMLTextAreaElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly errorEl: HTMLElement;

  constructor(handlers: SwarmHandlers) {
    this.handlers = handlers;

    // ------------------------------------------------------------- bar
    this.tabsEl = el("div", { class: "sw-tabs" });
    const newWs = el("button", { class: "sw-icon", attrs: { type: "button", title: "New workspace", "aria-label": "New workspace" }, html: icons.plus });
    this.backBtn = el("button", {
      class: "sw-back",
      attrs: { type: "button", title: "Back to the swarm (Ctrl+Shift+B)", hidden: true },
      html: `${icons.chevronLeft}<span>Back to swarm</span>`,
    });
    const exitZen = el("button", {
      class: "sw-icon sw-zen-exit",
      attrs: { type: "button", title: "Exit Zen mode (Ctrl+Shift+Z)", "aria-label": "Exit Zen mode" },
      html: icons.minimize,
    });
    const settings = el("button", { class: "sw-icon", attrs: { type: "button", title: "Settings (Ctrl+,)", "aria-label": "Settings" }, html: icons.settings });
    this.bar = el("header", {
      class: "sw-bar",
      children: [
        el("div", { class: "sw-brand", text: "Swarm" }),
        el("div", { class: "sw-tabs-wrap", children: [this.tabsEl, newWs] }),
        el("div", { class: "sw-bar-end", children: [this.backBtn, exitZen, settings] }),
      ],
    });
    newWs.addEventListener("click", () => this.handlers.onNewWorkspace());
    this.backBtn.addEventListener("click", () => this.setTerminals(false));
    exitZen.addEventListener("click", () => this.handlers.onExitZen());
    settings.addEventListener("click", () => this.handlers.onSettings());

    // ------------------------------------------------------------- top: orb and words
    this.orb = new Blob("sw-orb");
    this.titleEl = el("div", { class: "sw-title" });
    this.subEl = el("div", { class: "sw-sub" });
    this.rosterEl = el("div", { class: "sw-roster" });
    this.topEl = el("div", {
      class: "sw-top",
      children: [this.orb.element, el("div", { class: "sw-words", children: [this.titleEl, this.subEl, this.rosterEl] })],
    });
    this.chatBtn = el("button", { class: "sw-chat-btn", attrs: { type: "button", title: "Chat with the master" } }) as HTMLButtonElement;
    this.chatBtn.addEventListener("click", () => this.toggleChat());
    this.subEl.addEventListener("click", () => this.toggleChat(true));
    this.topEl.append(this.chatBtn);
    this.chatList = el("div", { class: "sw-chat-list" });
    const chatClose = el("button", { class: "sw-console-x", attrs: { type: "button", "aria-label": "Close chat" }, html: icons.close });
    chatClose.addEventListener("click", () => this.toggleChat(false));
    this.chatEl = el("aside", {
      class: "sw-chat",
      attrs: { "aria-label": "Chat with the swarm" },
      children: [
        el("header", { class: "sw-chat-head", children: [el("b", { text: "Chat" }), el("span", { class: "sw-chat-hint", text: "type below to talk to the master" }), chatClose] }),
        this.chatList,
      ],
    });

    // ------------------------------------------------------------- the window
    this.projectEl = el("div", { class: "sw-project" });
    this.chipsEl = el("div", { class: "sw-chips" });
    this.treeEl = el("div", { class: "sw-tree", attrs: { role: "tree", "aria-label": "Project files" } });
    this.etabsEl = el("div", { class: "sw-etabs", attrs: { role: "tablist" } });
    this.followBtn = el("button", { class: "sw-follow", attrs: { type: "button" } });
    this.codeEl = el("div", { class: "sw-code" });
    this.emptyEl = el("div", { class: "sw-empty" });
    this.crumbsEl = el("div", { class: "sw-crumbs" });
    this.deskEl = el("div", { class: "sw-desk", children: [el("div", { class: "sw-desk-empty", text: "Agents drop the files they work on here" })] });
    this.scrollerEl = el("div", { class: "sw-scroller", children: [this.codeEl] });
    this.tickerEl = el("div", { class: "sw-ticker", attrs: { "aria-live": "polite" } });
    this.statusEl = el("div", { class: "sw-status" });
    this.cursorsEl = el("div", { class: "sw-cursors", attrs: { "aria-hidden": "true" } });
    this.winEl = el("section", {
      class: "sw-window",
      children: [
        el("header", { class: "sw-win-head", children: [this.projectEl, this.chipsEl] }),
        el("div", {
          class: "sw-win-body",
          children: [
            el("aside", { class: "sw-files", children: [el("div", { class: "sw-files-head", text: "Files" }), this.treeEl] }),
            el("div", {
              class: "sw-editor",
              children: [
                el("div", { class: "sw-etabs-row", children: [this.etabsEl, this.followBtn] }),
                this.crumbsEl,
                this.scrollerEl,
                this.emptyEl,
                this.deskEl,
              ],
            }),
          ],
        }),
        el("footer", { class: "sw-win-foot", children: [this.tickerEl, this.statusEl] }),
        this.cursorsEl,
      ],
    });
    this.followBtn.addEventListener("click", () => {
      this.follow = !this.follow;
      if (this.follow) this.followLatest();
      this.scheduleRender();
    });
    this.scrollerEl.addEventListener("scroll", () => this.cursorsOnScroll(), { passive: true });
    this.treeEl.addEventListener("scroll", () => this.cursorsOnScroll(), { passive: true });
    new ResizeObserver(() => this.cursorsOnScroll()).observe(this.winEl);

    // ------------------------------------------------------------- prompt bar
    this.input = el("textarea", {
      class: "sw-input",
      attrs: { rows: 1, spellcheck: "true", "aria-label": "Message" },
    }) as HTMLTextAreaElement;
    this.sendBtn = el("button", { class: "sw-send", attrs: { type: "submit", title: "Send (Enter)", "aria-label": "Send" }, html: SEND_SVG });
    this.stopBtn = el("button", { class: "sw-stop", attrs: { type: "button", title: "End this run" }, html: `${STOP_SVG}<span>End run</span>` });
    this.errorEl = el("p", { class: "sw-error", attrs: { hidden: true } });
    this.newBtn = el("button", { class: "sw-stop sw-new", attrs: { type: "button", title: "Start a fresh mission with new agents (the master gets a summary of this one)" }, text: "New mission" }) as HTMLButtonElement;
    this.newBtn.addEventListener("click", () => {
      this.freshNext = !this.freshNext;
      this.scheduleRender();
      this.input.focus();
    });
    this.modeEl = el("div", { class: "sw-mode", attrs: { role: "radiogroup", "aria-label": "How the swarm works" } });
    for (const mode of ["vertical", "horizontal"] as SwarmMode[]) {
      const button = el("button", {
        class: "sw-mode-btn",
        attrs: {
          type: "button",
          role: "radio",
          "data-mode": mode,
          title:
            mode === "vertical"
              ? "Vertical: one agent at a time, each picks up where the last one stopped"
              : "Horizontal: every agent works at the same time, each in its own file",
        },
        html: `${MODE_ICON[mode]}<span>${mode === "vertical" ? "Vertical" : "Horizontal"}</span>`,
      });
      button.addEventListener("click", () => void this.pickMode(mode));
      this.modeEl.append(button);
    }
    this.composer = el("form", {
      class: "sw-composer",
      children: [el("div", { class: "sw-composer-box", children: [this.modeEl, this.input, this.newBtn, this.stopBtn, this.sendBtn] }), this.errorEl],
    });
    this.composer.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.submit();
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        void this.submit();
      }
    });
    // Pasted or dropped images/files: save them in the workspace folder and
    // put a tag with their path in the message, so the master can open them.
    // Files must be read from the event now: the DataTransfer empties after.
    this.input.addEventListener("paste", (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      void this.attachFiles(files);
    });
    const box = this.composer.querySelector(".sw-composer-box") as HTMLElement;
    box.addEventListener("dragover", (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      box.classList.add("is-drop");
    });
    box.addEventListener("dragleave", () => box.classList.remove("is-drop"));
    box.addEventListener("drop", (event: DragEvent) => {
      box.classList.remove("is-drop");
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (!files.length) return;
      event.preventDefault();
      void this.attachFiles(files);
    });
    this.input.addEventListener("input", () => {
      this.fitInput();
      this.orb.pulse(0.12);
      this.syncSend();
    });
    this.stopBtn.addEventListener("click", () => this.endRun());

    this.fxEl = el("div", { class: "sw-fx", attrs: { "aria-hidden": "true" } });
    this.view = el("div", { class: "sw-view", attrs: { "data-mode": "idle" }, children: [this.topEl, this.winEl, this.chatEl, this.composer, this.fxEl] });

    window.setInterval(() => {
      if (!this.visible || document.hidden) return;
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
      this.closeConsole();
      this.orb.stop();
      this.closeSocket();
      return;
    }
    if (!this.terminalsOpen) this.orb.start();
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
    if (open) this.closeConsole();
    document.body.classList.toggle("sw-terminals", open);
    this.backBtn.hidden = !open;
    if (open) this.orb.stop();
    else if (this.visible) this.orb.start();
    this.handlers.onTerminals(open);
    this.scheduleRender();
  }

  hasRun(): boolean {
    return Boolean(this.snapshot);
  }

  /** A run is going on in this workspace right now. */
  isLiveRun(workspaceId: string): boolean {
    return this.snapshot?.run.workspace_id === workspaceId && this.isLive();
  }

  // ============================================================ socket

  private connect(): void {
    const id = this.ctx.activeWorkspaceId;
    if (this.socketFor === id && this.socket) return;
    this.closeConsole();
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
    this.collapsed.clear();
    this.fileCache.clear();
    this.shown.clear();
    this.recentEdits.clear();
    this.typing.clear();
    for (const typer of this.typers.values()) typer.cancel();
    this.typers.clear();
    this.openFiles = [];
    this.activeFile = null;
    this.follow = true;
    this.pendingFile = null;
    if (this.pendingTimer !== null) window.clearTimeout(this.pendingTimer);
    this.pendingTimer = null;
    this.renderedKey = "";
    this.scrolledKey = "";
    for (const cursor of this.cursors.values()) {
      for (const timer of cursor.replayTimers) window.clearTimeout(timer);
      cursor.node.remove();
    }
    this.cursors.clear();
    for (const card of this.cards.values()) card.node.remove();
    this.cards.clear();
    this.lastEditor.clear();
    this.deskEl.dataset.n = "0";
    this.ticker = null;
    this.runId = "";
  }

  private applySnapshot(snapshot: SwarmSnapshot | null): void {
    const previous = this.snapshot;
    if (previous && snapshot && previous.run.id !== snapshot.run.id) this.resetLive();
    this.snapshot = snapshot;
    if (snapshot) {
      const ws = snapshot.run.workspace_id;
      if (this.treeFor !== ws) void this.fetchTree(ws);
      for (const [path, info] of Object.entries(snapshot.files)) {
        const cached = this.fileCache.get(path);
        if (cached && !cached.loading && info.version > cached.version && this.openFiles.includes(path)) void this.loadFile(path, true);
      }
      for (const member of snapshot.members) {
        const path = this.freshFocus(member);
        const before = previous?.members.find((m) => m.callsign === member.callsign);
        const beforePath = before ? this.freshFocus(before) : null;
        if (path && path !== beforePath) this.wantFile(path, VISIT_MS);
        if (member.activity === "needs-you" && before?.activity !== "needs-you") {
          this.tick(member.callsign, "is waiting for an answer in its terminal. Click its name to open it.");
        }
      }
      const last = snapshot.messages[snapshot.messages.length - 1];
      const lastBefore = previous?.messages[previous.messages.length - 1];
      if (last && last.id !== lastBefore?.id && last.to === "HUMAN") this.orb.pulse(0.6);
    }
    this.scheduleRender();
  }

  private applyFx(fx: SwarmFx): void {
    switch (fx.kind) {
      case "restart":
        if (this.snapshot && typeof fx.pane === "number") this.handlers.onRestartAgent(this.snapshot.run.workspace_id, fx.pane);
        break;
      case "model":
        this.tick(fx.by, `now runs on ${fx.model || "its default model"}`);
        this.orb.pulse(0.25);
        break;
      case "edit":
        if (fx.path) {
          if (!this.files.includes(fx.path)) {
            this.files.push(fx.path);
            this.files.sort();
          }
          if (fx.by) this.lastEditor.set(fx.path, fx.by);
          this.wantFile(fx.path, VISIT_MS);
          if (fx.action !== "delete") {
            let line = Math.max(1, fx.line ?? 1);
            let end = Math.max(line, fx.end_line ?? line);
            // Saved again before it was ever on screen: its first appearance types both saves.
            const prior = this.recentEdits.get(fx.path);
            if (prior && !this.shown.has(fx.path) && Date.now() - prior.at < 20000) {
              line = Math.min(line, prior.line);
              end = Math.max(end, prior.end);
            }
            this.recentEdits.set(fx.path, { by: fx.by ?? "?", line, end, at: Date.now(), version: (fx as { version?: number }).version ?? -1 });
          }
          // Load the new version; whichever view shows it types out what changed (see typeChanges).
          void this.loadFile(fx.path, true);
          if (this.layout() === "horizontal" && !this.cards.has(fx.path) && this.snapshot) this.scheduleRender();
          const range = fx.line ? ` · L${fx.line}${fx.end_line && fx.end_line > fx.line ? `–${fx.end_line}` : ""}` : "";
          this.tick(fx.by, `${fx.action === "create" ? "created" : "edited"} ${fx.path}${range}`);
        }
        break;
      case "focus":
        if (fx.path) {
          this.wantFile(fx.path, VISIT_MS);
          void this.loadFile(fx.path, false);
        }
        break;
      case "assign":
        this.tick(fx.by, `gave ${fx.to} task #${fx.task}: ${fx.title ?? ""}`);
        this.orb.pulse(0.3);
        break;
      case "done": {
        const status = (fx as { status?: string }).status ?? "done";
        const word = status === "done" ? "finished" : status === "blocked" ? "is blocked on" : "could not finish";
        this.tick(fx.by, `${word} task #${fx.task}`);
        if (status === "done") this.celebrate(fx.by);
        break;
      }
      case "message":
        if (fx.to === "HUMAN") this.orb.pulse(0.6);
        else if (fx.by !== "HUMAN") this.tick(fx.by, `→ ${fx.to}: ${(fx.text ?? "").slice(0, 120)}`);
        break;
      case "run":
        if (fx.state === "start") this.tick(fx.by, `ran ${(fx.command ?? "").slice(0, 80)}`);
        else this.tick(fx.by, `${(fx.command ?? "").slice(0, 60)} ${fx.ok ? "passed" : "failed"}`);
        break;
      case "check":
        if (fx.state === "start") this.tick("ZANI", `round ${fx.round} closing, checking${fx.command ? ` ${fx.command}` : ""}`);
        else this.tick("ZANI", `round ${fx.round} ${fx.ok === false ? "check failed, fixing" : "passed"}`);
        break;
      case "finish":
        this.tick(fx.by, "marked the mission complete");
        this.orb.pulse(0.8);
        {
          const r = this.orb.element.getBoundingClientRect();
          this.confetti(r.left + r.width / 2, r.top + r.height / 2, 70);
        }
        break;
    }
    this.scheduleRender();
  }

  private freshFocus(member: SwarmMember): string | null {
    const focus = member.focus;
    if (!focus) return null;
    return Date.now() - focus.at * 1000 < FOCUS_FRESH_MS ? focus.path.replace(/^\.\//, "") : null;
  }

  private tick(by: string | undefined, text: string): void {
    this.ticker = { by: by ?? "", text, at: Date.now() };
  }

  private colorOf(callsign: string | undefined): string {
    if (!callsign || callsign === "ZANI" || callsign === "HUMAN") return "var(--ink-2)";
    return this.snapshot?.members.find((m) => m.callsign === callsign)?.color ?? "var(--signal)";
  }

  // ============================================================ files

  /** Put `path` in the tabs and, when following, show it once the cursor got there. */
  private wantFile(path: string, delay: number): void {
    this.touchTab(path);
    if (!this.follow || path === this.activeFile) return;
    const now = Date.now();
    const when = this.activeFile ? Math.max(now + delay, this.lastSwitchAt + SWITCH_GAP) : now + delay;
    this.pendingFile = path;
    if (this.pendingTimer !== null) window.clearTimeout(this.pendingTimer);
    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null;
      const next = this.pendingFile;
      this.pendingFile = null;
      if (next && this.follow) this.setActive(next, false);
    }, when - now);
  }

  private touchTab(path: string): void {
    if (this.openFiles.includes(path)) return;
    this.openFiles.push(path);
    while (this.openFiles.length > MAX_TABS) {
      const drop = this.openFiles.findIndex((p) => p !== this.activeFile && p !== this.pendingFile);
      this.openFiles.splice(drop < 0 ? 0 : drop, 1);
    }
  }

  private setActive(path: string, byUser: boolean): void {
    if (byUser) {
      this.follow = false;
      if (this.pendingTimer !== null) window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
      this.pendingFile = null;
    }
    this.touchTab(path);
    this.activeFile = path;
    this.lastSwitchAt = Date.now();
    this.scrolledKey = "";
    void this.loadFile(path, false);
    this.scheduleRender();
  }

  /** Jump to whatever an agent touched most recently. */
  private followLatest(): void {
    const snap = this.snapshot;
    if (!snap) return;
    let best: { path: string; at: number } | null = null;
    for (const m of snap.members) {
      const path = this.freshFocus(m);
      if (path && (!best || m.focus!.at > best.at)) best = { path, at: m.focus!.at };
    }
    if (best && best.path !== this.activeFile) this.setActive(best.path, false);
  }

  private closeTab(path: string): void {
    this.openFiles = this.openFiles.filter((p) => p !== path);
    if (this.activeFile === path) {
      this.activeFile = this.openFiles[this.openFiles.length - 1] ?? null;
      this.scrolledKey = "";
    }
    this.scheduleRender();
  }

  private async fetchTree(workspaceId: string): Promise<void> {
    this.treeFetchedAt = Date.now();
    this.treeFor = workspaceId;
    try {
      const { files } = await swarmApi.tree(workspaceId);
      if (this.ctx.activeWorkspaceId !== workspaceId) return;
      const first = this.files.length === 0;
      this.files = files;
      if (first) {
        // Top-level folders open, deeper ones folded (they open when an agent goes there).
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
    if (cached?.loading) {
      if (force) cached.dirty = true;
      return;
    }
    if (cached && !force) return;
    const state: FileState = cached ?? { text: "", version: -1, lines: [], loading: true, missing: false };
    state.loading = true;
    this.fileCache.set(path, state);
    try {
      const file = await swarmApi.file(ws, path);
      state.text = file.binary ? "" : file.too_large ? "" : file.text;
      state.lines = file.binary
        ? ["// binary file (an image or other non-text data), not shown"]
        : file.too_large
          ? ["// file too large to show"]
          : state.text.split("\n");
      state.version = file.version;
      state.missing = !file.exists;
    } catch (err) {
      // A hiccup keeps what we had; only a real "not found" means the file is gone.
      if (/404|not found/i.test(err instanceof Error ? err.message : String(err))) state.missing = true;
    } finally {
      state.loading = false;
      this.scheduleRender();
      if (state.dirty) {
        state.dirty = false;
        void this.loadFile(path, true);
      }
    }
  }

  // ============================================================ prompt bar

  private workspace(): Workspace | undefined {
    return this.ctx.workspaces.find((w) => w.id === this.ctx.activeWorkspaceId);
  }

  private isLive(): boolean {
    const status = this.snapshot?.run.status;
    return Boolean(status && status !== "done" && status !== "stopped");
  }

  private async attachFiles(files: File[]): Promise<void> {
    const workspace = this.workspace();
    if (!workspace) return;
    this.errorEl.hidden = true;
    this.attaching += 1;
    this.input.classList.add("is-attaching");
    this.syncSend();
    const tags: string[] = [];
    for (const file of files) {
      const ext = (file.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "").slice(0, 5);
      const name = file.name || `pasted.${ext}`;
      try {
        const { path } = await swarmApi.attach(workspace.id, file, name);
        tags.push(`[${file.type.startsWith("image/") ? "image" : "file"}: ${path}]`);
      } catch (err) {
        this.showError(`Could not attach ${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.attaching -= 1;
    if (!this.attaching) this.input.classList.remove("is-attaching");
    if (tags.length) {
      const { selectionStart: from, selectionEnd: to, value } = this.input;
      const before = value.slice(0, from);
      const insert = `${before && !/\s$/.test(before) ? " " : ""}${tags.join(" ")} `;
      this.input.value = before + insert + value.slice(to);
      const caret = from + insert.length;
      this.input.setSelectionRange(caret, caret);
      this.input.focus();
      this.fitInput();
    }
    this.syncSend();
  }

  private async submit(): Promise<void> {
    const text = this.input.value.trim();
    const workspace = this.workspace();
    if (!text || !workspace || this.launching || this.attaching) return;
    this.errorEl.hidden = true;
    if (this.isLive()) {
      this.input.value = "";
      this.fitInput();
      this.syncSend();
      this.orb.pulse(0.5);
      try {
        await swarmApi.say(workspace.id, "master", text);
      } catch (err) {
        this.showError(`Not sent: ${err instanceof Error ? err.message : String(err)}`);
        this.input.value = text;
      }
      return;
    }
    const snapNow = this.snapshot;
    if (snapNow && this.canContinue(snapNow) && !this.freshNext) {
      this.input.value = "";
      this.fitInput();
      this.syncSend();
      this.orb.pulse(0.6);
      try {
        await swarmApi.continueRun(workspace.id, text);
        this.toggleChat(true);
      } catch (err) {
        this.showError(`Not sent: ${err instanceof Error ? err.message : String(err)}`);
        this.input.value = text;
      }
      return;
    }
    this.freshNext = false;
    this.closeConsole(); // its settings session must end before the swarm starts the real one
    this.launching = true;
    this.view.classList.add("is-launching");
    this.orb.setEnergy(1);
    this.syncSend();
    const ok = await this.handlers.onLaunch(workspace.id, text, Math.max(0, this.masterPane), "", true, this.runMode);
    this.launching = false;
    this.view.classList.remove("is-launching");
    if (ok) {
      this.input.value = "";
      this.fitInput();
    } else {
      this.showError("The swarm did not start. The message above says why.");
    }
    this.syncSend();
    this.scheduleRender();
  }

  private endRun(): void {
    const workspace = this.workspace();
    if (!workspace) return;
    if (Date.now() - this.endArmed > 3000) {
      this.endArmed = Date.now();
      this.stopBtn.classList.add("is-armed");
      this.stopBtn.querySelector("span")!.textContent = "Click again to end";
      window.setTimeout(() => {
        if (Date.now() - this.endArmed >= 3000) this.disarm();
      }, 3100);
      return;
    }
    this.disarm();
    this.handlers.onStop(workspace.id);
  }

  // ================================================================ chat

  /** A finished run whose agents are still open: a message continues it (they remember). */
  private canContinue(snap: SwarmSnapshot): boolean {
    if (snap.run.status !== "done" && snap.run.status !== "stopped") return false;
    const master = snap.members.find((m) => m.role === "master");
    return Boolean(master && master.status !== "exited" && master.status !== "offline");
  }

  private chatMessages(snap: SwarmSnapshot): SwarmSnapshot["messages"] {
    return snap.messages.filter((m) => m.to === "HUMAN" || m.from === "HUMAN");
  }

  private toggleChat(open = !this.chatOpen): void {
    this.chatOpen = open;
    this.chatEl.classList.toggle("is-open", open);
    this.scheduleRender();
  }

  private renderChat(snap: SwarmSnapshot): void {
    const list = this.chatMessages(snap);
    const runId = snap.run.id;
    const lastId = list.length ? list[list.length - 1].id : 0;
    if (this.chatOpen) this.chatSeen.set(runId, lastId);
    const seen = this.chatSeen.get(runId) ?? 0;
    const unread = list.filter((m) => m.id > seen && m.from !== "HUMAN").length;
    const btn = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h14v9H8l-4 3.5V13H3z"/></svg><span>Chat</span>${unread ? `<i>${unread}</i>` : ""}`;
    if (this.chatBtn.innerHTML !== btn) this.chatBtn.innerHTML = btn;
    this.chatBtn.classList.toggle("has-unread", unread > 0);
    const key = `${runId}:${lastId}:${list.length}`;
    if (key === this.chatKey) return;
    this.chatKey = key;
    const bubbles = list.map((m) => {
      const mine = m.from === "HUMAN";
      const color = mine ? "#ffc928" : this.colorOf(m.from);
      const time = new Date(m.at * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      return `<div class="sw-msg${mine ? " is-mine" : ""}${m.kind === "report" ? " is-report" : ""}" style="--c:${color}">` +
        `<div class="sw-msg-who">${mine ? "You" : `${avatar(color, "xs")}${esc(m.from)}`}${m.kind === "report" ? " · final report" : ""}<span>${time}</span></div>` +
        `<div class="sw-msg-text">${esc(m.text)}</div></div>`;
    });
    this.chatList.innerHTML = bubbles.length
      ? bubbles.join("")
      : `<p class="sw-chat-empty">Nothing yet. Type below to message the master; its replies show up here.</p>`;
    this.chatList.scrollTop = this.chatList.scrollHeight;
  }

  // ================================================================ agent console

  /**
   * A small window beside `anchor` with the agent's own terminal, for its own
   * settings and slash commands. Closes with its × (Escape belongs to the TUI).
   */
  private openConsole(anchor: HTMLElement, workspaceId: string, index: number, label: string, agentId?: string): void {
    const key = `${workspaceId}:${index}`;
    if (this.consoleKey === key && this.consoleEl) {
      this.closeConsole();
      return;
    }
    this.closeConsole();
    this.closeMenu();
    this.consoleKey = key;
    const host = el("div", { class: "sw-console-term" });
    const note = el("p", { class: "sw-console-note", text: "Starting…" });
    const closeBtn = el("button", { class: "sw-console-x", attrs: { type: "button", title: "Close", "aria-label": "Close" }, html: icons.close });
    const models = el("button", { class: "sw-console-btn", attrs: { type: "button" }, text: "Model list" });
    const panel = el("section", {
      class: "sw-console",
      attrs: { role: "dialog", "aria-label": `${label} terminal` },
      children: [
        el("header", {
          class: "sw-console-head",
          children: [
            el("b", { text: label }),
            el("span", { class: "sw-console-kind", text: "terminal" }),
            el("span", { class: "tb-spacer" }),
            models,
            closeBtn,
          ],
        }),
        note,
        host,
      ],
    });
    closeBtn.addEventListener("click", () => this.closeConsole());
    models.addEventListener("click", () => {
      const workspace = this.ctx.workspaces.find((w) => w.id === workspaceId);
      if (!workspace) return;
      const id = agentId ?? workspace.panes[index];
      if (this.isLive()) this.openModelMenu(models, workspace, index, id, label);
      else this.openMenu(models, (menu) => this.fillModels(menu, workspace, index, id, null));
    });
    this.view.append(panel);
    this.consoleEl = panel;
    this.placeConsole(anchor);
    void this.handlers.onAgentConsole(workspaceId, index, host).then((opened) => {
      if (this.consoleEl !== panel) {
        opened?.close();
        return;
      }
      if (!opened) {
        note.textContent = "Could not open this agent's terminal.";
        return;
      }
      this.consoleClose = opened.close;
      panel.classList.toggle("is-live", opened.live);
      note.textContent = opened.live
        ? `This is ${label} itself. Whatever you type here (/model, /config, answers) goes straight to it and applies now.`
        : "A separate session of this agent in the workspace folder. Settings it saves itself (like /model or /config) are used when the swarm starts it. A model picked in Model list wins over its own default.";
    });
  }

  private placeConsole(anchor: HTMLElement): void {
    const panel = this.consoleEl;
    if (!panel) return;
    const a = anchor.getBoundingClientRect();
    const v = this.view.getBoundingClientRect();
    const w = Math.min(640, v.width - 24);
    const h = Math.min(400, v.height - 24);
    let left = a.right - v.left + 12;
    if (left + w > v.width - 12) left = a.left - v.left - w - 12;
    if (left < 12) left = Math.max(12, Math.min(a.left - v.left, v.width - w - 12));
    let top = a.top - v.top;
    if (left === Math.max(12, Math.min(a.left - v.left, v.width - w - 12))) top = a.bottom - v.top + 10;
    top = Math.max(12, Math.min(top, v.height - h - 12));
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
    panel.style.width = `${w}px`;
    panel.style.height = `${h}px`;
  }

  private closeConsole(): void {
    this.consoleClose?.();
    this.consoleClose = null;
    this.consoleEl?.remove();
    this.consoleEl = null;
    this.consoleKey = "";
  }

  // ================================================================ menus

  private closeMenu(): void {
    this.menuCleanup?.();
    this.menuCleanup = null;
    this.menu?.remove();
    this.menu = null;
  }

  /** A small popover under `anchor`; closes on outside click or Escape. */
  private openMenu(anchor: HTMLElement, build: (menu: HTMLElement) => void): void {
    this.closeMenu();
    const menu = el("div", { class: "sw-menu", attrs: { role: "menu" } });
    build(menu);
    this.view.append(menu);
    const place = () => {
      const a = anchor.getBoundingClientRect();
      const v = this.view.getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      let left = a.left - v.left + a.width / 2 - m.width / 2;
      left = Math.max(8, Math.min(left, v.width - m.width - 8));
      let top = a.bottom - v.top + 8;
      if (top + m.height > v.height - 8) top = Math.max(8, a.top - v.top - m.height - 8);
      menu.style.left = `${left}px`;
      menu.style.top = `${top}px`;
    };
    place();
    const onDown = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node) && !anchor.contains(event.target as Node)) this.closeMenu();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") this.closeMenu();
    };
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    let armed = true;
    window.setTimeout(() => {
      if (armed) document.addEventListener("pointerdown", onDown, true);
    });
    document.addEventListener("keydown", onKey);
    this.menu = menu;
    this.menuCleanup = () => {
      armed = false;
      observer.disconnect();
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey);
    };
  }

  private menuItem(label: string, onPick: () => void, opts: { checked?: boolean; danger?: boolean; hint?: string } = {}): HTMLElement {
    const item = el("button", {
      class: `sw-menu-item${opts.checked ? " is-checked" : ""}${opts.danger ? " is-danger" : ""}`,
      attrs: { type: "button", role: "menuitem" },
      children: [el("span", { text: label }), opts.hint ? el("small", { text: opts.hint }) : null],
    });
    item.addEventListener("click", onPick);
    return item;
  }

  private rosterOf(workspace: Workspace): RosterPane[] {
    return workspace.panes.map((agentId, index) => ({
      agent_id: agentId,
      cwd: workspace.pane_cwds[index] ?? "",
      model: workspace.pane_models?.[index] ?? "",
    }));
  }

  private async saveRoster(workspace: Workspace, panes: RosterPane[], master: number): Promise<void> {
    try {
      const { workspace: updated } = await swarmApi.setRoster(workspace.id, panes);
      this.masterFor = updated.id;
      this.masterPane = Math.max(0, Math.min(master, updated.panes.length - 1));
      this.handlers.onWorkspaceChanged(updated);
    } catch (err) {
      this.showError(err instanceof Error ? err.message : String(err));
    }
  }

  /** Idle: an agent's menu (model, master, remove). */
  private openAgentMenu(anchor: HTMLElement, workspace: Workspace, index: number): void {
    const agentId = workspace.panes[index];
    const agent = this.ctx.agents.find((a) => a.id === agentId);
    this.openMenu(anchor, (menu) => {
      menu.append(el("div", { class: "sw-menu-head", text: agent?.name ?? "Agent" }));
      menu.append(
        this.menuItem(`Open ${agent?.name ?? "its"} terminal`, () => {
          this.closeMenu();
          this.openConsole(anchor, workspace.id, index, agent?.name ?? "Agent");
        }, { hint: "its own settings: type /model, /config and so on" }),
      );
      if (index !== this.masterPane) {
        menu.append(
          this.menuItem("Make it the master", () => {
            this.masterPane = index;
            this.closeMenu();
            this.scheduleRender();
          }, { hint: "plans and hands out tasks" }),
        );
      }
      this.fillModels(menu, workspace, index, agentId, null);
      if (workspace.panes.length > 1) {
        menu.append(el("div", { class: "sw-menu-sep" }));
        menu.append(
          this.menuItem("Remove from swarm", () => {
            this.closeMenu();
            const panes = this.rosterOf(workspace).filter((_, i) => i !== index);
            const master = index === this.masterPane ? -1 : this.masterPane > index ? this.masterPane - 1 : this.masterPane;
            if (master < 0) this.masterFor = "";
            void this.saveRoster(workspace, panes, master < 0 ? 0 : master);
          }, { danger: true }),
        );
      }
    });
  }

  /** Idle: pick an agent to add. */
  private openAddMenu(anchor: HTMLElement, workspace: Workspace): void {
    this.openMenu(anchor, (menu) => {
      if (workspace.panes.length >= this.ctx.maxAgents) {
        menu.append(el("div", { class: "sw-menu-head", text: `Limit reached: ${this.ctx.maxAgents} agents` }));
        menu.append(el("p", { class: "sw-menu-note", text: `Raise it in Settings → Most agents in a swarm (up to 30).` }));
        menu.append(this.menuItem("Open settings", () => { this.closeMenu(); this.handlers.onSettings(); }));
        return;
      }
      menu.append(el("div", { class: "sw-menu-head", text: "Add an agent" }));
      // Agent CLIs only: the built-in Zani terminal ("__zani_tui__") is not a swarm agent.
      const usable = this.ctx.agents.filter((a) => !a.command.trim().startsWith("__"));
      if (!usable.length) menu.append(el("p", { class: "sw-menu-note", text: "No agents set up yet." }));
      for (const agent of usable) {
        menu.append(
          this.menuItem(agent.name, () => {
            this.closeMenu();
            const panes = [...this.rosterOf(workspace), { agent_id: agent.id, cwd: "", model: "" }];
            void this.saveRoster(workspace, panes, this.masterPane);
          }, { hint: agent.command.split(/\s+/)[0] }),
        );
      }
    });
  }

  /** Live: switch one running agent's model. */
  private openModelMenu(anchor: HTMLElement, workspace: Workspace, index: number, agentId: string, callsign: string): void {
    this.openMenu(anchor, (menu) => {
      menu.append(el("div", { class: "sw-menu-head", text: `${callsign} · model` }));
      this.fillModels(menu, workspace, index, agentId, callsign);
    });
  }

  private loadModels(agentId: string, refresh = false): Promise<ModelList> {
    if (refresh || !this.modelLists.has(agentId)) {
      const pending = swarmApi.models(agentId, refresh).catch((err) => {
        this.modelLists.delete(agentId);
        return { kind: "", models: [], note: err instanceof Error ? err.message : String(err) } as ModelList;
      });
      this.modelLists.set(agentId, pending);
    }
    return this.modelLists.get(agentId)!;
  }

  /** The model section of a menu: default, the CLI's own list, and a free-text name. */
  private fillModels(menu: HTMLElement, workspace: Workspace, index: number, agentId: string, callsign: string | null): void {
    const current = workspace.pane_models?.[index] ?? "";
    const box = el("div", { class: "sw-menu-models" });
    const list = el("div", { class: "sw-menu-list", children: [el("p", { class: "sw-menu-note", text: "Asking the agent for its models…" })] });
    const pick = (model: string) => {
      this.closeMenu();
      void swarmApi
        .setModel(workspace.id, index, model)
        .then(({ applied, workspace: updated }) => {
          this.handlers.onWorkspaceChanged(updated);
          if (callsign && applied === "queued") this.tick(callsign, `switches to ${model || "its default model"} after its current step`);
        })
        .catch((err) => this.showError(err instanceof Error ? err.message : String(err)));
    };
    const custom = el("input", {
      class: "sw-menu-input",
      attrs: { type: "text", placeholder: "Other model name…", spellcheck: "false", "aria-label": "Other model name" },
    }) as HTMLInputElement;
    custom.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && custom.value.trim()) pick(custom.value.trim());
    });
    const refresh = el("button", { class: "sw-menu-refresh", attrs: { type: "button", title: "Ask the agent again" }, text: "Refresh" });
    box.append(el("div", { class: "sw-menu-label", children: [el("span", { text: "Model" }), refresh] }), list, custom);
    if (callsign) {
      const agent = this.ctx.agents.find((a) => a.id === agentId);
      const inPlace = /(^|\/)claude(\s|$)/.test(agent?.command ?? "");
      box.append(
        el("p", {
          class: "sw-menu-note",
          text: inPlace
            ? `Waits for ${callsign} to finish its current step, then switches in place.`
            : `Waits for ${callsign} to finish its current step, then restarts it on the new model. It picks its task back up.`,
        }),
      );
    }
    menu.append(box);
    const fill = (refreshing: boolean) => {
      void this.loadModels(agentId, refreshing).then((result) => {
        const items: HTMLElement[] = [this.menuItem("Default", () => pick(""), { checked: !current, hint: "the agent's own pick" })];
        for (const m of result.models) {
          items.push(this.menuItem(m.label, () => pick(m.id), { checked: current === m.id, hint: m.default ? "the agent's default" : "" }));
        }
        if (current && !result.models.some((m) => m.id === current)) {
          items.push(this.menuItem(current, () => pick(current), { checked: true, hint: "typed in" }));
        }
        if (result.note) items.push(el("p", { class: "sw-menu-note", text: result.note }));
        list.replaceChildren(...items);
      });
    };
    refresh.addEventListener("click", () => {
      list.replaceChildren(el("p", { class: "sw-menu-note", text: "Asking the agent again…" }));
      fill(true);
    });
    fill(false);
  }

  private disarm(): void {
    this.endArmed = 0;
    this.stopBtn.classList.remove("is-armed");
    this.stopBtn.querySelector("span")!.textContent = "End run";
  }

  private showError(text: string): void {
    this.errorEl.textContent = text;
    this.errorEl.hidden = false;
  }

  private fitInput(): void {
    this.input.style.height = "auto";
    this.input.style.height = `${Math.min(this.input.scrollHeight, 168)}px`;
  }

  private syncSend(): void {
    this.sendBtn.disabled = this.launching || this.attaching > 0 || !this.input.value.trim();
  }

  // ============================================================ mode

  /** Which way the window is laid out: a live run's own mode, else the one picked for the next run. */
  private layout(): SwarmMode {
    const snap = this.snapshot;
    return snap && this.isLive() && snap.run.mode ? snap.run.mode : this.runMode;
  }

  /** Vertical/Horizontal. Mid-run it switches the live run without stopping anyone. */
  private async pickMode(mode: SwarmMode): Promise<void> {
    this.runMode = mode;
    localStorage.setItem(MODE_KEY, mode);
    const snap = this.snapshot;
    if (snap && this.isLive() && snap.run.mode !== mode) {
      const previous = snap.run.mode;
      snap.run.mode = mode;
      this.orb.pulse(0.4);
      this.tick("HUMAN", mode === "vertical" ? "switched to Vertical: one task at a time" : "switched to Horizontal: everyone at once");
      this.scheduleRender();
      try {
        await swarmApi.setMode(snap.run.workspace_id, mode);
      } catch (err) {
        snap.run.mode = previous;
        this.showError(`Could not switch: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.scheduleRender();
  }

  /** The layout changed: cursors leave the cards, the editor shows the latest work. */
  private relayout(): void {
    for (const cursor of this.cursors.values()) {
      cursor.typingUntil = 0;
      this.dock(cursor.node, this.cursorsEl);
    }
    if (this.layout() === "vertical") this.followLatest();
    else for (const card of this.cards.values()) card.key = "";
    this.scheduleRender();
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
    const workspace = this.workspace();
    this.renderTabs();
    const mode = snap ? "live" : "idle";
    if (mode !== this.mode) this.switchMode(mode);
    this.view.dataset.status = snap?.run.status ?? "idle";
    const layout = this.layout();
    if (this.view.dataset.layout !== layout) {
      const was = this.view.dataset.layout;
      this.view.dataset.layout = layout;
      if (was && snap) this.relayout();
    }
    for (const button of this.modeEl.querySelectorAll<HTMLElement>(".sw-mode-btn")) {
      const on = button.dataset.mode === layout;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-checked", String(on));
    }
    if (!snap) {
      this.renderIdle(workspace);
      return;
    }
    if (this.runId !== snap.run.id) {
      this.runId = snap.run.id;
      this.view.classList.remove("is-arriving");
      void this.view.offsetWidth;
      this.view.classList.add("is-arriving");
    }
    this.renderLive(snap);
  }

  /** Move the orb between its idle and live places smoothly (FLIP). */
  private switchMode(mode: "idle" | "live"): void {
    const orb = this.orb.element;
    const before = orb.getBoundingClientRect();
    this.mode = mode;
    this.view.dataset.mode = mode;
    const after = orb.getBoundingClientRect();
    if (before.width && after.width && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const dx = before.left + before.width / 2 - (after.left + after.width / 2);
      const dy = before.top + before.height / 2 - (after.top + after.height / 2);
      const scale = before.width / after.width;
      orb.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: "none" }],
        { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)" },
      );
    }
  }

  private renderTabs(): void {
    reconcile(
      this.tabsEl,
      this.ctx.workspaces,
      (w) => w.id,
      (w) => {
        const button = el("button", { class: "sw-tab", attrs: { type: "button" } });
        button.addEventListener("click", (event) => {
          if ((event.target as HTMLElement).closest(".sw-tab-edit")) {
            event.stopPropagation();
            this.handlers.onEditWorkspace(w.id);
            return;
          }
          this.handlers.onSelectWorkspace(w.id);
        });
        button.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          this.handlers.onEditWorkspace(w.id);
        });
        return button;
      },
      (node, w) => {
        const running = this.ctx.running.get(w.id) ?? 0;
        node.classList.toggle("is-active", w.id === this.ctx.activeWorkspaceId);
        node.classList.toggle("is-running", running > 0);
        const active = w.id === this.ctx.activeWorkspaceId;
        const html =
          `<span class="sw-tab-name">${esc(w.name)}</span>${running ? '<i class="sw-tab-dot"></i>' : ""}` +
          (active ? `<span class="sw-tab-edit" role="button" title="Edit or delete this workspace (or right-click any tab)">${icons.edit}</span>` : "");
        if (node.innerHTML !== html) node.innerHTML = html;
        node.title = `${w.name} · ${w.slots} agents${running ? ` · ${running} running` : ""}`;
      },
    );
    const active = this.ctx.activeWorkspaceId ?? "";
    if (this.tabsEl.dataset.shown !== active) {
      this.tabsEl.dataset.shown = active;
      this.tabsEl.querySelector<HTMLElement>(".sw-tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
  }

  // -------------------------------------------------------------- idle

  private renderIdle(workspace: Workspace | undefined): void {
    this.orb.setEnergy(this.launching ? 1 : 0.15);
    this.stopBtn.hidden = true;
    this.newBtn.hidden = true;
    if (this.chatOpen) this.toggleChat(false);
    this.composer.hidden = !workspace;
    if (!workspace) {
      this.titleEl.textContent = "No workspace yet";
      this.subEl.textContent = "A workspace is a folder plus the agents that work in it.";
      if (this.rosterEl.dataset.key !== "none") {
        this.rosterEl.dataset.key = "none";
        const button = el("button", { class: "sw-plain", attrs: { type: "button" }, text: "New workspace" });
        button.addEventListener("click", () => this.handlers.onNewWorkspace());
        this.rosterEl.replaceChildren(button);
      }
      return;
    }
    const agents = workspace.panes.map((id) => this.ctx.agents.find((a) => a.id === id));
    if (this.masterFor !== workspace.id || this.masterPane >= agents.length) {
      this.masterFor = workspace.id;
      this.masterPane = Math.max(0, agents.findIndex((a) => a && /claude/i.test(`${a.name} ${a.command}`)));
    }
    this.titleEl.textContent = workspace.name;
    this.titleEl.title = "";
    this.subEl.textContent = `${agents.length} agent${agents.length === 1 ? "" : "s"} · ${shortenPath(workspace.cwd || "project folder")}`;
    const models = workspace.pane_models ?? [];
    const key = `${workspace.id}:${workspace.panes.join(",")}:${models.join(",")}:${this.masterPane}:${this.ctx.maxAgents}:${this.ctx.agents.length}`;
    if (this.rosterEl.dataset.key !== key) {
      this.rosterEl.dataset.key = key;
      const chips = agents.map((agent, index) => {
        const master = index === this.masterPane;
        const model = models[index] || "";
        const chip = el("button", {
          class: `sw-agent${master ? " is-master" : ""}`,
          attrs: { type: "button", title: `${agent?.name ?? "missing agent"}: click to pick its model, make it the master or remove it` },
          children: [
            el("span", { text: agent?.name ?? "missing agent" }),
            el("em", { class: "sw-agent-model", text: model || "default" }),
            master ? el("small", { text: "master" }) : null,
          ],
        });
        chip.addEventListener("click", () => this.openAgentMenu(chip, workspace, index));
        return chip;
      });
      const full = agents.length >= this.ctx.maxAgents;
      const add = el("button", {
        class: "sw-agent sw-agent-add",
        attrs: {
          type: "button",
          title: full ? `This swarm is at its limit of ${this.ctx.maxAgents} agents (Settings → Most agents in a swarm)` : "Add an agent to this swarm",
        },
        html: `${icons.plus}<span>${agents.length} / ${this.ctx.maxAgents}</span>`,
      });
      add.addEventListener("click", () => this.openAddMenu(add, workspace));
      this.rosterEl.replaceChildren(...chips, add);
    }
    this.input.placeholder = "What should the swarm build?";
    this.syncSend();
  }

  // -------------------------------------------------------------- live

  private renderLive(snap: SwarmSnapshot): void {
    const live = this.isLive();
    const master = snap.members.find((m) => m.role === "master");
    const busy = snap.run.status === "planning" || master?.activity === "working";
    this.orb.setEnergy(!live ? 0.1 : busy ? 0.85 : 0.35);
    this.composer.hidden = false;
    this.stopBtn.hidden = !live;
    const cont = !live && this.canContinue(snap);
    this.newBtn.hidden = !cont;
    this.newBtn.classList.toggle("is-armed", this.freshNext);
    this.input.placeholder = live
      ? `Message ${master?.callsign ?? "the master"}…`
      : cont && !this.freshNext
        ? `Follow up with ${master?.callsign ?? "the master"}: same agents, they remember…`
        : "Start a new mission…";
    this.renderChat(snap);
    this.syncSend();

    this.titleEl.textContent = snap.run.goal;
    this.titleEl.title = snap.run.goal;
    if (this.rosterEl.dataset.key !== "live") {
      this.rosterEl.dataset.key = "live";
      this.rosterEl.replaceChildren();
    }
    this.renderSub(snap);

    const project = `${FOLDER_SVG}<span>${esc(baseName(snap.run.cwd))}</span><small>${esc(shortenPath(snap.run.cwd))}</small>`;
    if (this.projectEl.innerHTML !== project) this.projectEl.innerHTML = project;
    this.renderChips(snap);
    this.renderTree(snap);
    this.renderEditor(snap);
    this.renderFoot(snap);
    this.placeCursors();
  }

  private renderSub(snap: SwarmSnapshot): void {
    const said = [...snap.messages].reverse().find((m) => m.to === "HUMAN" || m.from === "HUMAN");
    let html: string;
    if (said && Date.now() / 1000 - said.at < 600) {
      const who = said.from === "HUMAN" ? "You" : said.from;
      const color = said.from === "HUMAN" ? "var(--ink-2)" : this.colorOf(said.from);
      html = `<b style="color:${color}">${esc(who)}</b> ${esc(said.text)}`;
    } else {
      const children = snap.members.filter((m) => m.role === "child");
      const working = children.filter((m) => m.activity === "working").length;
      const line: Record<SwarmSnapshot["run"]["status"], string> = {
        planning: "The master is splitting the mission into tasks…",
        building: `${working} of ${children.length} agents working`,
        checking: `Checking round ${snap.run.round}…`,
        fixing: "Fixing what the check found",
        done: "Done. Reply below to keep going with the same team, or start a New mission.",
        stopped: "Run ended. Type a new mission below to start again.",
      };
      html = esc(line[snap.run.status]);
    }
    if (this.subEl.innerHTML !== html) this.subEl.innerHTML = html;
  }

  private renderChips(snap: SwarmSnapshot): void {
    reconcile(
      this.chipsEl,
      snap.members,
      (m) => m.callsign,
      (m) => {
        const chip = el("button", { class: "sw-chip", attrs: { type: "button" } });
        chip.addEventListener("click", (event) => {
          const live = this.snapshot?.members.find((x) => x.callsign === m.callsign) ?? m;
          const workspace = this.ctx.workspaces.find((w) => w.id === snap.run.workspace_id);
          if ((event.target as HTMLElement).closest(".sw-chip-model") && workspace) {
            this.openConsole(chip, workspace.id, live.pane_index, live.callsign, live.agent_id);
            return;
          }
          this.handlers.onOpenAgent(snap.run.workspace_id, live.pane_index);
        });
        return chip;
      },
      (node, m) => {
        const task =
          snap.tasks.find((t) => t.owner === m.callsign && t.status === "doing") ??
          snap.tasks.find((t) => t.owner === m.callsign && (t.status === "todo" || t.status === "blocked"));
        const state =
          m.status === "exited" || m.status === "offline"
            ? "stopped"
            : m.activity === "needs-you"
              ? "needs you"
              : m.activity === "working"
                ? "working"
                : m.status === "starting"
                  ? "starting"
                  : "idle";
        node.style.setProperty("--c", m.color);
        node.dataset.state = state.replace(" ", "-");
        node.classList.toggle("is-master", m.role === "master");
        const doing = m.role === "master" ? "plans and assigns tasks" : task ? `#${task.id} ${task.title}` : "no task yet";
        const model = m.model || "default";
        const pending = m.pending_model != null ? (m.pending_model || "default") : null;
        node.title = `${m.callsign} · ${m.agent_name} · ${model}\n${doing}\n${state} · ${m.edits} edits\nClick to open its terminal; click the model to switch it`;
        const modelHtml = pending
          ? `<span class="sw-chip-model is-pending" title="Switches once ${esc(m.callsign)} finishes its current step">→ ${esc(pending)}</span>`
          : `<span class="sw-chip-model" title="Switch model">${esc(model)}</span>`;
        const status =
          m.role === "master"
            ? snap.run.status === "planning" || m.activity === "working"
              ? "planning"
              : "watching"
            : state === "working"
              ? m.focus && this.freshFocus(m)
                ? ACTION_WORD[m.focus.action] ?? "working"
                : "working"
              : state;
        const html =
          `${m.role === "master" ? CROWN_SVG : ""}${avatar(m.color)}` +
          `<span class="sw-chip-who"><span class="sw-chip-cs">${esc(m.callsign)}</span><span class="sw-chip-st">${esc(status)}${state === "working" ? "…" : ""}</span></span>` +
          modelHtml;
        if (node.innerHTML !== html) node.innerHTML = html;
      },
    );
  }

  private renderTree(snap: SwarmSnapshot): void {
    const hot = new Set<string>();
    for (const m of snap.members) {
      const path = this.freshFocus(m);
      if (path) hot.add(path);
    }
    if (this.activeFile) hot.add(this.activeFile);
    const isOpen = (dir: string) => !this.collapsed.has(dir) || [...hot].some((h) => h.startsWith(`${dir}/`));
    const rows: Row[] = [];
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
        if (!isOpen(dir)) hidden = true;
      }
      if (!hidden) rows.push({ key: `f:${file}`, depth: parts.length - 1, name: parts[parts.length - 1], path: file, dir: false });
    }
    reconcile(
      this.treeEl,
      rows,
      (r) => r.key,
      (r) => {
        const row = el("button", { class: `sw-node${r.dir ? " is-dir" : ""}`, attrs: { type: "button", role: "treeitem" } });
        row.dataset.path = r.path;
        row.addEventListener("click", () => {
          if (r.dir) {
            if (this.collapsed.has(r.path)) this.collapsed.delete(r.path);
            else this.collapsed.add(r.path);
            this.scheduleRender();
          } else {
            this.setActive(r.path, true);
          }
        });
        return row;
      },
      (node, r) => {
        node.style.setProperty("--depth", String(r.depth));
        const info = snap.files[r.path];
        node.classList.toggle("is-active", !r.dir && r.path === this.activeFile);
        const glyph = r.dir ? folderIcon(isOpen(r.path)) : fileIcon(r.path);
        const who = r.dir
          ? ""
          : snap.members
              .filter((m) => m.role !== "master" && this.freshFocus(m) === r.path)
              .map((m) => avatar(m.color, "xs"))
              .join("");
        const mark = info ? `<span class="sw-mark" style="--c:${this.colorOf(info.last_by)}" title="Changed by ${esc(info.last_by)} · v${info.version}">M</span>` : "";
        const html = `${glyph}<span class="sw-node-name">${esc(r.name)}</span><span class="sw-node-who">${who}</span>${mark}`;
        if (node.innerHTML !== html) node.innerHTML = html;
      },
    );
  }

  private renderEditor(snap: SwarmSnapshot): void {
    reconcile(
      this.etabsEl,
      this.openFiles,
      (p) => p,
      (p) => {
        const tab = el("div", { class: "sw-etab", attrs: { role: "tab" } });
        tab.addEventListener("click", (event) => {
          if ((event.target as HTMLElement).closest(".sw-etab-x")) this.closeTab(p);
          else this.setActive(p, true);
        });
        return tab;
      },
      (node, p) => {
        const here = snap.members.filter((m) => this.freshFocus(m) === p);
        node.classList.toggle("is-active", p === this.activeFile);
        node.title = p;
        const dots = here.map((m) => avatar(m.color, "xs")).join("");
        const owner = this.lastEditor.get(p) ?? here[0]?.callsign;
        node.style.setProperty("--c", owner ? this.colorOf(owner) : "transparent");
        const html = `${fileIcon(p)}<span>${esc(baseName(p))}</span><span class="sw-etab-dots">${dots}</span><button class="sw-etab-x" type="button" aria-label="Close ${esc(baseName(p))}">${icons.close}</button>`;
        if (node.innerHTML !== html) node.innerHTML = html;
      },
    );
    this.followBtn.classList.toggle("is-on", this.follow);
    this.followBtn.textContent = this.follow ? "Following agents" : "Follow agents";
    this.followBtn.title = this.follow
      ? "The editor shows the file agents are working in. Click a file to stay on it."
      : "Go back to showing the file agents are working in";

    if (this.layout() === "horizontal") {
      this.renderDesk(snap);
      return;
    }
    const path = this.activeFile;
    this.renderCrumbs(snap, path);
    const file = path ? this.fileCache.get(path) : undefined;
    const ready = Boolean(path && file && (file.version >= 0 || file.missing));
    this.scrollerEl.hidden = !ready;
    this.emptyEl.hidden = ready;
    if (!ready) {
      const text = path
        ? "Opening…"
        : snap.run.status === "planning"
          ? "The master is planning. Files open here as agents start working on them."
          : "Files open here as agents work on them. Click any file on the left to look inside.";
      if (this.emptyEl.textContent !== text) this.emptyEl.textContent = text;
      this.renderedKey = "";
      return;
    }
    const key = `${path}@${file!.version}:${file!.missing}`;
    if (key !== this.renderedKey) {
      this.renderedKey = key;
      this.renderCode(file!);
      if (!this.scrollerEl.hidden) this.typeChanges(path!, file!, this.codeEl, null, this.scrollerEl);
    }
    if (this.follow) this.scrollToWork(snap);
  }

  private renderCrumbs(snap: SwarmSnapshot, path: string | null): void {
    let html = "";
    if (path) {
      const parts = path.split("/");
      html = parts.map((part, i) => (i === parts.length - 1 ? `<b>${esc(part)}</b>` : `<span>${esc(part)}</span><i>›</i>`)).join("");
      let who: SwarmMember | null = null;
      for (const m of snap.members) {
        if (this.freshFocus(m) !== path) continue;
        if (!who || m.focus!.at > who.focus!.at) who = m;
      }
      if (who && who.focus) {
        const word = ACTION_WORD[who.focus.action] ?? "working";
        html += `<span class="sw-doing" style="--c:${who.color}">${avatar(who.color, "xs")}${esc(who.callsign)} is ${word}<span class="sw-dots"><i></i><i></i><i></i></span></span>`;
      }
    }
    if (this.crumbsEl.dataset.key !== html) {
      this.crumbsEl.dataset.key = html;
      this.crumbsEl.innerHTML = html;
    }
  }

  // ------------------------------------------------------------ horizontal: the desk of cards

  /** Files being worked on right now, newest owner each, at most MAX_CARDS. */
  private deskFiles(snap: SwarmSnapshot): { path: string; owner: SwarmMember; at: number }[] {
    const now = Date.now();
    const byPath = new Map<string, { path: string; owner: SwarmMember; at: number }>();
    for (const m of snap.members) {
      if (m.role === "master") continue; // the master plans; it never holds a card
      const path = this.freshFocus(m);
      if (!path || !m.focus) continue;
      const at = m.focus.at * 1000;
      if (now - at > CARD_FRESH_MS || m.status === "exited" || m.status === "offline") continue;
      const seen = byPath.get(path);
      // The card keeps its owner while that agent is still on the file, so it does not flip between two agents.
      const sticky = this.cards.get(path)?.owner;
      if (!seen || (seen.owner.callsign !== sticky && (m.callsign === sticky || at > seen.at))) byPath.set(path, { path, owner: m, at });
    }
    const list = [...byPath.values()];
    // Keep cards already on the desk in place; newcomers join at the end.
    const order = [...this.cards.keys()];
    list.sort((a, b) => {
      const ia = order.indexOf(a.path);
      const ib = order.indexOf(b.path);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.at - b.at;
    });
    while (list.length > MAX_CARDS) {
      const oldest = list.reduce((min, item) => (item.at < min.at ? item : min), list[0]);
      list.splice(list.indexOf(oldest), 1);
    }
    return list;
  }

  private renderDesk(snap: SwarmSnapshot): void {
    const wanted = this.deskFiles(snap);
    const keep = new Set(wanted.map((w) => w.path));
    const leaving = [...this.cards.values()].filter((c) => !keep.has(c.path));
    const arriving = wanted.filter((w) => !this.cards.has(w.path));
    if (leaving.length || arriving.length) {
      this.flip(() => {
        for (const card of leaving) {
          this.cards.delete(card.path);
          for (const cursor of this.cursors.values()) if (cursor.node.parentElement === card.layer) this.dock(cursor.node, this.cursorsEl);
          card.node.classList.add("is-out");
          card.node.style.position = "absolute";
          window.setTimeout(() => card.node.remove(), 420);
        }
        for (const item of arriving) {
          const card = this.makeCard(item.path);
          this.cards.set(item.path, card);
          this.deskEl.append(card.node);
          void this.loadFile(item.path, false);
        }
        const n = Math.max(1, this.cards.size);
        const cols = n === 1 ? 1 : n === 2 ? 2 : n === 3 ? 3 : n === 4 ? 2 : n <= 6 ? 3 : 4;
        this.deskEl.style.setProperty("--cols", String(cols));
        this.deskEl.style.setProperty("--rows", String(Math.ceil(n / cols)));
        this.deskEl.dataset.n = String(this.cards.size);
      });
    }
    this.deskEl.classList.toggle("is-empty", this.cards.size === 0);
    for (const item of wanted) {
      const card = this.cards.get(item.path);
      if (!card) continue;
      const m = item.owner;
      card.owner = m.callsign;
      card.node.style.setProperty("--c", m.color);
      const parts = item.path.split("/");
      const name = parts.pop() ?? item.path;
      const word = m.focus ? ACTION_WORD[m.focus.action] ?? "working" : "working";
      const head = `${fileIcon(item.path)}<span class="sw-card-name">${esc(name)}</span><span class="sw-card-dir">${esc(parts.join("/"))}</span><span class="sw-card-by">${avatar(m.color, "xs")}${esc(m.callsign)}<em>${esc(word)}</em></span>`;
      if (card.headKey !== head) {
        card.headKey = head;
        card.node.querySelector<HTMLElement>(".sw-card-head")!.innerHTML = head;
      }
      const file = this.fileCache.get(item.path);
      if (!file || file.version < 0) continue;
      const key = `${file.version}:${file.missing}`;
      if (card.key !== key) {
        card.key = key;
        this.fillCode(card.code, file);
        this.typeChanges(item.path, file, card.code, card.layer, card.code.parentElement as HTMLElement);
      }
      this.scrollCard(card, m.focus?.line ?? 1, `${m.callsign}:${m.focus?.line}:${m.focus?.at}`);
    }
  }

  private makeCard(path: string): Card {
    const code = el("div", { class: "sw-code" });
    const layer = el("div", { class: "sw-card-layer" });
    const body = el("div", { class: "sw-card-body", children: [code, layer] });
    const node = el("article", { class: "sw-card is-in", children: [el("header", { class: "sw-card-head" }), body] });
    body.addEventListener("scroll", () => this.cursorsOnScroll(), { passive: true });
    node.addEventListener("dblclick", () => {
      this.pickMode("vertical").then(() => this.setActive(path, true));
    });
    node.title = `${path}\nDouble-click to open it in Vertical`;
    window.setTimeout(() => node.classList.remove("is-in"), 700);
    return { path, node, code, layer, key: "", owner: "", headKey: "", scrollKey: "", scrollLockUntil: 0, anim: null };
  }

  private scrollCard(card: Card, line: number, key: string): void {
    if (card.scrollKey === key || Date.now() < card.scrollLockUntil) return;
    card.scrollKey = key;
    const body = card.code.parentElement as HTMLElement;
    const top = CODE_TOP + (Math.max(1, line) - 1) * LINE_H;
    if (top < body.scrollTop + 20 || top > body.scrollTop + body.clientHeight - 50) {
      body.scrollTo({ top: Math.max(0, top - body.clientHeight * 0.4), behavior: "smooth" });
    }
  }

  /** Change the desk, then glide every card from where it was to where it is now. */
  private flip(mutate: () => void): void {
    // Layout boxes (offset*), not screen rects: they ignore running transforms and animations.
    const box = (n: HTMLElement) => ({ x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight });
    const before = new Map<HTMLElement, ReturnType<typeof box>>();
    for (const card of this.cards.values()) {
      card.anim?.cancel();
      card.anim = null;
      before.set(card.node, box(card.node));
    }
    mutate();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const card of this.cards.values()) {
      const was = before.get(card.node);
      if (!was || !was.w) continue;
      const now = box(card.node);
      if (!now.w || !now.h) continue;
      if (was.x === now.x && was.y === now.y && was.w === now.w && was.h === now.h) continue;
      card.anim = card.node.animate(
        [
          { transformOrigin: "0 0", transform: `translate(${was.x - now.x}px, ${was.y - now.y}px) scale(${was.w / now.w}, ${was.h / now.h})` },
          { transformOrigin: "0 0", transform: "none" },
        ],
        { duration: 520, easing: "cubic-bezier(.3, 1.15, .6, 1)" },
      );
      card.anim.finished.then(
        () => this.placeCursors(),
        () => undefined,
      );
    }
  }

  private renderCode(file: FileState): void {
    this.fillCode(this.codeEl, file);
  }

  private fillCode(target: HTMLElement, file: FileState): void {
    // Any replay typing into this element loses its rows now: stop it cleanly.
    for (const [path, typer] of this.typers) if (typer.code === target) {
      typer.cancel();
      this.typers.delete(path);
    }
    for (const cursor of this.cursors.values()) if (cursor.rideCode === target) this.stopRide(cursor);
    if (file.missing) {
      target.innerHTML = `<div class="sw-line" data-ln="1"><span class="sw-ln">1</span><span class="sw-src tk-c">// not created yet</span></div>`;
      return;
    }
    if (file.htmlVersion !== file.version || file.html === undefined) {
      const lines = file.lines.slice(0, MAX_RENDER_LINES);
      file.html =
        lines.map((line, i) => `<div class="sw-line" data-ln="${i + 1}"><span class="sw-ln">${i + 1}</span><span class="sw-src">${highlight(line) || " "}</span></div>`).join("") +
        (file.lines.length > MAX_RENDER_LINES
          ? `<div class="sw-line"><span class="sw-ln"></span><span class="sw-src tk-c">… ${file.lines.length - MAX_RENDER_LINES} more lines</span></div>`
          : "");
      file.htmlVersion = file.version;
    }
    if (target === this.codeEl || file.lines.length <= MAX_CARD_LINES) {
      target.innerHTML = file.html;
      return;
    }
    // A card: only the first rows (cards are small; the editor in Vertical shows all of it).
    const rows = file.html.split('</div>', MAX_CARD_LINES).join("</div>") + "</div>";
    target.innerHTML = rows + `<div class="sw-line"><span class="sw-ln"></span><span class="sw-src tk-c">… open in Vertical for the rest</span></div>`;
  }

  /** Keep the line the latest agent is working on in view. */
  private scrollToWork(snap: SwarmSnapshot): void {
    let best: SwarmMember | null = null;
    for (const m of snap.members) {
      if (this.freshFocus(m) !== this.activeFile) continue;
      if (!best || m.focus!.at > best.focus!.at) best = m;
    }
    if (!best) return;
    const key = `${this.activeFile}:${best.callsign}:${best.focus!.line}:${best.focus!.at}`;
    if (key === this.scrolledKey) return;
    this.scrolledKey = key;
    const top = CODE_TOP + (Math.max(1, best.focus!.line) - 1) * LINE_H;
    const view = this.scrollerEl;
    if (top < view.scrollTop + 40 || top > view.scrollTop + view.clientHeight - 80) {
      view.scrollTo({ top: Math.max(0, top - view.clientHeight * 0.35), behavior: "smooth" });
    }
  }

  /** Replay an edit: the changed lines type themselves in, the agent's cursor riding along. */
  /**
   * A view just drew a new version of a file: type out the lines that changed since the
   * version it showed before, whatever order the edit message and the file arrived in.
   */
  private typeChanges(path: string, file: FileState, code: HTMLElement, layer: HTMLElement | null, view: HTMLElement): void {
    if (file.missing || file.version < 0) return;
    const before = this.shown.get(path);
    if (before && before.version >= file.version) {
      // Same version redrawn (a re-layout): finish what was still typing, nothing new.
      this.resumeTyping(path, code, layer, view, []);
      return;
    }
    this.shown.set(path, { version: file.version, lines: file.lines });
    const recent = this.recentEdits.get(path);
    const fresh = recent && Date.now() - recent.at < 20000 ? recent : undefined;
    let lines: number[] = [];
    let shift = { from: Infinity, by: 0 };
    if (before) {
      const range = changedRange(before.lines, file.lines);
      if (range) {
        for (let ln = range[0]; ln <= range[1]; ln += 1) lines.push(ln);
        shift = { from: range[0], by: file.lines.length - before.lines.length };
      }
    } else if (fresh) {
      // First time this file is on screen and it was just written: type what the edit says.
      for (let ln = fresh.line; ln <= Math.min(fresh.end, file.lines.length); ln += 1) lines.push(ln);
    }
    const by = fresh?.by ?? this.snapshot?.files[path]?.last_by ?? "?";
    this.resumeTyping(path, code, layer, view, lines, shift, by);
  }

  /** Lines still mid-typing from the last pass (shifted past an insert) plus new ones. */
  private resumeTyping(
    path: string,
    code: HTMLElement,
    layer: HTMLElement | null,
    view: HTMLElement,
    lines: number[],
    shift = { from: Infinity, by: 0 },
    by = this.recentEdits.get(path)?.by ?? "?",
  ): void {
    const now = Date.now();
    const left = (this.typing.get(path) ?? []).filter((t) => t.until > now).map((t) => (t.ln > shift.from ? t.ln + shift.by : t.ln));
    const all = [...new Set([...left, ...lines])].filter((ln) => ln >= 1).sort((x, y) => x - y).slice(0, 400);
    if (!all.length) return;
    this.typeLines(path, by, all, code, layer, view);
  }

  private typeLines(path: string, by: string, lines: number[], code: HTMLElement, layer: HTMLElement | null, view: HTMLElement): void {
    const color = this.colorOf(by);
    const rows: { row: HTMLElement; src: HTMLElement; chars: number }[] = [];
    for (const ln of lines) {
      const row = code.querySelector<HTMLElement>(`[data-ln="${ln}"]`);
      const src = row?.querySelector<HTMLElement>(".sw-src");
      if (row && src) rows.push({ row, src, chars: Math.max(1, (src.textContent ?? "").length) });
    }
    if (!rows.length) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const total = rows.reduce((sum, r) => sum + r.chars, 0);
    const budget = Math.max(TYPE_BUDGET_MS, Math.min(20000, rows.length * 110));
    const perChar = Math.max(1.5, Math.min(28, budget / total));
    let at = 0;
    const plan = rows.map((r) => {
      const dur = reduced ? 0 : Math.max(rows.length > 60 ? 45 : 90, Math.min(1400, r.chars * perChar));
      const item = { ...r, delay: at, dur };
      at += dur + (reduced ? 0 : rows.length > 60 ? 10 : 40);
      return item;
    });
    // Rows wait hidden for their turn; the typer reveals their real letters one by one.
    const started = Date.now();
    this.typing.set(
      path,
      plan.map((item) => ({ ln: Number(item.row.dataset.ln), until: started + item.delay + item.dur })),
    );
    this.typers.get(path)?.cancel();
    if (reduced) {
      for (const { row } of plan) {
        row.style.setProperty("--c", color);
        row.classList.remove("is-new");
      }
      void code.offsetWidth;
      for (const { row } of plan) row.classList.add("is-new");
      return;
    }
    const typer = new Typer(this, path, by, color, plan, code, layer ?? this.cursorsEl, view, at);
    this.typers.set(path, typer);
    typer.start();
    if (layer) {
      const card = this.cards.get(path);
      if (card) card.scrollLockUntil = Date.now() + at + 800;
    }
  }

  /** Every typer is driven from one frame loop: all letter writes first, then all reads. */
  private typers = new Map<string, Typer>();
  private typerFrame: number | null = null;

  /** @internal Typer → Swarm: run the shared frame loop while any typer is active. */
  wakeTypers(): void {
    if (this.typerFrame !== null) return;
    this.typerFrame = requestAnimationFrame(() => {
      this.typerFrame = null;
      const active = [...this.typers.values()];
      for (const t of active) t.write();
      for (const t of active) t.place();
      for (const [path, t] of this.typers) if (t.finished) this.typers.delete(path);
      if (this.typers.size) this.wakeTypers();
    });
  }

  /** @internal Typer → Swarm: take an agent's cursor for a typing run (null if it can't move now). */
  claimCursor(callsign: string, parent: HTMLElement, code: HTMLElement, total: number): { cursor: CursorState; id: number } | null {
    const cursor = this.cursors.get(callsign);
    if (!cursor || this.terminalsOpen) return null;
    this.stopRide(cursor, false);
    cursor.rideCode = code;
    cursor.typingUntil = Date.now() + total + 600;
    const node = cursor.node;
    this.dock(node, parent);
    node.classList.remove("is-parked", "is-away");
    node.classList.add("is-typing");
    const tag = node.querySelector<HTMLElement>(".sw-cursor-tag");
    if (tag) tag.textContent = `${callsign} · typing`;
    return { cursor, id: cursor.replay };
  }

  /** @internal */
  releaseCursor(cursor: CursorState, id: number): void {
    if (cursor.replay === id) this.stopRide(cursor);
  }

  /** @internal */
  tagRoomOf(node: HTMLElement): number {
    return this.tagRoom(node);
  }

  /** End a cursor's typing replay now: cancel its timers and let placeCursors take it back. */
  private stopRide(cursor: CursorState, place = true): void {
    cursor.replay += 1;
    for (const timer of cursor.replayTimers) window.clearTimeout(timer);
    cursor.replayTimers = [];
    cursor.rideCode = null;
    if (!place) return;
    cursor.typingUntil = 0;
    cursor.node.classList.remove("is-typing", "is-tag-left");
    cursor.node.style.transition = "";
    this.placeCursors();
  }

  /** Scrolling and resizing move cursors with the content, instantly and once per frame. */
  private cursorsOnScroll(): void {
    if (this.scrollFrame !== null) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.winEl.classList.add("is-snap");
      this.placeCursors();
      if (this.snapTimer !== null) window.clearTimeout(this.snapTimer);
      this.snapTimer = window.setTimeout(() => {
        this.snapTimer = null;
        this.winEl.classList.remove("is-snap");
      }, 120);
    });
  }

  /** How much room a cursor needs on its right so its name tag stays inside the view. */
  private tagRoom(node: HTMLElement): number {
    const tag = node.querySelector<HTMLElement>(".sw-cursor-tag");
    return Math.max(78, (tag?.offsetWidth ?? 60) + 22);
  }

  /** Move a cursor into another layer without a visible jump. */
  private dock(node: HTMLElement, parent: HTMLElement): void {
    if (node.parentElement === parent) return;
    const was = node.getBoundingClientRect();
    const known = node.parentElement !== null && was.width > 0;
    parent.append(node);
    if (!known) return;
    const p = parent.getBoundingClientRect();
    node.style.transition = "none";
    node.style.transform = `translate(${was.left - p.left}px, ${was.top - p.top}px)`;
    void node.offsetWidth;
    node.style.transition = "";
  }

  /** A DONE stamp on the agent's work and a burst of confetti from its chip. */
  private celebrate(callsign: string | undefined): void {
    if (!callsign || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const color = this.colorOf(callsign);
    let target: HTMLElement | null = null;
    if (this.layout() === "horizontal") {
      for (const card of this.cards.values()) if (card.owner === callsign) target = card.node;
    } else if (!this.scrollerEl.hidden) {
      target = this.scrollerEl.parentElement;
    }
    if (target) {
      const stamp = el("div", { class: "sw-stamp", text: "DONE!" });
      stamp.style.setProperty("--c", color);
      target.append(stamp);
      window.setTimeout(() => stamp.remove(), 1700);
    }
    const chip = this.chipsEl.querySelector<HTMLElement>(`[data-key="${CSS.escape(callsign)}"]`);
    const r = (target ?? chip)?.getBoundingClientRect();
    if (r) this.confetti(r.left + r.width / 2, r.top + Math.min(r.height / 2, 80), 34);
  }

  private confetti(x: number, y: number, count: number): void {
    if (!this.visible || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = this.fxEl.getBoundingClientRect();
    const colors = ["#ff5a36", "#2f5bff", "#ffc928", "#2fd38f", "#ff74c4", "#9a7bff", "#5ec8ff"];
    for (let i = 0; i < count; i += 1) {
      const bit = el("i", { class: `sw-bit${i % 3 === 0 ? " is-round" : ""}` });
      bit.style.background = colors[i % colors.length];
      bit.style.left = `${x - box.left}px`;
      bit.style.top = `${y - box.top}px`;
      this.fxEl.append(bit);
      const angle = Math.random() * Math.PI * 2;
      const speed = 90 + Math.random() * 190;
      const dx = Math.cos(angle) * speed;
      const dy = Math.sin(angle) * speed - 120;
      const spin = (Math.random() - 0.5) * 900;
      bit
        .animate(
          [
            { transform: "translate(-50%, -50%) rotate(0deg) scale(1)", opacity: 1 },
            { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${spin / 2}deg) scale(1)`, opacity: 1, offset: 0.45 },
            { transform: `translate(calc(-50% + ${dx * 1.3}px), calc(-50% + ${dy + 260}px)) rotate(${spin}deg) scale(.6)`, opacity: 0 },
          ],
          { duration: 1100 + Math.random() * 700, easing: "cubic-bezier(.2,.7,.4,1)" },
        )
        .finished.then(() => bit.remove(), () => bit.remove());
    }
  }

  private renderFoot(snap: SwarmSnapshot): void {
    const t = this.ticker;
    if (this.tickerEl.dataset.at !== String(t?.at ?? 0)) {
      this.tickerEl.dataset.at = String(t?.at ?? 0);
      this.tickerEl.innerHTML = t
        ? `${t.by && t.by !== "HUMAN" && t.by !== "ZANI" ? avatar(this.colorOf(t.by), "xs") : ""}<b style="--c:${this.colorOf(t.by)}">${esc(t.by === "HUMAN" ? "You" : t.by)}</b> <span>${esc(t.text)}</span>`
        : `<span>${snap.members.length} agents connected</span>`;
      this.tickerEl.classList.remove("is-new");
      void this.tickerEl.offsetWidth;
      this.tickerEl.classList.add("is-new");
    }
    const word: Record<SwarmSnapshot["run"]["status"], string> = {
      planning: "Planning",
      building: "Building",
      checking: "Checking",
      fixing: "Fixing",
      done: "Done",
      stopped: "Ended",
    };
    const pct = snap.run.tasks_total ? Math.round((snap.run.tasks_done / snap.run.tasks_total) * 100) : 0;
    const html =
      `<span class="sw-pill">${STAT_ICON.round}Round ${Math.max(1, snap.run.round)}</span>` +
      `<span class="sw-pill">${STAT_ICON.tasks}${snap.run.tasks_done}/${snap.run.tasks_total} tasks<span class="sw-progress"><i style="width:${pct}%"></i></span></span>` +
      `<span class="sw-pill">${STAT_ICON.edits}${snap.run.total_edits} edits</span>` +
      `<span class="sw-pill sw-state">${STAT_ICON.state}${word[snap.run.status]}</span>`;
    if (this.statusEl.innerHTML !== html) this.statusEl.innerHTML = html;
  }

  // ============================================================ cursors

  private placeCursors(): void {
    const snap = this.snapshot;
    if (!snap || this.mode !== "live" || !this.visible || this.terminalsOpen) return;
    const win = this.winEl.getBoundingClientRect();
    if (!win.width) return;
    const now = Date.now();
    const seen = new Set<string>();
    for (const m of snap.members) {
      const path = this.freshFocus(m);
      if (m.role === "master" && !path) continue; // the orb is the master
      seen.add(m.callsign);
      let cursor = this.cursors.get(m.callsign);
      if (!cursor) {
        const node = el("div", { class: "sw-cursor", html: `${CURSOR_SVG}<span class="sw-cursor-tag"></span>` });
        this.cursorsEl.append(node);
        cursor = { node, path: null, visitUntil: 0, placed: false, typingUntil: 0, replay: 0, replayTimers: [], rideCode: null };
        this.cursors.set(m.callsign, cursor);
      }
      if (path !== cursor.path) {
        cursor.path = path;
        if (path) {
          cursor.visitUntil = now + VISIT_MS;
          const target = path;
          window.setTimeout(() => this.click(target, m.color), VISIT_MS * 0.7);
          window.setTimeout(() => this.placeCursors(), VISIT_MS + 30);
        }
      }
      const node = cursor.node;
      node.style.setProperty("--c", m.color);
      node.style.setProperty("--ink", inkOn(m.color));
      if (now < cursor.typingUntil) continue; // a typing replay is driving it
      const card =
        this.layout() === "horizontal" && m.role !== "master" && path && now >= cursor.visitUntil ? this.cards.get(path) : undefined;
      if (card) {
        // Inside its own card: the cursor lives in the card, so it can never wander into another one.
        this.dock(node, card.layer);
        cursor.placed = true;
        node.classList.remove("is-parked", "is-away");
        const action = m.focus ? ACTION_WORD[m.focus.action] ?? "" : "";
        const tag = node.querySelector<HTMLElement>(".sw-cursor-tag")!;
        const label = `${m.callsign}${action ? ` · ${action}` : ""}`;
        if (tag.textContent !== label) tag.textContent = label;
        node.style.transform = this.cardSpot(card, m.focus?.line ?? 1, node);
        continue;
      }
      this.dock(node, this.cursorsEl);
      const spot = this.spotFor(m, path, now < cursor.visitUntil, win);
      node.classList.toggle("is-parked", spot.mode === "park");
      node.classList.toggle("is-away", spot.mode === "tree" && now >= cursor.visitUntil);
      const action = m.focus && path ? ACTION_WORD[m.focus.action] ?? "" : "";
      const tag = node.querySelector<HTMLElement>(".sw-cursor-tag")!;
      const label = `${m.callsign}${spot.mode === "code" && action ? ` · ${action}` : ""}`;
      if (tag.textContent !== label) tag.textContent = label;
      if (!cursor.placed) {
        // New cursors fly out of the orb.
        const orb = this.orb.element.getBoundingClientRect();
        node.style.transition = "none";
        node.style.transform = `translate(${orb.left + orb.width / 2 - win.left}px, ${orb.top + orb.height / 2 - win.top}px) scale(.4)`;
        node.style.opacity = "0";
        void node.offsetWidth;
        node.style.transition = "";
        node.style.opacity = "";
        cursor.placed = true;
      }
      node.style.transform = `translate(${spot.x}px, ${spot.y}px)`;
    }
    for (const [callsign, cursor] of this.cursors) {
      if (seen.has(callsign)) continue;
      cursor.node.remove();
      this.cursors.delete(callsign);
    }
  }

  private spotFor(
    m: SwarmMember,
    path: string | null,
    visiting: boolean,
    win: DOMRect,
  ): { x: number; y: number; mode: "park" | "tree" | "code" } {
    if (path && !visiting && this.layout() === "vertical" && path === this.activeFile && !this.scrollerEl.hidden) {
      const view = this.scrollerEl.getBoundingClientRect();
      const line = Math.max(1, m.focus?.line ?? 1);
      const src = this.codeEl.querySelector<HTMLElement>(`[data-ln="${line}"] .sw-src`);
      let x = view.left + 64;
      let y = view.top + CODE_TOP + (line - 1) * LINE_H - this.scrollerEl.scrollTop + LINE_H / 2;
      if (src) {
        const r = src.getBoundingClientRect();
        x = r.left + Math.min(r.width, view.width - 160) + 2;
        y = r.top + r.height / 2;
      }
      y = Math.max(view.top + 6, Math.min(view.bottom - 18, y));
      return { x: x - win.left, y: y - win.top - 4, mode: "code" };
    }
    if (path) {
      const row = this.rowFor(path);
      if (row) {
        const tree = this.treeEl.getBoundingClientRect();
        const r = row.getBoundingClientRect();
        const name = row.querySelector<HTMLElement>(".sw-node-name")?.getBoundingClientRect();
        const x = Math.min((name ? name.right : r.left + 60) + 6, tree.right - 26);
        const y = Math.max(tree.top + 4, Math.min(tree.bottom - 18, r.top + r.height / 2));
        return { x: x - win.left, y: y - win.top - 4, mode: "tree" };
      }
    }
    const chip = this.chipsEl.querySelector<HTMLElement>(`[data-key="${CSS.escape(m.callsign)}"]`);
    if (chip) {
      const r = chip.getBoundingClientRect();
      return { x: r.left + r.width / 2 - win.left, y: r.bottom + 6 - win.top, mode: "park" };
    }
    return { x: win.width / 2, y: 40, mode: "park" };
  }

  /** Where a cursor sits inside a card, in the card layer's own coordinates. */
  private cardSpot(card: Card, line: number, node: HTMLElement): string {
    const body = card.code.parentElement as HTMLElement;
    const row = card.code.querySelector<HTMLElement>(`[data-ln="${Math.max(1, line)}"]`);
    const src = row?.querySelector<HTMLElement>(".sw-src");
    let x = 60;
    let y = CODE_TOP + (Math.max(1, line) - 1) * LINE_H + LINE_H / 2;
    if (row && src) {
      x = src.offsetLeft + Math.min(src.offsetWidth, 9999) + 2;
      y = row.offsetTop + row.offsetHeight / 2;
    }
    x = Math.max(body.scrollLeft + 30, Math.min(x, body.scrollLeft + body.clientWidth - this.tagRoom(node)));
    return `translate(${x.toFixed(1)}px, ${(y - 4).toFixed(1)}px)`;
  }

  /** The tree row for `path`, or its nearest visible folder. */
  private rowFor(path: string): HTMLElement | null {
    const exact = this.treeEl.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`);
    if (exact) return exact;
    const parts = path.split("/");
    for (let i = parts.length - 1; i > 0; i -= 1) {
      const dir = this.treeEl.querySelector<HTMLElement>(`[data-path="${CSS.escape(parts.slice(0, i).join("/"))}"]`);
      if (dir) return dir;
    }
    return null;
  }

  /** A ripple where a cursor "clicks" a file in the tree. */
  private click(path: string, color: string): void {
    const row = this.rowFor(path);
    if (!row || this.mode !== "live") return;
    const win = this.winEl.getBoundingClientRect();
    const tree = this.treeEl.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    const name = row.querySelector<HTMLElement>(".sw-node-name")?.getBoundingClientRect() ?? r;
    const ripple = el("i", { class: "sw-ripple" });
    ripple.style.setProperty("--c", color);
    ripple.style.left = `${Math.min(name.right + 6, tree.right - 26) - win.left}px`;
    ripple.style.top = `${r.top + r.height / 2 - win.top}px`;
    this.cursorsEl.append(ripple);
    window.setTimeout(() => ripple.remove(), 700);
    row.style.setProperty("--c", color);
    row.classList.remove("is-picked");
    void row.offsetWidth;
    row.classList.add("is-picked");
  }
}


type TypeItem = { row: HTMLElement; src: HTMLElement; chars: number; delay: number; dur: number };

/**
 * Types a plan of rows letter by letter on one clock, with the agent's cursor tip always
 * right after the last letter shown (it follows wrapped lines too).
 */
class Typer {
  finished = false;
  private t0 = 0;
  private index = -1;
  private texts: { node: Text; full: string }[] = [];
  private shownChars = -1;
  private claim: { cursor: CursorState; id: number } | null = null;
  private glided = false;
  private safety = 0;

  constructor(
    private readonly swarm: Swarm,
    readonly path: string,
    private readonly by: string,
    private readonly color: string,
    private readonly plan: TypeItem[],
    readonly code: HTMLElement,
    private readonly parent: HTMLElement,
    private readonly view: HTMLElement,
    private readonly total: number,
  ) {}

  start(): void {
    for (const { row } of this.plan) {
      row.classList.remove("is-typing", "is-new");
      row.style.setProperty("--c", this.color);
    }
    void this.code.offsetWidth; // restart the highlight swipe on rows typed before
    for (const item of this.plan) {
      item.row.classList.add("is-pending", "is-new");
      item.src.style.setProperty("--delay", `${item.delay}ms`);
      item.src.style.setProperty("--dur", `${item.dur}ms`);
    }
    this.claim = this.swarm.claimCursor(this.by, this.parent, this.code, this.total);
    this.t0 = performance.now() + 180; // a short glide to the first line before the first letter
    // A hidden window gets no frames: make sure everything shows up in the end anyway.
    this.safety = window.setTimeout(() => this.cancel(), this.total + 2500);
    this.swarm.wakeTypers();
  }

  /** Stop now and show every row whole. */
  cancel(): void {
    if (this.finished) return;
    this.restoreCurrent();
    for (const { row } of this.plan) row.classList.remove("is-pending", "is-typing");
    this.end();
  }

  private end(): void {
    this.finished = true;
    window.clearTimeout(this.safety);
    if (this.claim) this.swarm.releaseCursor(this.claim.cursor, this.claim.id);
    this.claim = null;
  }

  private restoreCurrent(): void {
    for (const t of this.texts) t.node.data = t.full;
    this.texts = [];
    const item = this.plan[this.index];
    if (item) item.row.classList.remove("is-typing");
  }

  /** Phase 1 (writes): reveal letters up to the clock. */
  write(): void {
    if (this.finished) return;
    const t = performance.now() - this.t0;
    let i = this.index < 0 ? 0 : this.index;
    while (i < this.plan.length && t >= this.plan[i].delay + this.plan[i].dur) i += 1;
    if (i >= this.plan.length) {
      this.restoreCurrent();
      for (const { row } of this.plan) row.classList.remove("is-pending");
      this.end();
      return;
    }
    if (!this.plan[i].row.isConnected) {
      this.cancel();
      return;
    }
    if (i !== this.index) {
      // Finish rows we passed, then take the next one apart into its text nodes.
      this.restoreCurrent();
      for (let k = Math.max(0, this.index); k < i; k += 1) this.plan[k].row.classList.remove("is-pending");
      this.index = i;
      const item = this.plan[i];
      const walker = document.createTreeWalker(item.src, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
        this.texts.push({ node, full: node.data });
        node.data = "";
      }
      item.row.classList.remove("is-pending");
      item.row.classList.add("is-typing");
      this.shownChars = 0;
    }
    const item = this.plan[i];
    const total = this.texts.reduce((n, x) => n + x.full.length, 0);
    const want = t <= item.delay ? 0 : Math.min(total, Math.ceil((total * (t - item.delay)) / item.dur));
    if (want === this.shownChars) return;
    let left = want;
    for (const x of this.texts) {
      const take = Math.max(0, Math.min(x.full.length, left));
      if (x.node.data.length !== take) x.node.data = x.full.slice(0, take);
      left -= take;
    }
    this.shownChars = want;
  }

  /** Phase 2 (reads, then the cursor): put the cursor tip right after the last letter. */
  place(): void {
    if (this.finished || !this.claim || this.index < 0) return;
    const { cursor, id } = this.claim;
    if (cursor.replay !== id) {
      this.claim = null; // someone else took the cursor
      return;
    }
    const item = this.plan[this.index];
    let caret = this.caret(item);
    if (!caret) return;
    // Keep the line being typed in view.
    const v = this.view.getBoundingClientRect();
    if (caret.y > v.bottom - 28 || caret.y < v.top + 8) {
      this.view.scrollTop += caret.y > v.bottom - 28 ? caret.y - (v.bottom - 28) + 40 : caret.y - (v.top + 8) - 40;
      caret = this.caret(item);
      if (!caret) return;
    }
    const p = this.parent.getBoundingClientRect();
    const node = cursor.node;
    node.classList.toggle("is-tag-left", caret.x > v.right - this.swarm.tagRoomOf(node));
    node.style.transition = this.glided ? "none" : "transform 180ms ease-out";
    this.glided = true;
    node.style.transform = `translate(${(caret.x - p.left).toFixed(1)}px, ${(caret.y - p.top - 4).toFixed(1)}px)`;
  }

  private caret(item: TypeItem): { x: number; y: number } | null {
    // The last visible letter, or the start of the line before the first one.
    for (let k = this.texts.length - 1; k >= 0; k -= 1) {
      const node = this.texts[k].node;
      if (!node.data.length) continue;
      const range = document.createRange();
      range.setStart(node, node.data.length - 1);
      range.setEnd(node, node.data.length);
      const rects = range.getClientRects();
      const r = rects[rects.length - 1];
      if (r) return { x: r.right, y: r.top + r.height / 2 };
    }
    const r = item.src.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { x: r.left, y: r.top + Math.min(r.height, 22) / 2 };
  }
}
