import { api, swarmApi, type Agent, type Session, type SwarmMode, type Settings, type Workspace, type WorkspaceFolder } from "./api";
import { AgentList } from "./components/agent-list";
import { fillWorkspaceAvatar } from "./components/avatar";
import { CommandPalette, type PaletteItem } from "./components/command-palette";
import { FormDialog } from "./components/dialog";
import { GuildRail } from "./components/guild-rail";
import { Frequency } from "./components/frequency";
import { Swarm, type AgentConsole } from "./components/swarm";
import { FrequencyWaves } from "./frequency-waves";
import {
  MissionControl,
  type MCModel,
  type MCPane,
  type MCStatus,
  type MCWorkspace,
} from "./components/mission-control";
import { PaneAgentDialog } from "./components/pane-agent-dialog";
import { SettingsDialog } from "./components/settings-dialog";
import { Toaster } from "./components/toast";
import { WorkspaceDialog, type WorkspaceConfig } from "./components/workspace-dialog";
import { SwarmWorkspaceDialog } from "./components/swarm-workspace-dialog";
import {
  WorkspaceEditDialog,
  type WorkspaceEditConfig,
} from "./components/workspace-edit-dialog";
import { WorkspaceList } from "./components/workspace-list";
import { el } from "./dom";
import {
  basename,
  copyText,
  layoutShort,
  messageOf,
  shortenPath,
  shortcutLabel,
} from "./format";
import { icons } from "./icons";
import { loadNativePrefs, native, nativeInfo, openExternalUrl, pickNativeFolder } from "./platform";
import { installShortcuts } from "./shortcuts";
import {
  createStore,
  type Connection,
  type PaneSession,
  type State,
} from "./state";
import { SessionTerminal } from "./terminal";
import {
  THEMES,
  THEME_FAMILIES,
  UI_THEMES,
  applyPreferences,
  getThemeSpec,
  loadPreferences,
  normalizePreferences,
  savePreferences,
  type SurfaceStyle,
  type UIPreferences,
} from "./themes";

const LS_AGENT = "zani.agent";
const LS_WORKSPACE = "zani.workspace";
const LS_CWDS = "zani.cwds";
const LS_SIDEBAR_WIDTH = "zani.sidebar.width";
const LS_SIDEBAR_COLLAPSED = "zani.sidebar.collapsed";
const MAX_RECENT_CWDS = 6;
const SIDEBAR_DEFAULT = 248;
const SIDEBAR_RAIL = 0;
const SIDEBAR_EXPANDED_MIN = 196;
const SIDEBAR_MAX = 380;

type PaneRuntime = {
  index: number;
  agentId: string;
  container: HTMLElement;
  terminal: SessionTerminal | null;
  session: PaneSession | null;
  starting: boolean;
  error?: string;
};

type WorkspaceRuntime = {
  workspace: Workspace;
  grid: HTMLElement;
  panes: PaneRuntime[];
  starting: boolean;
  maximizedPane: number | null;
  colWeights: number[];
  rowWeights: number[];
};

const SHELL = `
<div class="shell" id="shell">
  <nav class="guild-rail" id="guild-rail" aria-label="Workspaces and folders rail">
    <button class="guild-item guild-brand" id="rail-brand" type="button" data-rail-label="Zani Harness — toggle drawer" aria-label="Toggle workspace drawer">
      <img src="/logo.png" alt="" />
      <span class="guild-channel-tag" id="brand-tag">v2</span>
    </button>
    <div class="guild-sep"></div>
    <div class="guild-scroll" id="guild-rail-items"></div>
    <button class="guild-item guild-action" id="rail-new-ws" type="button" data-rail-label="New workspace (${shortcutLabel("Cmd+↵")})" aria-label="New workspace">${icons.plus}</button>
    <div class="guild-rail-foot">
      <button class="guild-item guild-util project-switch" id="project-switch" type="button" data-rail-label="Switch project folder" aria-label="Switch project folder">${icons.folder}</button>
      <button class="guild-item guild-util" id="rail-palette" type="button" data-rail-label="Command palette (Ctrl+Shift+K)" aria-label="Command palette">${icons.search}</button>
      <button class="guild-item guild-util" id="rail-settings" type="button" data-rail-label="Appearance & Settings (Ctrl+,)" aria-label="Themes and Settings">${icons.settings}</button>
      <button class="guild-item guild-util" id="shortcuts-btn" type="button" data-rail-label="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">${icons.keyboard}</button>
    </div>
  </nav>

  <aside class="sidebar channel-drawer" id="sidebar">
    <header class="drawer-head">
      <button class="project-chip" id="project-chip" type="button" title="Copy project path" data-rail-label="Project">
        <span class="project-icon">${icons.folder}</span>
        <span class="project-path" id="project-path">Loading project…</span>
        <span class="project-copy">${icons.copy}</span>
      </button>
      <button class="sidebar-toggle" id="sidebar-toggle" type="button" title="Collapse drawer" aria-label="Collapse drawer" aria-expanded="true">
        ${icons.chevronLeft}
      </button>
    </header>

    <div class="section-row">
      <span class="section-title" title="Drag a workspace onto another or onto a folder in the rail">Workspaces <span class="agent-count" id="workspace-count"></span></span>
      <button class="icon-btn" id="new-workspace-folder" type="button" title="New workspace folder" aria-label="New workspace folder">${icons.folder}</button>
      <button class="icon-btn" id="new-workspace" type="button" title="New workspace" aria-label="New workspace">${icons.plus}</button>
    </div>
    <div class="workspace-list" id="workspace-list"></div>

    <div class="section-row">
      <span class="section-title">Agents <span class="agent-count" id="agent-count"></span></span>
      <button class="icon-btn" id="add-agent" type="button" title="Add agent" aria-label="Add agent">${icons.plus}</button>
    </div>
    <div class="agent-list" id="agent-list"></div>

    <div class="sidebar-resizer" id="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="Resize drawer" aria-valuemin="${SIDEBAR_RAIL}" aria-valuemax="${SIDEBAR_MAX}" aria-valuenow="${SIDEBAR_DEFAULT}" tabindex="0" title="Drag to resize drawer"></div>
  </aside>

  <main class="main">
    <button class="zen-exit-pill" id="zen-exit-btn" type="button" title="Exit Zen mode (Ctrl+Shift+Z)">
      ${icons.minimize}<span>Exit Zen</span>
    </button>

    <div class="mobile-bar">
      <button class="icon-btn" id="menu-btn" type="button" aria-label="Open sidebar">${icons.menu}</button>
      <span class="mobile-title">Zani Harness</span>
      <button class="icon-btn" id="mobile-new-workspace" type="button" aria-label="New workspace">${icons.plus}</button>
    </div>

    <div class="workspace-bar" id="workspace-bar" hidden>
      <div class="workspace-heading">
        <button class="icon-btn drawer-open-btn" id="drawer-open-btn" type="button" title="Show workspace drawer" aria-label="Show workspace drawer">${icons.chevronRight}</button>
        <div class="workspace-avatar workspace-bar-avatar" id="workspace-avatar"></div>
        <strong id="workspace-name"></strong>
        <button class="workspace-meta-pill" id="workspace-meta" type="button" title="Edit workspace layout & agents"></button>
        <button class="workspace-cwd" id="workspace-cwd" type="button" title="Edit workspace folders">
          <span class="workspace-cwd-icon">${icons.folder}</span>
          <span class="workspace-cwd-text" id="workspace-cwd-text"></span>
        </button>
      </div>
      <div class="workspace-actions">
        <button class="btn btn-ghost btn-sm" id="start-all" type="button">${icons.play}<span>Start all</span></button>
        <button class="btn btn-ghost btn-sm" id="stop-all" type="button">${icons.stop}<span>Stop all</span></button>
        <button class="icon-btn bar-icon-btn" id="zen-btn" type="button" title="Toggle Zen mode (Ctrl+Shift+Z)" aria-label="Toggle Zen mode">${icons.zen}</button>
      </div>
    </div>

    <div class="stage" id="stage"></div>

    <section class="empty-state" id="empty-state">
      <div class="hero">
        <div class="hero-copy">
          <p class="kicker">Multi-Agent Terminal Studio</p>
          <h2>Run a grid of agents in <span class="hero-project" id="hero-project">this project</span></h2>
          <p class="hero-sub">Choose 1, 2, 4, 6, or 8 panes, mix CLIs freely, resize pane splits, and switch dark or light themes.</p>
          <div class="hero-actions">
            <button class="btn btn-primary btn-lg" id="hero-new-workspace" type="button">
              ${icons.grid}<span>New workspace</span>
            </button>
            <button class="btn btn-ghost btn-lg" id="hero-add" type="button">
              ${icons.plus}<span>Add agent</span>
            </button>
          </div>
          <div class="hero-templates" id="hero-templates">
            <span class="hero-templates-label">Quick start:</span>
            <button class="template-pill" type="button" data-slots="1">${icons.bolt}<span>1×1 Solo</span></button>
            <button class="template-pill" type="button" data-slots="2">${icons.bolt}<span>2×1 Pair</span></button>
            <button class="template-pill" type="button" data-slots="4">${icons.bolt}<span>2×2 Swarm</span></button>
          </div>
          <dl class="legend">
            <div><dt><kbd>${shortcutLabel("Cmd")}</kbd><kbd>↵</kbd></dt><dd>New workspace</dd></div>
            <div><dt><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>K</kbd></dt><dd>Command palette</dd></div>
            <div><dt><kbd>Ctrl</kbd><kbd>,</kbd></dt><dd>Themes & Settings</dd></div>
            <div><dt><kbd>?</kbd></dt><dd>All shortcuts</dd></div>
          </dl>
        </div>
        <div class="hero-visual">
          <div class="workspace-preview" aria-hidden="true">
            <div class="preview-head">
              <span class="preview-dots"><i></i><i></i><i></i></span>
              <span class="preview-title">workspace · 2×2</span>
            </div>
            <div class="preview-grid">
              <div class="preview-pane"><span class="pip pip--live"></span><span class="preview-agent">cursor</span><em>live</em></div>
              <div class="preview-pane"><span class="pip pip--live"></span><span class="preview-agent">claude</span><em>live</em></div>
              <div class="preview-pane"><span class="pip pip--connecting"></span><span class="preview-agent">codex</span><em>starting</em></div>
              <div class="preview-pane"><span class="pip pip--live"></span><span class="preview-agent">zani</span><em>live</em></div>
            </div>
          </div>
          <div class="hero-theme-bar" id="hero-theme-bar" title="Preview themes live"></div>
        </div>
      </div>
    </section>

    <div class="scrim" id="scrim"></div>
  </main>
</div>
<div class="toasts" id="toasts" aria-live="polite"></div>
`;

function must<T extends Element>(scope: ParentNode, selector: string): T {
  const node = scope.querySelector<T>(selector);
  if (!node) throw new Error(`Missing UI element: ${selector}`);
  return node;
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* storage can be unavailable in private windows */
  }
}

function loadRecentCwds(): string[] {
  try {
    const parsed: unknown = JSON.parse(readStorage(LS_CWDS) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .slice(0, MAX_RECENT_CWDS);
  } catch {
    return [];
  }
}

function loadSidebarWidth(): number {
  if (!readStorage(LS_SIDEBAR_WIDTH).trim()) return SIDEBAR_DEFAULT;
  const value = Number(readStorage(LS_SIDEBAR_WIDTH));
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT;
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_EXPANDED_MIN, value));
}

function buildHelpDialog(): HTMLDialogElement {
  const rows: Array<[string[], string]> = [
    [[shortcutLabel("Cmd"), "↵"], "Create a new workspace"],
    [["Ctrl", "Shift", "K"], "Open command palette"],
    [["Ctrl", ","], "Open Settings"],
    [["Ctrl", "Shift", "Z"], "Toggle Zen mode"],
    [["Ctrl", "Shift", "B"], "Mission Control: board ↔ terminals"],
    [["Ctrl", "Shift", "← →"], "Frequency: tune the dial"],
    [["Ctrl", "Tab"], "Next workspace"],
    [["Ctrl", "Shift", "Tab"], "Previous workspace"],
    [["Alt", "1–9"], "Jump to a workspace"],
    [["?"], "Show this panel"],
    [["Esc"], "Close a dialog"],
  ];
  const close = el("button", { class: "btn btn-primary", text: "Close", attrs: { type: "button" } });
  const dialog = el("dialog", {
    class: "dialog help-dialog",
    attrs: { "aria-labelledby": "help-title" },
    children: [
      el("header", {
        class: "dialog-head",
        children: [
          el("h3", { text: "Keyboard shortcuts", attrs: { id: "help-title" } }),
          el("p", { text: "Everything here works without leaving the terminal." }),
        ],
      }),
      el("dl", {
        class: "shortcut-list",
        children: rows.map(([keys, label]) =>
          el("div", {
            class: "shortcut-row",
            children: [
              el("dt", { children: keys.map((key) => el("kbd", { text: key })) }),
              el("dd", { text: label }),
            ],
          }),
        ),
      }),
      el("div", { class: "dialog-actions", children: [close] }),
    ],
  });
  close.addEventListener("click", () => dialog.close());
  return dialog;
}

class HarnessApp {
  private readonly root: HTMLElement;
  private readonly store = createStore();
  private readonly toaster: Toaster;
  private readonly agentList: AgentList;
  private readonly workspaceList: WorkspaceList;
  private readonly guildRail: GuildRail;
  private workspaceFolders: WorkspaceFolder[] = [];
  private readonly workspaceViews = new Map<string, WorkspaceRuntime>();
  private readonly sessionsByWorkspace = new Map<string, Map<number, PaneSession>>();
  private readonly agentDialog: FormDialog;
  private readonly cwdDialog: FormDialog;
  private readonly confirmDialog: FormDialog;
  private readonly workspaceDialog: WorkspaceDialog;
  private readonly swarmWorkspaceDialog = new SwarmWorkspaceDialog();
  private readonly workspaceEditDialog: WorkspaceEditDialog;
  private readonly paneAgentDialog: PaneAgentDialog;
  private readonly settingsDialog: SettingsDialog;
  private readonly commandPalette: CommandPalette;
  private readonly helpDialog: HTMLDialogElement;
  private readonly mission: MissionControl;
  private readonly frequency: Frequency;
  private readonly waves: FrequencyWaves;
  private readonly swarm: Swarm;
  /** Mission Control: board (true) or a workspace's terminals (false). */
  private boardOpen = true;
  /** Frequency: the station currently in the speaker. */
  private tuned: { workspaceId: string; index: number } | null = null;
  private boardTimer: number | null = null;
  private missionFrame: number | null = null;
  /** Pane the board maximised when opening it, restored on return. */
  private boardMaximized: { workspaceId: string; index: number } | null = null;
  /** session id -> when its output was last on screen (Mission Control badges). */
  private readonly seenAt = new Map<string, number>();

  private readonly shell: HTMLElement;
  private readonly guildRailEl: HTMLElement;
  private readonly sidebar: HTMLElement;
  private readonly sidebarToggle: HTMLButtonElement;
  private readonly drawerOpenBtn: HTMLButtonElement;
  private readonly sidebarResizer: HTMLElement;
  private readonly railTip: HTMLElement;
  private readonly mobileSidebar = window.matchMedia("(max-width: 820px)");
  private readonly brandTag: HTMLElement;
  private readonly projectPath: HTMLElement;
  private readonly projectChip: HTMLButtonElement;
  private readonly projectSwitch: HTMLButtonElement;
  private readonly workspaceCount: HTMLElement;
  private readonly agentCount: HTMLElement;
  private readonly addAgentBtn: HTMLButtonElement;
  private readonly menuBtn: HTMLButtonElement;
  private readonly mobileNewWorkspace: HTMLButtonElement;
  private readonly workspaceBar: HTMLElement;
  private readonly workspaceAvatar: HTMLElement;
  private readonly workspaceName: HTMLElement;
  private readonly workspaceMeta: HTMLElement;
  private readonly workspaceCwd: HTMLButtonElement;
  private readonly workspaceCwdText: HTMLElement;
  private readonly startAllBtn: HTMLButtonElement;
  private readonly stopAllBtn: HTMLButtonElement;
  private readonly zenBtn: HTMLButtonElement;
  private readonly zenExitBtn: HTMLButtonElement;
  private swarmMaximized: { workspaceId: string; index: number } | null = null;
  private readonly stage: HTMLElement;
  private readonly emptyState: HTMLElement;
  private readonly heroProject: HTMLElement;
  private readonly heroThemeBar: HTMLElement;
  private readonly scrim: HTMLElement;

  private prefs: UIPreferences = loadPreferences();
  private readonly busySessions = new Map<string, string>();
  private launching = false;
  private packaged = false;
  private channel = "production";
  private editingAgent: Agent | null = null;
  private recentCwds = loadRecentCwds();
  private sidebarExpandedWidth = loadSidebarWidth();
  private sidebarCollapsed = readStorage(LS_SIDEBAR_COLLAPSED) === "1";
  private sidebarWidth = SIDEBAR_DEFAULT;
  private sidebarDragging = false;
  private sidebarDragStartX = 0;
  private sidebarDragStartWidth = 0;
  private railTipTarget: HTMLElement | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = SHELL;
    applyPreferences(this.prefs);

    this.shell = must<HTMLElement>(root, "#shell");
    this.guildRailEl = must<HTMLElement>(root, "#guild-rail");
    this.sidebar = must<HTMLElement>(root, "#sidebar");
    this.sidebarToggle = must<HTMLButtonElement>(root, "#sidebar-toggle");
    this.drawerOpenBtn = must<HTMLButtonElement>(root, "#drawer-open-btn");
    this.sidebarResizer = must<HTMLElement>(root, "#sidebar-resizer");
    this.railTip = el("div", {
      class: "rail-tip",
      attrs: { role: "tooltip", hidden: true },
    });
    document.body.append(this.railTip);

    this.brandTag = must<HTMLElement>(root, "#brand-tag");
    this.projectPath = must<HTMLElement>(root, "#project-path");
    this.projectChip = must<HTMLButtonElement>(root, "#project-chip");
    this.projectSwitch = must<HTMLButtonElement>(root, "#project-switch");
    this.workspaceCount = must<HTMLElement>(root, "#workspace-count");
    this.agentCount = must<HTMLElement>(root, "#agent-count");
    this.addAgentBtn = must<HTMLButtonElement>(root, "#add-agent");
    this.menuBtn = must<HTMLButtonElement>(root, "#menu-btn");
    this.mobileNewWorkspace = must<HTMLButtonElement>(root, "#mobile-new-workspace");
    this.workspaceBar = must<HTMLElement>(root, "#workspace-bar");
    this.workspaceAvatar = must<HTMLElement>(root, "#workspace-avatar");
    this.workspaceName = must<HTMLElement>(root, "#workspace-name");
    this.workspaceMeta = must<HTMLElement>(root, "#workspace-meta");
    this.workspaceCwd = must<HTMLButtonElement>(root, "#workspace-cwd");
    this.workspaceCwdText = must<HTMLElement>(root, "#workspace-cwd-text");
    this.startAllBtn = must<HTMLButtonElement>(root, "#start-all");
    this.stopAllBtn = must<HTMLButtonElement>(root, "#stop-all");
    this.zenBtn = must<HTMLButtonElement>(root, "#zen-btn");
    this.zenExitBtn = must<HTMLButtonElement>(root, "#zen-exit-btn");
    this.stage = must<HTMLElement>(root, "#stage");
    this.waves = new FrequencyWaves(this.stage);
    this.waves.setMergeThresholdPercent(this.prefs.frequencyMergeThreshold);
    this.emptyState = must<HTMLElement>(root, "#empty-state");
    this.heroProject = must<HTMLElement>(root, "#hero-project");
    this.heroThemeBar = must<HTMLElement>(root, "#hero-theme-bar");
    this.scrim = must<HTMLElement>(root, "#scrim");

    this.toaster = new Toaster(must<HTMLElement>(root, "#toasts"));
    this.agentList = new AgentList(must<HTMLElement>(root, "#agent-list"), {
      onSelect: (agent) => this.selectAgent(agent),
      onLaunch: (agent) => void this.quickWorkspace(agent),
      onEdit: (agent) => this.openEditAgent(agent),
      onRemove: (agent) => void this.removeAgent(agent),
      onAdd: () => this.openAddAgent(),
    });
    this.workspaceList = new WorkspaceList(must<HTMLElement>(root, "#workspace-list"), {
      onOpen: (workspace) => this.openWorkspace(workspace.id),
      onEdit: (workspace) => this.openEditWorkspace(workspace),
      onDelete: (workspace) => void this.deleteWorkspace(workspace),
      onAdd: () => void this.openWorkspaceDialog(),
      onAddFolder: () => void this.createWorkspaceFolder(),
      onRenameFolder: (folder) => void this.renameWorkspaceFolder(folder),
      onDeleteFolder: (folder) => void this.deleteWorkspaceFolder(folder),
      onDropOnWorkspace: (sourceId, targetId) => void this.handleDropOnWorkspace(sourceId, targetId),
      onDropOnFolder: (sourceId, folderId) => void this.handleDropOnFolder(sourceId, folderId),
      onDropToRoot: (sourceId) => void this.handleDropToRoot(sourceId),
    });
    this.guildRail = new GuildRail(must<HTMLElement>(root, "#guild-rail-items"), {
      onOpenWorkspace: (workspace) => this.openWorkspace(workspace.id),
      onSelectFolder: (folder) => this.focusFolderFromRail(folder),
      onDropOnWorkspace: (sourceId, targetId) => void this.handleDropOnWorkspace(sourceId, targetId),
      onDropOnFolder: (sourceId, folderId) => void this.handleDropOnFolder(sourceId, folderId),
    });

    this.agentDialog = new FormDialog({
      title: "Add agent",
      description: "A display name and a command that is already on your PATH.",
      submitLabel: "Add agent",
      fields: [
        { name: "name", label: "Name", placeholder: "Claude", required: true, autocomplete: "off" },
        {
          name: "command",
          label: "Command",
          placeholder: "claude",
          required: true,
          autocomplete: "off",
          spellcheck: false,
        },
        {
          name: "logo_path",
          label: "Logo path or URL",
          placeholder: "Optional local image or https://…",
          autocomplete: "off",
          spellcheck: false,
        },
      ],
    });
    this.cwdDialog = new FormDialog({
      title: "Workspace directory",
      description: "All panes in this workspace launch in the folder you enter.",
      submitLabel: "Use directory",
      fields: [
        {
          name: "cwd",
          label: "Directory",
          placeholder: "/path/to/project",
          required: true,
          autocomplete: "off",
          spellcheck: false,
          datalist: [],
        },
      ],
    });
    this.confirmDialog = new FormDialog({
      title: "Confirm",
      submitLabel: "Confirm",
      danger: true,
      fields: [],
    });
    this.workspaceDialog = new WorkspaceDialog();
    this.workspaceEditDialog = new WorkspaceEditDialog();
    this.paneAgentDialog = new PaneAgentDialog();
    this.paneAgentDialog.onSelect(async (workspace, paneIndex, agentId) => {
      await this.changePaneAgent(workspace, paneIndex, agentId);
    });
    this.paneAgentDialog.onEditWorkspace((workspace) => {
      this.openEditWorkspace(workspace);
    });
    this.settingsDialog = new SettingsDialog(this.prefs, {
      onPrefsChange: (next) => this.updatePreferences(next),
      onCwdModeChange: (globalCwd) => this.setCwdMode(globalCwd),
      onResetLayouts: () => this.resetAllGridSplits(),
    });
    this.commandPalette = new CommandPalette();
    this.helpDialog = buildHelpDialog();
    this.mission = new MissionControl({
      onShowBoard: () => this.setBoardOpen(true),
      onOpenWorkspace: (id) => {
        this.setBoardOpen(false);
        this.openWorkspace(id);
      },
      onOpenPane: (id, index) => this.openPaneFromBoard(id, index),
      onStartPane: (id, index) => this.startPaneFromBoard(id, index),
      onStartWorkspace: (id) => {
        const workspace = this.store.get().workspaces.find((item) => item.id === id);
        if (workspace) void this.startWorkspace(workspace);
      },
      onStopWorkspace: (id) => void this.confirmStopFromBoard(id),
      onStopPane: (id, index) => {
        const runtime = this.workspaceViews.get(id);
        if (runtime) this.stopPane(runtime, index);
      },
      onRestartPane: (id, index) => {
        const runtime = this.workspaceViews.get(id);
        if (runtime) void this.restartPane(runtime, index);
      },
      onNewWorkspace: () => void this.openWorkspaceDialog(),
      onPalette: () => this.openCommandPalette(),
      onSettings: () => this.openSettings(),
    });
    this.frequency = new Frequency({
      onTune: (id, index) => this.tuneTo(id, index),
      onTuneBy: (delta) => this.tuneBy(delta),
      onPower: () => this.powerTuned(),
      onEditBand: (id) => {
        const workspace = this.store.get().workspaces.find((item) => item.id === id);
        if (workspace) this.openEditWorkspace(workspace);
      },
      onNewWorkspace: () => void this.openWorkspaceDialog(),
      onPalette: () => this.openCommandPalette(),
      onSettings: () => this.openSettings(),
      onZen: () => this.toggleZenMode(),
      onScan: () => this.scanStations(),
      onSeek: () => this.onSeek(),
      onAlert: () => this.waves.alert(),
    });
    this.waves.setMeterSink((value) => this.frequency.setVu(value));
    this.swarm = new Swarm({
      onSelectWorkspace: (id) => this.openWorkspace(id),
      onLaunch: (id, goal, masterPane, check, auto, mode) => this.launchSwarm(id, goal, masterPane, check, auto, mode),
      onStop: (id) => void this.endSwarm(id),
      onTerminals: (open) => {
        if (!open) this.restoreSwarmPane();
        this.refitActiveTerminals();
      },
      onOpenAgent: (id, index) => this.openSwarmAgent(id, index),
      onNewWorkspace: () => this.openSwarmWorkspaceDialog(),
      onPalette: () => this.openCommandPalette(),
      onSettings: () => this.openSettings(),
      onExitZen: () => {
        if (this.prefs.zenMode) this.toggleZenMode();
      },
      onWorkspaceChanged: (workspace) => this.adoptWorkspace(workspace),
      onRestartAgent: (id, index) => void this.restartSwarmAgent(id, index),
      onEditWorkspace: (id) => this.openSwarmWorkspaceDialog(id),
      onAgentConsole: (id, index, host) => this.openAgentConsole(id, index, host),
    });
    const main = must<HTMLElement>(root, ".main");
    main.prepend(this.mission.bar);
    this.stage.after(this.mission.board);
    this.mission.bar.after(this.mission.dock);
    main.prepend(this.frequency.face);
    this.stage.after(this.frequency.ticker);
    main.prepend(this.swarm.bar);
    this.stage.after(this.swarm.view);
    document.body.append(
      this.agentDialog.element,
      this.cwdDialog.element,
      this.confirmDialog.element,
      this.workspaceDialog.dialog,
      this.workspaceEditDialog.dialog,
      this.paneAgentDialog.dialog,
      this.settingsDialog.dialog,
      this.commandPalette.dialog,
      this.helpDialog,
    );

    this.projectSwitch.hidden = !native;
    this.brandTag.textContent = native ? "desktop" : "local";
    this.renderHeroThemes();
    this.syncZenUI();
    this.bindEvents();
    this.bindSidebar();
    this.renderSidebar();
    this.agentDialog.onSubmit((values) => this.saveAgent(values));
    this.cwdDialog.onSubmit(async (values) => {
      if (!values.cwd) {
        this.cwdDialog.setError("Enter a directory.");
        return false;
      }
      return true;
    });
    this.confirmDialog.onSubmit(async () => true);
    this.workspaceDialog.onSubmit(async (config) => this.saveWorkspace(config));
    this.workspaceEditDialog.onSubmit(async (workspace, config) =>
      this.saveEditedWorkspace(workspace, config),
    );
    must<HTMLButtonElement>(root, "#new-workspace-folder").addEventListener("click", () => void this.createWorkspaceFolder());

    this.store.subscribe((state) => this.render(state));
    this.render(this.store.get());
    this.syncUiTheme();
    installShortcuts({
      launch: () => void this.openWorkspaceDialog(),
      cycle: (delta) => this.cycleWorkspace(delta),
      jump: (index) => this.jumpWorkspace(index),
      help: () => this.openHelp(),
      palette: () => this.openCommandPalette(),
      settings: () => this.openSettings(),
      zen: () => this.toggleZenMode(),
      board: () => {
        if (this.isMission()) this.setBoardOpen(!this.boardOpen);
        if (this.isSwarm()) this.swarm.setTerminals(!this.swarm.terminals);
      },
      find: () => {
        if (!this.isMission() || !this.boardOpen) return false;
        this.mission.focusSearch();
        return true;
      },
      tune: (delta) => {
        if (this.isFrequency()) this.tuneBy(delta);
      },
      scan: () => {
        if (this.isFrequency()) this.scanStations();
      },
    });

    document.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest<HTMLAnchorElement>("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";
      if (/^https?:\/\//i.test(href)) {
        event.preventDefault();
        void openExternalUrl(href);
      }
    });
  }

  start(): void {
    void this.hydrate();
  }

  private async hydrate(): Promise<void> {
    const [info, nativePrefs] = await Promise.all([nativeInfo(), loadNativePrefs()]);
    if (nativePrefs) {
      this.prefs = normalizePreferences(nativePrefs);
      applyPreferences(this.prefs);
      this.syncZenUI();
      this.renderHeroThemes();
      this.settingsDialog.syncExternal(this.prefs, this.store.get().settings.global_cwd);
      this.syncUiTheme();
    }
    this.packaged = info?.packaged ?? false;
    this.channel = info?.channel || "production";
    this.brandTag.textContent =
      this.channel !== "production" ? this.channel : native ? "desktop" : "local";

    let settings: Settings;
    let allAgents: Agent[];
    let workspaces: Workspace[];
    let folders: WorkspaceFolder[];
    let sessions: Session[];
    try {
      [settings, allAgents, workspaces, folders, sessions] = await Promise.all([
        api.settings(),
        api.agents(),
        api.workspaces(),
        api.workspaceFolders(),
        api.sessions().catch((err: unknown) => {
          this.toaster.show(`Could not restore sessions: ${messageOf(err)}`, "error");
          return [] as Session[];
        }),
      ]);
    } catch (err) {
      this.store.set({ booted: true });
      this.toaster.show(`Cannot reach the Zani server: ${messageOf(err)}`, "error");
      return;
    }

    workspaces = workspaces.map((workspace) => ({
      ...workspace,
      pane_cwds: workspace.pane_cwds ?? [],
      icon: workspace.icon || "▦",
      folder_id: workspace.folder_id || "",
    }));
    this.workspaceFolders = folders;
    this.syncSessions(sessions);
    const agents = this.visibleAgents(allAgents);
    const savedAgent = readStorage(LS_AGENT);
    const selected =
      agents.find((agent) => agent.id === savedAgent)?.id ?? agents[0]?.id ?? null;
    const savedWorkspace = readStorage(LS_WORKSPACE);
    const active =
      workspaces.find((workspace) => workspace.id === savedWorkspace)?.id ??
      workspaces[0]?.id ??
      null;

    this.store.set({
      settings,
      agents: allAgents,
      workspaces,
      activeWorkspaceId: active,
      selectedAgentId: selected,
      booted: true,
    });
    if (selected) writeStorage(LS_AGENT, selected);
    if (active) {
      writeStorage(LS_WORKSPACE, active);
      this.openWorkspace(active, { keepBoard: true });
    }
    this.syncUiTheme();
  }

  private bindEvents(): void {
    for (const button of [
      this.mobileNewWorkspace,
      must<HTMLButtonElement>(this.root, "#new-workspace"),
      must<HTMLButtonElement>(this.root, "#hero-new-workspace"),
      must<HTMLButtonElement>(this.root, "#rail-new-ws"),
    ]) {
      button.addEventListener("click", () => void this.openWorkspaceDialog());
    }
    must<HTMLButtonElement>(this.root, "#rail-brand").addEventListener("click", () =>
      this.toggleSidebar(),
    );
    this.drawerOpenBtn.addEventListener("click", () => this.toggleSidebar());
    for (const button of [
      this.addAgentBtn,
      must<HTMLButtonElement>(this.root, "#hero-add"),
    ]) {
      button.addEventListener("click", () => this.openAddAgent());
    }
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>(".template-pill")) {
      btn.addEventListener("click", () => {
        const slots = Number(btn.dataset.slots || 4);
        this.openWorkspaceDialog(slots);
      });
    }
    this.startAllBtn.addEventListener("click", () => {
      const workspace = this.activeWorkspace();
      if (workspace) void this.startWorkspace(workspace);
    });
    this.stopAllBtn.addEventListener("click", () => {
      const workspace = this.activeWorkspace();
      if (workspace) this.stopWorkspace(workspace);
    });
    this.workspaceMeta.addEventListener("click", () => {
      const workspace = this.activeWorkspace();
      if (workspace) this.openEditWorkspace(workspace);
    });
    must<HTMLButtonElement>(this.root, "#rail-settings").addEventListener("click", () =>
      this.openSettings(),
    );
    must<HTMLButtonElement>(this.root, "#rail-palette").addEventListener("click", () =>
      this.openCommandPalette(),
    );
    this.zenBtn.addEventListener("click", () => this.toggleZenMode());
    this.zenExitBtn.addEventListener("click", () => this.toggleZenMode());
    this.projectChip.addEventListener("click", () => void this.copyProjectPath());
    must<HTMLButtonElement>(this.root, "#shortcuts-btn").addEventListener("click", () =>
      this.openHelp(),
    );
    this.menuBtn.addEventListener("click", () => document.body.classList.toggle("nav-open"));
    this.scrim.addEventListener("click", () => document.body.classList.remove("nav-open"));
    this.projectSwitch.addEventListener("click", () => {
      void native?.openProject();
    });
    this.workspaceCwd.addEventListener("click", () => {
      const workspace = this.activeWorkspace();
      if (workspace) void this.editWorkspaceCwd(workspace);
    });
  }

  private bindSidebar(): void {
    this.sidebarToggle.addEventListener("click", () => this.toggleSidebar());
    this.sidebarResizer.addEventListener("pointerdown", (event) =>
      this.startSidebarDrag(event),
    );
    this.sidebarResizer.addEventListener("pointermove", (event) =>
      this.moveSidebarDrag(event),
    );
    this.sidebarResizer.addEventListener("pointerup", (event) =>
      this.endSidebarDrag(event),
    );
    this.sidebarResizer.addEventListener("pointercancel", (event) =>
      this.endSidebarDrag(event),
    );
    this.sidebarResizer.addEventListener("dblclick", () => this.toggleSidebar());
    this.sidebarResizer.addEventListener("keydown", (event) =>
      this.resizeSidebarWithKeyboard(event),
    );
    for (const host of [this.sidebar, this.guildRailEl]) {
      host.addEventListener("pointerover", (event) => {
        const target = this.railTipTargetFor(event);
        if (target) this.showRailTip(target);
      });
      host.addEventListener("pointerout", (event) => {
        const target = this.railTipTargetFor(event);
        if (!target) return;
        const related = event.relatedTarget;
        if (related instanceof Node && target.contains(related)) return;
        this.hideRailTip();
      });
      host.addEventListener("focusin", (event) => {
        const target = this.railTipTargetFor(event);
        if (target) this.showRailTip(target);
      });
      host.addEventListener("focusout", (event) => {
        const target = this.railTipTargetFor(event);
        if (!target) return;
        const related = event.relatedTarget;
        if (related instanceof Node && target.contains(related)) return;
        this.hideRailTip();
      });
      host.addEventListener("scroll", () => this.hideRailTip(), true);
    }
    window.addEventListener("blur", () => this.hideRailTip());
    this.mobileSidebar.addEventListener("change", () => {
      this.hideRailTip();
      this.renderSidebar();
    });
  }

  private renderSidebar(): void {
    const width = this.mobileSidebar.matches
      ? this.sidebarExpandedWidth
      : this.sidebarCollapsed
        ? SIDEBAR_RAIL
        : this.sidebarExpandedWidth;
    this.applySidebarWidth(width);
  }

  private applySidebarWidth(width: number): void {
    const clamped = Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_RAIL, Math.round(width)));
    const rail = !this.mobileSidebar.matches && clamped < SIDEBAR_EXPANDED_MIN;
    const effective = rail ? 0 : clamped;
    this.sidebarWidth = effective;
    document.documentElement.style.setProperty("--sidebar-width", `${effective}px`);
    this.sidebar.classList.toggle("is-collapsed", rail);
    this.shell.classList.toggle("is-drawer-collapsed", rail);
    this.drawerOpenBtn.hidden = !rail;
    this.sidebarResizer.setAttribute("aria-valuenow", String(effective));
    const label = rail ? "Expand drawer" : "Collapse drawer";
    this.sidebarToggle.innerHTML = rail ? icons.chevronRight : icons.chevronLeft;
    this.sidebarToggle.title = label;
    this.sidebarToggle.setAttribute("aria-label", label);
    this.sidebarToggle.setAttribute("aria-expanded", String(!rail));
    this.sidebarToggle.dataset.railLabel = label;
    if (!rail) this.hideRailTip();
  }

  private toggleSidebar(): void {
    this.hideRailTip();
    if (this.mobileSidebar.matches) {
      document.body.classList.toggle("nav-open");
      return;
    }
    this.sidebarCollapsed = !this.sidebarCollapsed;
    writeStorage(LS_SIDEBAR_COLLAPSED, this.sidebarCollapsed ? "1" : "0");
    this.renderSidebar();
  }

  private commitSidebarWidth(): void {
    if (this.sidebarWidth < SIDEBAR_EXPANDED_MIN) {
      this.sidebarCollapsed = true;
      writeStorage(LS_SIDEBAR_COLLAPSED, "1");
    } else {
      this.sidebarCollapsed = false;
      this.sidebarExpandedWidth = Math.min(
        SIDEBAR_MAX,
        Math.max(SIDEBAR_EXPANDED_MIN, Math.round(this.sidebarWidth)),
      );
      writeStorage(LS_SIDEBAR_COLLAPSED, "0");
      writeStorage(LS_SIDEBAR_WIDTH, String(this.sidebarExpandedWidth));
    }
    this.renderSidebar();
    this.hideRailTip();
  }

  private startSidebarDrag(event: PointerEvent): void {
    if (event.button !== 0 || this.mobileSidebar.matches) return;
    event.preventDefault();
    this.sidebarDragging = true;
    this.sidebarDragStartX = event.clientX;
    this.sidebarDragStartWidth = this.sidebarWidth;
    this.sidebarResizer.setPointerCapture(event.pointerId);
    document.body.classList.add("sidebar-resizing");
    this.hideRailTip();
  }

  private moveSidebarDrag(event: PointerEvent): void {
    if (!this.sidebarDragging) return;
    event.preventDefault();
    this.applySidebarWidth(
      this.sidebarDragStartWidth + (event.clientX - this.sidebarDragStartX),
    );
  }

  private endSidebarDrag(event: PointerEvent): void {
    if (!this.sidebarDragging) return;
    this.sidebarDragging = false;
    document.body.classList.remove("sidebar-resizing");
    if (this.sidebarResizer.hasPointerCapture(event.pointerId)) {
      this.sidebarResizer.releasePointerCapture(event.pointerId);
    }
    this.commitSidebarWidth();
  }

  private resizeSidebarWithKeyboard(event: KeyboardEvent): void {
    if (this.mobileSidebar.matches) return;
    const step = event.shiftKey ? 32 : 16;
    if (event.key === "Home") {
      event.preventDefault();
      this.sidebarCollapsed = true;
      writeStorage(LS_SIDEBAR_COLLAPSED, "1");
      this.renderSidebar();
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      this.sidebarCollapsed = false;
      this.sidebarExpandedWidth = SIDEBAR_MAX;
      writeStorage(LS_SIDEBAR_COLLAPSED, "0");
      writeStorage(LS_SIDEBAR_WIDTH, String(SIDEBAR_MAX));
      this.renderSidebar();
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (this.sidebarCollapsed) return;
      const next = this.sidebarWidth - step;
      if (next < SIDEBAR_EXPANDED_MIN) {
        this.sidebarCollapsed = true;
        writeStorage(LS_SIDEBAR_COLLAPSED, "1");
      } else {
        this.sidebarExpandedWidth = Math.max(SIDEBAR_EXPANDED_MIN, next);
        writeStorage(LS_SIDEBAR_WIDTH, String(this.sidebarExpandedWidth));
      }
      this.renderSidebar();
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (this.sidebarCollapsed) {
        this.sidebarCollapsed = false;
        writeStorage(LS_SIDEBAR_COLLAPSED, "0");
      } else {
        this.sidebarExpandedWidth = Math.min(SIDEBAR_MAX, this.sidebarWidth + step);
        writeStorage(LS_SIDEBAR_WIDTH, String(this.sidebarExpandedWidth));
      }
      this.renderSidebar();
    }
  }

  private railTipTargetFor(event: Event): HTMLElement | null {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-rail-label]")
        : null;
    if (!target) return null;
    if (this.guildRailEl.contains(target)) return target;
    if (this.sidebar.classList.contains("is-collapsed") && this.sidebar.contains(target)) {
      return target;
    }
    return null;
  }

  private focusFolderFromRail(folder: WorkspaceFolder): void {
    if (this.sidebarCollapsed && !this.mobileSidebar.matches) {
      this.sidebarCollapsed = false;
      writeStorage(LS_SIDEBAR_COLLAPSED, "0");
      this.renderSidebar();
    }
    if (this.mobileSidebar.matches) {
      document.body.classList.add("nav-open");
    }
    const group = this.root.querySelector<HTMLElement>(
      `.workspace-folder-group[data-folder-id="${folder.id}"]`,
    );
    if (group?.classList.contains("is-collapsed")) {
      group.querySelector<HTMLButtonElement>(".workspace-folder-heading")?.click();
    }
    group?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const first = this.store.get().workspaces.find((w) => w.folder_id === folder.id);
    if (first && first.id !== this.store.get().activeWorkspaceId) {
      this.openWorkspace(first.id);
    }
  }

  private showRailTip(target: HTMLElement): void {
    const label = target.dataset.railLabel?.trim();
    if (!label) {
      this.hideRailTip();
      return;
    }
    if (this.railTipTarget === target && !this.railTip.hidden) return;
    this.railTipTarget = target;
    this.railTip.textContent = label;
    this.railTip.hidden = false;
    this.railTip.classList.add("is-visible");
    const rect = target.getBoundingClientRect();
    const height = this.railTip.offsetHeight;
    const top = Math.min(
      Math.max(rect.top + rect.height / 2, height / 2 + 8),
      window.innerHeight - height / 2 - 8,
    );
    this.railTip.style.left = `${Math.round(rect.right + 10)}px`;
    this.railTip.style.top = `${Math.round(top)}px`;
  }

  private hideRailTip(): void {
    if (!this.railTipTarget && this.railTip.hidden) return;
    this.railTipTarget = null;
    this.railTip.classList.remove("is-visible");
    this.railTip.hidden = true;
  }

  private render(state: State): void {
    const path = state.settings.project_path;
    this.projectPath.textContent = path ? shortenPath(path, 36) : "Loading project…";
    this.projectPath.parentElement?.setAttribute("title", path || "Project path");
    this.projectChip.dataset.railLabel = path
      ? `Project: ${shortenPath(path, 44)}`
      : "Project";
    this.heroProject.textContent = path ? basename(path) : "this project";

    const agents = this.visibleAgents(state.agents);
    this.agentCount.textContent = agents.length ? String(agents.length) : "";
    this.workspaceCount.textContent = state.workspaces.length
      ? String(state.workspaces.length)
      : "";
    const running = this.runningCounts(state.workspaces);
    const busyIds = this.busyWorkspaceIds();
    this.agentList.render(agents, state.selectedAgentId);
    this.workspaceList.render(
      state.workspaces,
      state.activeWorkspaceId,
      running,
      this.workspaceFolders,
      busyIds,
    );
    this.guildRail.render(
      state.workspaces,
      state.activeWorkspaceId,
      running,
      this.workspaceFolders,
      busyIds,
    );
    this.settingsDialog.syncExternal(this.prefs, state.settings.global_cwd);

    const active = state.workspaces.find((workspace) => workspace.id === state.activeWorkspaceId);
    const hasWorkspace = Boolean(active);
    this.emptyState.hidden = hasWorkspace;
    this.workspaceBar.hidden = !hasWorkspace;
    this.stage.hidden = !hasWorkspace;
    document.title = active ? `${active.name} — Zani Harness` : "Zani Harness";

    for (const [workspaceId, runtime] of this.workspaceViews) {
      runtime.grid.hidden = workspaceId !== state.activeWorkspaceId;
    }
    if (active) this.renderWorkspaceBar(state);
    this.scheduleMission();
    this.swarm.setContext({
      workspaces: state.workspaces,
      activeWorkspaceId: state.activeWorkspaceId,
      agents: state.agents,
      running,
      maxAgents: this.prefs.swarmMaxAgents,
    });
  }

  private renderWorkspaceBar(state: State): void {
    const workspace = state.workspaces.find(
      (item) => item.id === state.activeWorkspaceId,
    );
    if (!workspace) return;
    const count = this.runningCounts(state.workspaces).get(workspace.id) ?? 0;
    const runtime = this.workspaceViews.get(workspace.id);
    const busy = runtime?.starting ?? false;
    const avatarKey = `${workspace.id}:${workspace.name}:${workspace.icon}:${workspace.logo_path}:${workspace.emblem ?? ""}:${this.prefs.uiTheme}`;
    if (this.workspaceAvatar.dataset.key !== avatarKey) {
      this.workspaceAvatar.dataset.key = avatarKey;
      fillWorkspaceAvatar(this.workspaceAvatar, workspace);
    }
    this.workspaceName.textContent = workspace.name;
    this.workspaceMeta.textContent = `${layoutShort(workspace.slots)} · ${count}/${workspace.slots} live`;
    this.workspaceCwdText.textContent = workspace.cwd
      ? shortenPath(workspace.cwd, 34)
      : "Set folder";
    this.workspaceCwd.title = `${workspace.cwd || "No workspace folder"}\nClick to edit workspace and agent folders`;
    this.workspaceCwd.classList.toggle(
      "has-overrides",
      (workspace.pane_cwds ?? []).some(Boolean),
    );
    this.startAllBtn.disabled = busy || count === workspace.slots;
    this.stopAllBtn.disabled = busy || count === 0;
  }

  private refreshWorkspaceChrome(): void {
    const state = this.store.get();
    const running = this.runningCounts(state.workspaces);
    const busyIds = this.busyWorkspaceIds();
    this.workspaceList.render(
      state.workspaces,
      state.activeWorkspaceId,
      running,
      this.workspaceFolders,
      busyIds,
    );
    this.guildRail.render(
      state.workspaces,
      state.activeWorkspaceId,
      running,
      this.workspaceFolders,
      busyIds,
    );
    if (state.workspaces.some((workspace) => workspace.id === state.activeWorkspaceId)) {
      this.renderWorkspaceBar(state);
    }
    this.scheduleMission();
  }

  private busyWorkspaceIds(): Set<string> {
    const set = new Set<string>();
    for (const workspaceId of this.busySessions.values()) {
      set.add(workspaceId);
    }
    return set;
  }

  private handlePaneActivity(workspaceId: string, sessionId: string, busy: boolean): void {
    if (busy) {
      this.busySessions.set(sessionId, workspaceId);
    } else {
      this.busySessions.delete(sessionId);
    }
    this.refreshWorkspaceChrome();
  }

  private runningCounts(workspaces: Workspace[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const workspace of workspaces) {
      const runtime = this.workspaceViews.get(workspace.id);
      if (runtime) {
        counts.set(
          workspace.id,
          runtime.panes.filter(
            (pane) =>
              pane.terminal !== null &&
              pane.session !== null &&
              pane.session.phase !== "ended",
          ).length,
        );
      } else {
        counts.set(workspace.id, this.sessionsByWorkspace.get(workspace.id)?.size ?? 0);
      }
    }
    return counts;
  }

  private visibleAgents(agents: Agent[]): Agent[] {
    // The built-in Zani TUI is a source-install feature; the packaged app is
    // for external CLI agents.
    return this.packaged ? agents.filter((agent) => !agent.builtin) : agents;
  }

  private activeWorkspace(): Workspace | undefined {
    const state = this.store.get();
    return state.workspaces.find(
      (workspace) => workspace.id === state.activeWorkspaceId,
    );
  }

  private selectAgent(agent: Agent): void {
    this.store.set({ selectedAgentId: agent.id });
    writeStorage(LS_AGENT, agent.id);
    document.body.classList.remove("nav-open");
  }

  private syncSessions(sessions: Session[]): void {
    this.sessionsByWorkspace.clear();
    for (const session of sessions) {
      if (!session.running || !session.workspace_id || session.pane_index == null) {
        continue;
      }
      let paneMap = this.sessionsByWorkspace.get(session.workspace_id);
      if (!paneMap) {
        paneMap = new Map();
        this.sessionsByWorkspace.set(session.workspace_id, paneMap);
      }
      const existing = paneMap.get(session.pane_index);
      if (!existing || session.started_at >= existing.started_at) {
        paneMap.set(session.pane_index, {
          ...session,
          phase: "lost",
          note: session.attached ? "Open in another tab" : undefined,
        });
      }
    }
  }

  private rememberPaneSession(
    workspaceId: string,
    index: number,
    session: PaneSession,
  ): void {
    let paneMap = this.sessionsByWorkspace.get(workspaceId);
    if (!paneMap) {
      paneMap = new Map();
      this.sessionsByWorkspace.set(workspaceId, paneMap);
    }
    paneMap.set(index, session);
  }

  private forgetPaneSession(
    workspaceId: string,
    index: number,
    sessionId?: string,
  ): void {
    const paneMap = this.sessionsByWorkspace.get(workspaceId);
    if (!paneMap) return;
    const existing = paneMap.get(index);
    if (!sessionId || existing?.session_id === sessionId) paneMap.delete(index);
    if (!paneMap.size) this.sessionsByWorkspace.delete(workspaceId);
  }

  private openWorkspace(id: string, options: { keepBoard?: boolean } = {}): void {
    const state = this.store.get();
    const workspace = state.workspaces.find((item) => item.id === id);
    if (!workspace) return;
    // Mission Control: opening a workspace from anywhere (palette, shortcuts,
    // a new workspace) shows it, unless the caller keeps the board up.
    const leaveBoard = this.isMission() && this.boardOpen && !options.keepBoard;
    if (leaveBoard) this.boardOpen = false;
    this.store.set({ activeWorkspaceId: id });
    writeStorage(LS_WORKSPACE, id);

    const runtime = this.ensureWorkspaceRuntime(workspace);
    for (const [workspaceId, other] of this.workspaceViews) {
      other.grid.hidden = workspaceId !== id;
    }
    runtime.grid.hidden = false;

    for (let index = 0; index < runtime.panes.length; index += 1) {
      const pane = runtime.panes[index];
      if (pane.terminal) {
        if (pane.session) pane.terminal.updateTab(pane.session);
        continue;
      }
      const restored = this.sessionsByWorkspace.get(workspace.id)?.get(index);
      if (restored) this.mountPaneSession(runtime, index, restored);
      else this.renderPanePlaceholder(runtime, index);
    }

    this.render(this.store.get());
    this.refreshWorkspaceChrome();
    for (const pane of runtime.panes) pane.terminal?.refresh();
    const tunedHere =
      this.isFrequency() && this.tuned?.workspaceId === id ? this.tuned.index : null;
    requestAnimationFrame(() => {
      for (const pane of runtime.panes) pane.terminal?.show(false);
      const preferred = tunedHere !== null ? runtime.panes[tunedHere] : undefined;
      (preferred ?? runtime.panes.find((pane) => pane.terminal))?.terminal?.show(true);
    });
    document.body.classList.remove("nav-open");
    if (leaveBoard) this.syncUiTheme();
  }

  private ensureWorkspaceRuntime(workspace: Workspace): WorkspaceRuntime {
    const existing = this.workspaceViews.get(workspace.id);
    if (existing) return existing;

    const grid = el("div", {
      class: `workspace-grid grid--${workspace.slots}${[1, 2, 4, 6, 8].includes(workspace.slots) ? "" : " grid--many"}`,
      attrs: {
        "data-workspace": workspace.id,
        role: "group",
        "aria-label": `Workspace ${workspace.name}`,
      },
    });
    grid.hidden = true;

    const panes: PaneRuntime[] = [];
    for (let index = 0; index < workspace.slots; index += 1) {
      const container = el("div", {
        class: "workspace-pane",
        attrs: { "data-pane": String(index) },
      });
      grid.append(container);
      panes.push({
        index,
        agentId: workspace.panes[index],
        container,
        terminal: null,
        session: null,
        starting: false,
      });
    }
    this.stage.append(grid);
    const [colsCount, rowsCount] = gridShape(workspace.slots);
    const runtime: WorkspaceRuntime = {
      workspace,
      grid,
      panes,
      starting: false,
      maximizedPane: null,
      colWeights: Array.from({ length: colsCount }, () => 1),
      rowWeights: Array.from({ length: rowsCount }, () => 1),
    };
    this.setupGridSplitters(runtime);
    this.workspaceViews.set(workspace.id, runtime);
    for (let index = 0; index < panes.length; index += 1) {
      const restored = this.sessionsByWorkspace.get(workspace.id)?.get(index);
      if (restored) this.mountPaneSession(runtime, index, restored);
      else this.renderPanePlaceholder(runtime, index);
    }
    return runtime;
  }

  private setupGridSplitters(runtime: WorkspaceRuntime): void {
    const updateTracks = () => {
      runtime.grid.style.setProperty(
        "--grid-cols",
        runtime.colWeights.map((w) => `${w.toFixed(4)}fr`).join(" "),
      );
      runtime.grid.style.setProperty(
        "--grid-rows",
        runtime.rowWeights.map((w) => `${w.toFixed(4)}fr`).join(" "),
      );
      const totalCol = runtime.colWeights.reduce((a, b) => a + b, 0);
      let accCol = 0;
      for (let i = 0; i < runtime.colWeights.length - 1; i += 1) {
        accCol += runtime.colWeights[i];
        const gutter = runtime.grid.querySelector<HTMLElement>(`.grid-gutter--col[data-split="${i}"]`);
        if (gutter) gutter.style.left = `${(accCol / totalCol) * 100}%`;
      }
      const totalRow = runtime.rowWeights.reduce((a, b) => a + b, 0);
      let accRow = 0;
      for (let i = 0; i < runtime.rowWeights.length - 1; i += 1) {
        accRow += runtime.rowWeights[i];
        const gutter = runtime.grid.querySelector<HTMLElement>(`.grid-gutter--row[data-split="${i}"]`);
        if (gutter) gutter.style.top = `${(accRow / totalRow) * 100}%`;
      }
    };

    for (let i = 0; i < runtime.colWeights.length - 1; i += 1) {
      const gutter = el("div", {
        class: "grid-gutter grid-gutter--col",
        attrs: { "data-split": String(i), title: "Drag to resize columns (double-click to reset)" },
      });
      gutter.addEventListener("dblclick", () => {
        runtime.colWeights.fill(1);
        updateTracks();
      });
      gutter.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        const startX = event.clientX;
        const gridW = Math.max(200, runtime.grid.clientWidth);
        const total = runtime.colWeights.reduce((a, b) => a + b, 0);
        const wLeft = runtime.colWeights[i];
        const wRight = runtime.colWeights[i + 1];
        const pairSum = wLeft + wRight;
        gutter.setPointerCapture(event.pointerId);
        gutter.classList.add("is-dragging");
        document.body.classList.add("pane-resizing");

        const onMove = (ev: PointerEvent) => {
          const deltaFrac = ((ev.clientX - startX) / gridW) * total;
          const minW = Math.max(0.25, pairSum * 0.18);
          const nextLeft = Math.min(pairSum - minW, Math.max(minW, wLeft + deltaFrac));
          runtime.colWeights[i] = nextLeft;
          runtime.colWeights[i + 1] = pairSum - nextLeft;
          updateTracks();
        };
        const onUp = () => {
          gutter.classList.remove("is-dragging");
          document.body.classList.remove("pane-resizing");
          gutter.removeEventListener("pointermove", onMove);
          gutter.removeEventListener("pointerup", onUp);
          gutter.removeEventListener("pointercancel", onUp);
        };
        gutter.addEventListener("pointermove", onMove);
        gutter.addEventListener("pointerup", onUp);
        gutter.addEventListener("pointercancel", onUp);
      });
      runtime.grid.append(gutter);
    }

    for (let i = 0; i < runtime.rowWeights.length - 1; i += 1) {
      const gutter = el("div", {
        class: "grid-gutter grid-gutter--row",
        attrs: { "data-split": String(i), title: "Drag to resize rows (double-click to reset)" },
      });
      gutter.addEventListener("dblclick", () => {
        runtime.rowWeights.fill(1);
        updateTracks();
      });
      gutter.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        const startY = event.clientY;
        const gridH = Math.max(200, runtime.grid.clientHeight);
        const total = runtime.rowWeights.reduce((a, b) => a + b, 0);
        const wTop = runtime.rowWeights[i];
        const wBot = runtime.rowWeights[i + 1];
        const pairSum = wTop + wBot;
        gutter.setPointerCapture(event.pointerId);
        gutter.classList.add("is-dragging");
        document.body.classList.add("pane-resizing");

        const onMove = (ev: PointerEvent) => {
          const deltaFrac = ((ev.clientY - startY) / gridH) * total;
          const minW = Math.max(0.25, pairSum * 0.18);
          const nextTop = Math.min(pairSum - minW, Math.max(minW, wTop + deltaFrac));
          runtime.rowWeights[i] = nextTop;
          runtime.rowWeights[i + 1] = pairSum - nextTop;
          updateTracks();
        };
        const onUp = () => {
          gutter.classList.remove("is-dragging");
          document.body.classList.remove("pane-resizing");
          gutter.removeEventListener("pointermove", onMove);
          gutter.removeEventListener("pointerup", onUp);
          gutter.removeEventListener("pointercancel", onUp);
        };
        gutter.addEventListener("pointermove", onMove);
        gutter.addEventListener("pointerup", onUp);
        gutter.addEventListener("pointercancel", onUp);
      });
      runtime.grid.append(gutter);
    }

    updateTracks();
  }

  private resetAllGridSplits(): void {
    for (const runtime of this.workspaceViews.values()) {
      runtime.colWeights.fill(1);
      runtime.rowWeights.fill(1);
      runtime.grid.style.setProperty(
        "--grid-cols",
        runtime.colWeights.map(() => "1fr").join(" "),
      );
      runtime.grid.style.setProperty(
        "--grid-rows",
        runtime.rowWeights.map(() => "1fr").join(" "),
      );
      const totalCol = runtime.colWeights.length;
      for (let i = 0; i < totalCol - 1; i += 1) {
        const gutter = runtime.grid.querySelector<HTMLElement>(`.grid-gutter--col[data-split="${i}"]`);
        if (gutter) gutter.style.left = `${((i + 1) / totalCol) * 100}%`;
      }
      const totalRow = runtime.rowWeights.length;
      for (let i = 0; i < totalRow - 1; i += 1) {
        const gutter = runtime.grid.querySelector<HTMLElement>(`.grid-gutter--row[data-split="${i}"]`);
        if (gutter) gutter.style.top = `${((i + 1) / totalRow) * 100}%`;
      }
      for (const pane of runtime.panes) pane.terminal?.refresh();
    }
    this.toaster.show("Pane splits reset to equal", "info");
  }

  private toggleMaximizePane(runtime: WorkspaceRuntime, index: number): void {
    runtime.maximizedPane = runtime.maximizedPane === index ? null : index;
    const hasMax = runtime.maximizedPane !== null;
    runtime.grid.classList.toggle("has-maximized", hasMax);
    for (let i = 0; i < runtime.panes.length; i += 1) {
      const pane = runtime.panes[i];
      const isMax = i === runtime.maximizedPane;
      pane.container.classList.toggle("is-maximized", isMax);
      pane.terminal?.setMaximized(isMax);
      const maxBtn = pane.container.querySelector<HTMLButtonElement>('[data-act="pane-max"]');
      if (maxBtn) {
        maxBtn.innerHTML = isMax ? icons.minimize : icons.maximize;
        maxBtn.title = isMax ? "Restore pane grid" : "Maximize pane";
        maxBtn.classList.toggle("is-active", isMax);
      }
    }
    requestAnimationFrame(() => {
      for (const pane of runtime.panes) pane.terminal?.refresh();
    });
  }

  private mountPaneSession(
    runtime: WorkspaceRuntime,
    index: number,
    tab: PaneSession,
  ): void {
    const pane = runtime.panes[index];
    if (!pane) return;
    pane.terminal?.dispose();
    pane.terminal = null;
    pane.session = tab;
    pane.starting = false;
    pane.error = undefined;
    pane.container.replaceChildren();

    const agent = this.store.get().agents.find((item) => item.id === tab.agent_id);
    const view = new SessionTerminal(tab, agent, {
      onPhase: (sessionId, phase, note) =>
        this.handlePanePhase(runtime, index, sessionId, phase, note),
      onRestart: () => void this.restartPane(runtime, index),
      onToast: (message, kind) => this.toaster.show(message, kind),
      onToggleMaximize: () => this.toggleMaximizePane(runtime, index),
      onActivity: (sessionId, busy) => this.handlePaneActivity(runtime.workspace.id, sessionId, busy),
      fontSize: this.prefs.terminalFontSize,
    });
    view.setMaximized(runtime.maximizedPane === index);
    pane.terminal = view;
    pane.container.append(view.view);
    this.rememberPaneSession(runtime.workspace.id, index, tab);
    view.show(false);
    view.connect();
    this.refreshWorkspaceChrome();
  }

  private handlePanePhase(
    runtime: WorkspaceRuntime,
    index: number,
    sessionId: string,
    phase: Connection,
    note?: string,
  ): void {
    const pane = runtime.panes[index];
    if (!pane || !pane.session || pane.session.session_id !== sessionId) return;
    pane.session = { ...pane.session, phase, note };
    if (phase === "ended" || phase === "lost") {
      this.busySessions.delete(sessionId);
    }
    this.rememberPaneSession(runtime.workspace.id, index, pane.session);
    this.refreshWorkspaceChrome();
  }

  private renderPanePlaceholder(
    runtime: WorkspaceRuntime,
    index: number,
    error?: string,
  ): void {
    const pane = runtime.panes[index];
    if (!pane) return;
    pane.container.replaceChildren();
    if (pane.terminal) {
      pane.terminal.dispose();
      pane.terminal = null;
    }
    pane.session = null;
    pane.error = error;

    const workspace = runtime.workspace;
    const agent = this.store
      .get()
      .agents.find((item) => item.id === workspace.panes[index]);

    const isMax = runtime.maximizedPane === index;
    const maxBtn = el("button", {
      class: `icon-btn pane-max-btn ${isMax ? "is-active" : ""}`,
      html: isMax ? icons.minimize : icons.maximize,
      attrs: {
        type: "button",
        "data-act": "pane-max",
        title: isMax ? "Restore pane grid" : "Maximize pane",
        "aria-label": isMax ? "Restore pane grid" : "Maximize pane",
      },
    });
    maxBtn.addEventListener("click", () => this.toggleMaximizePane(runtime, index));

    const head = el("div", {
      class: "pane-placeholder-head",
      children: [
        el("span", { class: `pip ${agent ? "pip--idle" : "pip--lost"}` }),
        el("strong", { text: agent?.name ?? "Agent removed" }),
        el("span", {
          class: "pane-placeholder-state",
          text: error ? "Failed" : agent ? "Idle" : "Missing",
        }),
        maxBtn,
      ],
    });
    head.addEventListener("dblclick", (event) => {
      if ((event.target as HTMLElement | null)?.closest("button")) return;
      this.toggleMaximizePane(runtime, index);
    });

    const body = el("div", { class: "pane-placeholder-body" });
    if (!agent) {
      body.append(
        el("p", {
          text: "This agent no longer exists. Choose another agent for this pane or configure workspace.",
        }),
      );
      const reassign = el("button", {
        class: "btn btn-primary btn-sm",
        text: "Change agent",
        attrs: { type: "button" },
      });
      reassign.addEventListener("click", () => {
        const state = this.store.get();
        this.paneAgentDialog.open(runtime.workspace, index, this.visibleAgents(state.agents));
      });
      const remove = el("button", {
        class: "btn btn-ghost btn-sm",
        text: "Delete workspace",
        attrs: { type: "button" },
      });
      remove.addEventListener("click", () => void this.deleteWorkspace(workspace));
      body.append(
        el("div", {
          class: "pane-placeholder-actions",
          children: [reassign, remove],
        }),
      );
    } else {
      body.append(
        el("p", {
          class: error ? "pane-error" : "",
          text: error || "Start this pane to open its terminal.",
        }),
      );
      const start = el("button", {
        class: "btn btn-primary btn-sm",
        text: error ? "Retry" : "Start",
        attrs: { type: "button", disabled: pane.starting },
      });
      start.addEventListener("click", () => {
        void this.startPane(runtime.workspace, index, runtime);
      });
      const changeAgent = el("button", {
        class: "btn btn-ghost btn-sm",
        text: "Change agent",
        attrs: { type: "button", title: "Change agent for this pane" },
      });
      changeAgent.addEventListener("click", () => {
        const state = this.store.get();
        this.paneAgentDialog.open(runtime.workspace, index, this.visibleAgents(state.agents));
      });
      body.append(
        el("div", {
          class: "pane-placeholder-actions",
          children: [start, changeAgent],
        }),
      );
      if (pane.starting) body.append(el("p", { class: "pane-hint", text: "Starting…" }));
    }

    pane.container.append(
      el("div", {
        class: "pane-placeholder",
        children: [head, body],
      }),
    );
  }

  private async startPane(
    workspace: Workspace,
    index: number,
    runtime?: WorkspaceRuntime,
  ): Promise<void> {
    const target = runtime ?? this.ensureWorkspaceRuntime(workspace);
    const pane = target.panes[index];
    if (!pane || pane.terminal || pane.starting) return;
    const agent = this.store
      .get()
      .agents.find((item) => item.id === workspace.panes[index]);
    if (!agent) {
      this.renderPanePlaceholder(target, index, "Agent removed");
      return;
    }
    pane.starting = true;
    pane.error = undefined;
    this.renderPanePlaceholder(target, index);
    try {
      const session = await api.startSession(
        agent.id,
        workspace.cwd,
        workspace.id,
        index,
      );
      if (this.workspaceViews.get(workspace.id) !== target) {
        void api.stopSession(session.session_id).catch(() => {
          /* workspace was deleted while starting */
        });
        return;
      }
      const tab: PaneSession = { ...session, phase: "connecting" };
      this.mountPaneSession(target, index, tab);
    } catch (err) {
      pane.starting = false;
      const message = messageOf(err);
      this.renderPanePlaceholder(target, index, message);
      this.toaster.show(message, "error");
    } finally {
      pane.starting = false;
      this.refreshWorkspaceChrome();
    }
  }

  private async startWorkspace(workspace: Workspace): Promise<void> {
    const runtime = this.ensureWorkspaceRuntime(workspace);
    if (runtime.starting) return;
    runtime.starting = true;
    this.refreshWorkspaceChrome();
    const jobs: Promise<void>[] = [];
    for (let index = 0; index < runtime.panes.length; index += 1) {
      const pane = runtime.panes[index];
      if (pane.terminal) {
        if (pane.session?.phase === "ended") {
          const sessionId = pane.session.session_id;
          pane.terminal.dispose();
          pane.terminal = null;
          pane.session = null;
          if (sessionId) {
            void api.stopSession(sessionId).catch(() => {
              /* already gone */
            });
            this.forgetPaneSession(workspace.id, index, sessionId);
          }
          pane.container.replaceChildren();
          jobs.push(this.startPane(workspace, index, runtime));
        }
        continue;
      }
      if (!pane.starting) jobs.push(this.startPane(workspace, index, runtime));
    }
    await Promise.allSettled(jobs);
    runtime.starting = false;
    this.refreshWorkspaceChrome();
  }

  private stopWorkspace(workspace: Workspace): void {
    const runtime = this.workspaceViews.get(workspace.id);
    if (!runtime) return;
    for (let index = 0; index < runtime.panes.length; index += 1) {
      const pane = runtime.panes[index];
      const sessionId = pane.session?.session_id;
      pane.terminal?.dispose();
      pane.terminal = null;
      pane.session = null;
      pane.starting = false;
      pane.error = undefined;
      if (sessionId) {
        void api.stopSession(sessionId).catch(() => {
          /* already gone */
        });
        this.forgetPaneSession(workspace.id, index, sessionId);
      }
      pane.container.replaceChildren();
      this.renderPanePlaceholder(runtime, index);
    }
    this.refreshWorkspaceChrome();
  }

  private stopPane(runtime: WorkspaceRuntime, index: number): void {
    const pane = runtime.panes[index];
    if (!pane) return;
    const sessionId = pane.session?.session_id;
    pane.terminal?.dispose();
    pane.terminal = null;
    pane.session = null;
    pane.starting = false;
    pane.error = undefined;
    if (sessionId) {
      this.busySessions.delete(sessionId);
      void api.stopSession(sessionId).catch(() => {
        /* already gone */
      });
      this.forgetPaneSession(runtime.workspace.id, index, sessionId);
    }
    this.renderPanePlaceholder(runtime, index);
    this.refreshWorkspaceChrome();
  }

  private async restartPane(
    runtime: WorkspaceRuntime,
    index: number,
  ): Promise<void> {
    const pane = runtime.panes[index];
    if (!pane) return;
    const sessionId = pane.session?.session_id;
    pane.terminal?.dispose();
    pane.terminal = null;
    pane.session = null;
    pane.starting = false;
    pane.error = undefined;
    if (sessionId) {
      void api.stopSession(sessionId).catch(() => {
        /* already gone */
      });
      this.forgetPaneSession(runtime.workspace.id, index, sessionId);
    }
    pane.container.replaceChildren();
    await this.startPane(runtime.workspace, index, runtime);
  }

  private async deleteWorkspace(workspace: Workspace, confirmed = false): Promise<string | null> {
    if (!confirmed) {
      this.confirmDialog.setCopy(
        `Delete "${workspace.name}"?`,
        "This stops its running panes and removes the layout. Agents and logos are kept.",
        "Delete workspace",
      );
      const result = await this.confirmDialog.ask();
      if (!result) return "cancelled";
    }
    try {
      await swarmApi.stop(workspace.id).catch(() => undefined);
      await api.deleteWorkspace(workspace.id);
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
      return messageOf(err);
    }

    const runtime = this.workspaceViews.get(workspace.id);
    if (runtime) {
      for (const pane of runtime.panes) pane.terminal?.dispose();
      runtime.grid.remove();
      this.workspaceViews.delete(workspace.id);
    }
    this.sessionsByWorkspace.delete(workspace.id);

    const state = this.store.get();
    const remaining = state.workspaces.filter((item) => item.id !== workspace.id);
    const next =
      state.activeWorkspaceId === workspace.id
        ? remaining[0]?.id ?? null
        : state.activeWorkspaceId;
    this.store.set({ workspaces: remaining, activeWorkspaceId: next });
    if (next) this.openWorkspace(next, { keepBoard: true });
    else this.render(this.store.get());
    this.toaster.show(`Deleted "${workspace.name}"`, "success");
    return null;
  }

  /** Swarm theme: create a workspace (no id) or edit/delete one, in the Toybox dialog. */
  private openSwarmWorkspaceDialog(workspaceId?: string): void {
    const state = this.store.get();
    const agents = this.visibleAgents(state.agents).filter((a) => !a.command.startsWith("__"));
    const workspace = workspaceId ? state.workspaces.find((w) => w.id === workspaceId) : undefined;
    if (!workspace && !agents.length) {
      this.toaster.show("Add an agent first.", "info");
      this.openAddAgent();
      return;
    }
    const active = this.activeWorkspace();
    const defaultCwd = state.settings.global_cwd
      ? state.settings.project_path
      : active?.cwd || this.recentCwds[0] || state.settings.project_path;
    this.swarmWorkspaceDialog.open({
      mode: workspace ? "edit" : "create",
      workspace,
      agents,
      defaultName: `Swarm ${state.workspaces.length + 1}`,
      defaultCwd,
      maxAgents: this.prefs.swarmMaxAgents,
      live: Boolean(workspace && this.swarm.isLiveRun(workspace.id)),
      pickCwd: (current) => this.pickCwd(current),
      onSave: async (value) => {
        try {
          if (workspace) {
            const patch: { name: string; cwd?: string } = { name: value.name };
            if (value.cwd !== workspace.cwd) patch.cwd = value.cwd;
            const updated = await api.updateWorkspace(workspace.id, patch);
            if (patch.cwd) this.rememberCwd(value.cwd);
            this.adoptWorkspace(updated);
            this.toaster.show(`Saved "${updated.name}"`, "success");
            return null;
          }
          let created = await api.createWorkspace({
            name: value.name,
            slots: 1,
            cwd: value.cwd,
            panes: [value.agentIds[0]],
            pane_cwds: [""],
          });
          if (value.agentIds.length > 1) {
            const { workspace: full } = await swarmApi.setRoster(
              created.id,
              value.agentIds.map((agent_id) => ({ agent_id, cwd: "", model: "" })),
            );
            created = full;
          }
          this.rememberCwd(value.cwd);
          const current = this.store.get();
          // No agents are started here: the swarm starts them when it gets a mission.
          this.store.set({ workspaces: [...current.workspaces, created], activeWorkspaceId: created.id });
          this.openWorkspace(created.id);
          this.toaster.show(`Workspace "${created.name}" created`, "success");
          return null;
        } catch (err) {
          return messageOf(err);
        }
      },
      onDelete: workspace ? () => this.deleteWorkspace(workspace, true) : undefined,
    });
  }

  /** Swarm: an agent's own terminal in a small window (see SwarmHandlers.onAgentConsole). */
  private async openAgentConsole(workspaceId: string, index: number, host: HTMLElement): Promise<AgentConsole | null> {
    const workspace = this.store.get().workspaces.find((w) => w.id === workspaceId);
    if (!workspace) return null;
    const runtime = this.workspaceViews.get(workspaceId);
    const pane = runtime?.panes[index];
    const term = pane?.terminal;
    if (pane && term && pane.session && pane.session.phase !== "ended" && pane.session.phase !== "lost") {
      // The live agent: borrow its own terminal, then put it back.
      const view = term.view;
      host.append(view);
      term.show(true);
      return {
        live: true,
        close: () => {
          if (pane.terminal === term) {
            pane.container.append(view);
            term.show(false);
          } else {
            view.remove();
          }
        },
      };
    }
    const agent = this.store.get().agents.find((a) => a.id === workspace.panes[index]);
    if (!agent) return null;
    try {
      // As the workspace's own pane (no run is live, so it does not join one): same folder
      // and the same model flag the swarm will start it with.
      const session = await api.startSession(agent.id, undefined, workspace.id, index);
      const view = new SessionTerminal({ ...session, phase: "connecting" }, agent, {
        onPhase: () => undefined,
        onRestart: () => undefined,
        onToast: (message, kind) => this.toaster.show(message, kind),
        fontSize: this.prefs.terminalFontSize,
      });
      host.append(view.view);
      view.show(true);
      view.connect();
      return {
        live: false,
        close: () => {
          view.dispose();
          void api.stopSession(session.session_id).catch(() => undefined);
        },
      };
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
      return null;
    }
  }

  private openWorkspaceDialog(initialSlots = 4): void {
    const state = this.store.get();
    const agents = this.visibleAgents(state.agents);
    if (!agents.length) {
      this.toaster.show("Add an agent first.", "info");
      this.openAddAgent();
      return;
    }
    const active = this.activeWorkspace();
    const defaultCwd = state.settings.global_cwd
      ? state.settings.project_path
      : active?.cwd || this.recentCwds[0] || state.settings.project_path;
    this.workspaceDialog.open(
      agents,
      `Workspace ${state.workspaces.length + 1}`,
      defaultCwd,
      (current) => this.pickCwd(current),
      initialSlots,
    );
  }

  private async createWorkspaceFolder(): Promise<void> {
    const name = window.prompt("Name this workspace folder")?.trim();
    if (!name) return;
    try {
      const folder = await api.createWorkspaceFolder(name);
      this.workspaceFolders = [...this.workspaceFolders, folder];
      this.refreshWorkspaceChrome();
      this.toaster.show(`Folder "${folder.name}" created`, "success");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async renameWorkspaceFolder(folder: WorkspaceFolder): Promise<void> {
    const name = window.prompt("Rename workspace folder", folder.name)?.trim();
    if (!name || name === folder.name) return;
    try {
      const updated = await api.updateWorkspaceFolder(folder.id, { name });
      this.workspaceFolders = this.workspaceFolders.map((item) =>
        item.id === folder.id ? updated : item,
      );
      this.refreshWorkspaceChrome();
      this.toaster.show(`Folder renamed to "${updated.name}"`, "success");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async deleteWorkspaceFolder(folder: WorkspaceFolder): Promise<void> {
    if (
      !window.confirm(
        `Ungroup folder "${folder.name}"? Its workspaces will stay in the sidebar.`,
      )
    ) {
      return;
    }
    try {
      await api.deleteWorkspaceFolder(folder.id);
      this.workspaceFolders = this.workspaceFolders.filter((item) => item.id !== folder.id);
      const state = this.store.get();
      const workspaces = state.workspaces.map((workspace) =>
        workspace.folder_id === folder.id ? { ...workspace, folder_id: "" } : workspace,
      );
      this.store.set({ workspaces });
      this.toaster.show(`Folder "${folder.name}" ungrouped`, "info");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private openEditWorkspace(workspace: Workspace): void {
    const state = this.store.get();
    this.workspaceEditDialog.open(workspace, this.visibleAgents(state.agents));
  }

  private async saveEditedWorkspace(
    workspace: Workspace,
    config: WorkspaceEditConfig,
  ): Promise<boolean> {
    try {
      const updated = await api.updateWorkspace(workspace.id, {
        name: config.name,
        icon: config.icon,
        logo_path: config.logo_path,
        emblem: config.emblem,
        slots: config.slots,
        panes: config.panes,
        pane_cwds: config.paneCwds,
      });
      const runtime = this.workspaceViews.get(updated.id);
      const slotsChanged = workspace.slots !== updated.slots;
      const panesChanged = JSON.stringify(workspace.panes) !== JSON.stringify(updated.panes);
      if (runtime && (slotsChanged || panesChanged)) {
        for (const pane of runtime.panes) pane.terminal?.dispose();
        runtime.grid.remove();
        this.workspaceViews.delete(updated.id);
      }
      const state = this.store.get();
      this.store.set({
        workspaces: state.workspaces.map((item) => (item.id === updated.id ? updated : item)),
      });
      if (state.activeWorkspaceId === updated.id) {
        this.ensureWorkspaceRuntime(updated);
        this.openWorkspace(updated.id);
      }
      this.toaster.show(`Workspace "${updated.name}" updated`, "success");
      return true;
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
      return false;
    }
  }

  private async changePaneAgent(
    workspace: Workspace,
    paneIndex: number,
    newAgentId: string,
  ): Promise<void> {
    if (workspace.panes[paneIndex] === newAgentId) return;
    const newPanes = [...workspace.panes];
    newPanes[paneIndex] = newAgentId;
    try {
      const updated = await api.updateWorkspace(workspace.id, { panes: newPanes });
      const runtime = this.workspaceViews.get(updated.id);
      if (runtime) {
        runtime.workspace = updated;
        const pane = runtime.panes[paneIndex];
        if (pane) {
          pane.agentId = newAgentId;
          this.renderPanePlaceholder(runtime, paneIndex);
        }
      }
      const state = this.store.get();
      this.store.set({
        workspaces: state.workspaces.map((item) => (item.id === updated.id ? updated : item)),
      });
      const agent = state.agents.find((item) => item.id === newAgentId);
      this.toaster.show(`Pane ${paneIndex + 1} changed to ${agent?.name ?? "agent"}`, "success");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async handleDropOnWorkspace(sourceId: string, targetId: string): Promise<void> {
    const state = this.store.get();
    const source = state.workspaces.find((w) => w.id === sourceId);
    const target = state.workspaces.find((w) => w.id === targetId);
    if (!source || !target || source.id === target.id) return;

    try {
      if (target.folder_id) {
        const folder = this.workspaceFolders.find((f) => f.id === target.folder_id);
        const updatedSource = await api.updateWorkspace(source.id, { folder_id: target.folder_id });
        const workspaces = this.store.get().workspaces.map((w) =>
          w.id === updatedSource.id ? updatedSource : w,
        );
        this.store.set({ workspaces });
        this.toaster.show(
          `Added "${source.name}" to folder "${folder?.name || "Folder"}"`,
          "success",
        );
      } else {
        const folderName = `${target.name} Group`;
        const folder = await api.createWorkspaceFolder(folderName);
        this.workspaceFolders = [...this.workspaceFolders, folder];
        const [updatedTarget, updatedSource] = await Promise.all([
          api.updateWorkspace(target.id, { folder_id: folder.id }),
          api.updateWorkspace(source.id, { folder_id: folder.id }),
        ]);
        const updatedMap = new Map([
          [updatedTarget.id, updatedTarget],
          [updatedSource.id, updatedSource],
        ]);
        const workspaces = this.store.get().workspaces.map((w) => updatedMap.get(w.id) ?? w);
        this.store.set({ workspaces });
        this.toaster.show(`Created folder "${folder.name}" with 2 workspaces`, "success");
      }
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async handleDropOnFolder(sourceId: string, folderId: string): Promise<void> {
    const state = this.store.get();
    const source = state.workspaces.find((w) => w.id === sourceId);
    if (!source || source.folder_id === folderId) return;

    try {
      const folder = this.workspaceFolders.find((f) => f.id === folderId);
      const updated = await api.updateWorkspace(source.id, { folder_id: folderId });
      const workspaces = this.store.get().workspaces.map((w) => (w.id === updated.id ? updated : w));
      this.store.set({ workspaces });
      this.toaster.show(`Moved "${source.name}" to "${folder?.name || "Folder"}"`, "success");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async handleDropToRoot(sourceId: string): Promise<void> {
    const state = this.store.get();
    const source = state.workspaces.find((w) => w.id === sourceId);
    if (!source || !source.folder_id) return;
    const oldFolderId = source.folder_id;

    try {
      const updated = await api.updateWorkspace(source.id, { folder_id: "" });
      const workspaces = this.store.get().workspaces.map((w) => (w.id === updated.id ? updated : w));

      const remaining = workspaces.filter((w) => w.folder_id === oldFolderId);
      if (!remaining.length) {
        await api.deleteWorkspaceFolder(oldFolderId);
        this.workspaceFolders = this.workspaceFolders.filter((f) => f.id !== oldFolderId);
      }
      this.store.set({ workspaces });
      this.toaster.show(`Moved "${source.name}" out of folder`, "info");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async editWorkspaceCwd(workspace: Workspace): Promise<void> {
    const picked = await this.pickCwd(workspace.cwd);
    if (!picked || picked === workspace.cwd) return;
    try {
      const updated = await api.updateWorkspace(workspace.id, { cwd: picked });
      const runtime = this.workspaceViews.get(updated.id);
      if (runtime) runtime.workspace = updated;
      const state = this.store.get();
      this.store.set({
        workspaces: state.workspaces.map((item) => (item.id === updated.id ? updated : item)),
      });
      this.toaster.show(`Folder updated to ${shortenPath(picked, 28)}`, "success");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async saveWorkspace(config: WorkspaceConfig): Promise<boolean> {
    const state = this.store.get();
    try {
      const workspace = await api.createWorkspace({
        name: config.name || `Workspace ${state.workspaces.length + 1}`,
        slots: config.slots,
        cwd: config.cwd,
        panes: config.panes,
        pane_cwds: config.paneCwds,
        icon: config.icon,
        logo_path: config.logo_path,
        emblem: config.emblem,
      });
      this.rememberCwd(config.cwd);
      const current = this.store.get();
      this.store.set({
        workspaces: [...current.workspaces, workspace],
        activeWorkspaceId: workspace.id,
      });
      this.openWorkspace(workspace.id);
      await this.startWorkspace(workspace);
      this.toaster.show(`Workspace "${workspace.name}" created`, "success");
      return true;
    } catch (err) {
      this.workspaceDialog.setError(messageOf(err));
      return false;
    }
  }

  private async quickWorkspace(agent: Agent): Promise<void> {
    if (this.launching) return;
    this.launching = true;
    try {
      const state = this.store.get();
      let cwd = state.settings.project_path;
      if (!state.settings.global_cwd) {
        const picked = await this.pickCwd();
        if (!picked) return;
        cwd = picked;
      }
      const workspace = await api.createWorkspace({
        name: agent.name,
        slots: 1,
        cwd,
        panes: [agent.id],
        pane_cwds: [""],
        icon: "▦",
        logo_path: "",
      });
      if (!state.settings.global_cwd) this.rememberCwd(cwd);
      const current = this.store.get();
      this.store.set({
        workspaces: [...current.workspaces, workspace],
        activeWorkspaceId: workspace.id,
        selectedAgentId: agent.id,
      });
      writeStorage(LS_AGENT, agent.id);
      this.openWorkspace(workspace.id);
      await this.startWorkspace(workspace);
      this.toaster.show(`Workspace "${workspace.name}" created`, "success");
      document.body.classList.remove("nav-open");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    } finally {
      this.launching = false;
    }
  }

  private cycleWorkspace(delta: number): void {
    const { workspaces, activeWorkspaceId } = this.store.get();
    if (!workspaces.length) return;
    const index = Math.max(
      0,
      workspaces.findIndex((workspace) => workspace.id === activeWorkspaceId),
    );
    const next = workspaces[(index + delta + workspaces.length) % workspaces.length];
    this.openWorkspace(next.id);
  }

  private jumpWorkspace(index: number): void {
    const workspace = this.store.get().workspaces[index];
    if (workspace) this.openWorkspace(workspace.id);
  }

  private async setCwdMode(global: boolean): Promise<void> {
    if (global === this.store.get().settings.global_cwd) return;
    try {
      const settings = await api.patchSettings(global);
      this.store.set({ settings });
      this.toaster.show(
        global
          ? "New workspaces default to this project"
          : "New workspaces remember your last folder",
        "info",
      );
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async copyProjectPath(): Promise<void> {
    const path = this.store.get().settings.project_path;
    if (!path) return;
    const ok = await copyText(path);
    this.toaster.show(ok ? "Project path copied" : "Could not copy path", ok ? "success" : "error");
  }

  private async pickCwd(current?: string): Promise<string | null> {
    if (native) return pickNativeFolder(current);
    this.cwdDialog.setDatalist("cwd", this.recentCwds);
    const result = await this.cwdDialog.ask({
      cwd:
        current ||
        this.recentCwds[0] ||
        this.store.get().settings.project_path,
    });
    return result?.cwd?.trim() || null;
  }

  private rememberCwd(path: string): void {
    this.recentCwds = [path, ...this.recentCwds.filter((item) => item !== path)].slice(
      0,
      MAX_RECENT_CWDS,
    );
    writeStorage(LS_CWDS, JSON.stringify(this.recentCwds));
  }

  private openAddAgent(): void {
    this.editingAgent = null;
    this.agentDialog.setCopy(
      "Add agent",
      this.isMission()
        ? "A display name and a command that is already on your PATH. Mission Control gives it an emblem automatically."
        : "A display name and a command that is already on your PATH.",
      "Add agent",
    );
    this.agentDialog.open({ name: "", command: "", logo_path: "" });
  }

  private openEditAgent(agent: Agent): void {
    this.editingAgent = agent;
    this.agentDialog.setCopy(
      "Edit agent",
      this.isMission() ? "Update the name or command." : "Update the name, command, or logo path.",
      "Save changes",
    );
    this.agentDialog.open({
      name: agent.name,
      command: agent.command,
      logo_path: agent.logo_path,
    });
  }

  private async saveAgent(values: Record<string, string>): Promise<boolean> {
    const name = values.name?.trim() ?? "";
    const command = values.command?.trim() ?? "";
    const logo = values.logo_path?.trim() ?? "";
    if (!name || !command) {
      this.agentDialog.setError("Name and command are required.");
      return false;
    }
    try {
      if (this.editingAgent) {
        const updated = await api.updateAgent(this.editingAgent.id, {
          name,
          command,
          logo_path: logo,
        });
        this.toaster.show(`${updated.name} updated`, "success");
      } else {
        const created = await api.addAgent(name, command, logo);
        this.store.set({ selectedAgentId: created.id });
        writeStorage(LS_AGENT, created.id);
        this.toaster.show(`${created.name} added`, "success");
      }
      this.editingAgent = null;
      await this.refreshAgents();
      return true;
    } catch (err) {
      this.agentDialog.setError(messageOf(err));
      return false;
    }
  }

  private async removeAgent(agent: Agent): Promise<void> {
    if (agent.builtin) return;
    this.confirmDialog.setCopy(
      `Remove ${agent.name}?`,
      "The agent is removed from this project. Workspaces that reference it will show a missing agent.",
      "Remove",
    );
    const result = await this.confirmDialog.ask();
    if (!result) return;
    try {
      await api.removeAgent(agent.id);
      await this.refreshAgents();
      this.toaster.show(`${agent.name} removed`, "success");
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  private async refreshAgents(): Promise<void> {
    try {
      const allAgents = await api.agents();
      const agents = this.visibleAgents(allAgents);
      const state = this.store.get();
      const selected = agents.some((agent) => agent.id === state.selectedAgentId)
        ? state.selectedAgentId
        : agents[0]?.id ?? null;
      this.store.set({ agents: allAgents, selectedAgentId: selected, booted: true });
      if (selected) writeStorage(LS_AGENT, selected);
      const byId = new Map(allAgents.map((agent) => [agent.id, agent]));
      for (const runtime of this.workspaceViews.values()) {
        for (const pane of runtime.panes) {
          pane.terminal?.updateAgent(byId.get(pane.agentId));
        }
      }
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
  }

  // ------------------------------------------------- Mission Control theme

  private isMission(): boolean {
    return this.prefs.uiTheme === "mission-control";
  }

  private isFrequency(): boolean {
    return this.prefs.uiTheme === "frequency";
  }

  private isSwarm(): boolean {
    return this.prefs.uiTheme === "swarm";
  }

  // ------------------------------------------------------------- Swarm theme

  /** Start a swarm run, then (re)launch every pane so each agent joins it. */
  private async launchSwarm(
    workspaceId: string,
    goal: string,
    masterPane: number,
    check: string,
    autoApprove: boolean,
    mode: SwarmMode = "horizontal",
  ): Promise<boolean> {
    const workspace = this.store.get().workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return false;
    try {
      await swarmApi.start(workspaceId, goal, masterPane, check, autoApprove, mode);
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
      return false;
    }
    this.stopWorkspace(workspace);
    // Give the backend a moment to end the old sessions before relaunching.
    await new Promise((resolve) => window.setTimeout(resolve, 400));
    await this.startWorkspace(workspace);
    this.toaster.show(`Swarm launched: ${workspace.slots} agents`, "success");
    return true;
  }

  /** Take a workspace changed elsewhere (Swarm's agent list or models); rebuild its grid if its panes changed. */
  private adoptWorkspace(updated: Workspace): void {
    const state = this.store.get();
    const previous = state.workspaces.find((item) => item.id === updated.id);
    const runtime = this.workspaceViews.get(updated.id);
    const panesChanged = !previous || JSON.stringify(previous.panes) !== JSON.stringify(updated.panes);
    if (runtime && panesChanged) {
      // Agents are only added or removed between runs, so nothing live is lost.
      this.stopWorkspace(updated);
      for (const pane of runtime.panes) pane.terminal?.dispose();
      runtime.grid.remove();
      this.workspaceViews.delete(updated.id);
    } else if (runtime) {
      runtime.workspace = updated;
    }
    this.store.set({ workspaces: state.workspaces.map((item) => (item.id === updated.id ? updated : item)) });
    if (state.activeWorkspaceId === updated.id && panesChanged) this.ensureWorkspaceRuntime(updated);
  }

  /** Restart one swarm agent so it comes back on its new model (its task stays with the swarm). */
  private async restartSwarmAgent(workspaceId: string, index: number): Promise<void> {
    const workspace = this.store.get().workspaces.find((item) => item.id === workspaceId);
    const runtime = this.workspaceViews.get(workspaceId);
    if (!workspace || !runtime || !runtime.panes[index]) return;
    runtime.workspace = workspace;
    this.stopPane(runtime, index);
    await new Promise((resolve) => window.setTimeout(resolve, 500));
    await this.startPane(workspace, index, runtime);
  }

  private async endSwarm(workspaceId: string): Promise<void> {
    const workspace = this.store.get().workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    // The End run button is already a two-click confirm; no extra dialog.
    try {
      await swarmApi.stop(workspaceId);
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
      return;
    }
    this.stopWorkspace(workspace);
    this.swarm.setTerminals(false);
  }

  private openSwarmAgent(workspaceId: string, index: number): void {
    this.openWorkspace(workspaceId);
    const runtime = this.workspaceViews.get(workspaceId);
    if (!runtime) return;
    this.swarm.setTerminals(true);
    if (runtime.panes.length > 1 && runtime.maximizedPane !== index) {
      this.toggleMaximizePane(runtime, index);
      this.swarmMaximized = { workspaceId, index };
    }
    requestAnimationFrame(() => requestAnimationFrame(() => runtime.panes[index]?.terminal?.show(true)));
  }

  /** Undo the maximize that opening an agent from the swarm did. */
  private restoreSwarmPane(): void {
    const opened = this.swarmMaximized;
    this.swarmMaximized = null;
    if (!opened) return;
    const runtime = this.workspaceViews.get(opened.workspaceId);
    if (runtime && runtime.maximizedPane === opened.index) this.toggleMaximizePane(runtime, opened.index);
  }

  private refitActiveTerminals(): void {
    requestAnimationFrame(() => {
      const active = this.activeWorkspace();
      const runtime = active ? this.workspaceViews.get(active.id) : undefined;
      for (const pane of runtime?.panes ?? []) pane.terminal?.refresh();
    });
  }

  /** Apply the current UI theme's layout state (called on boot and on change). */
  private syncUiTheme(): void {
    const overview = this.isMission() || this.isFrequency() || this.isSwarm();
    this.swarm.setVisible(this.isSwarm());
    if (!this.isSwarm()) document.body.classList.remove("sw-terminals");
    document.body.classList.toggle("mc-board-open", this.isMission() && this.boardOpen);
    if (!this.isFrequency()) {
      for (const runtime of this.workspaceViews.values()) {
        for (const pane of runtime.panes) pane.container.classList.remove("is-on-air");
      }
    }
    if (overview) {
      // Both overviews show agents that are not on screen: keep them connected.
      this.mountRunningWorkspaces();
      if (this.boardTimer === null) {
        this.boardTimer = window.setInterval(() => {
          if (!document.hidden) this.scheduleMission();
        }, 2000);
      }
    } else if (this.boardTimer !== null) {
      window.clearInterval(this.boardTimer);
      this.boardTimer = null;
    }
    if (this.isMission()) this.renderMission();
    if (this.isFrequency()) this.renderFrequency();
    else this.syncCarrier();
    // The stage was hidden or resized: refit the visible terminals.
    requestAnimationFrame(() => {
      const active = this.activeWorkspace();
      const runtime = active ? this.workspaceViews.get(active.id) : undefined;
      for (const pane of runtime?.panes ?? []) pane.terminal?.refresh();
    });
  }

  private setBoardOpen(open: boolean): void {
    if (this.boardOpen === open) {
      this.syncUiTheme();
      return;
    }
    this.boardOpen = open;
    if (open && this.boardMaximized) {
      const { workspaceId, index } = this.boardMaximized;
      const runtime = this.workspaceViews.get(workspaceId);
      if (runtime?.maximizedPane === index) this.toggleMaximizePane(runtime, index);
      this.boardMaximized = null;
    }
    this.syncUiTheme();
  }

  /** Connect every workspace that has running sessions so its cards are live. */
  private mountRunningWorkspaces(): void {
    const state = this.store.get();
    for (const workspace of state.workspaces) {
      if (this.workspaceViews.has(workspace.id)) continue;
      if (!this.sessionsByWorkspace.get(workspace.id)?.size) continue;
      const runtime = this.ensureWorkspaceRuntime(workspace);
      runtime.grid.hidden = workspace.id !== state.activeWorkspaceId || this.boardOpen;
    }
  }

  private openPaneFromBoard(workspaceId: string, index: number): void {
    // Hopping between agents (dock, lane, notification): put the pane the
    // board maximised before back into its grid first.
    const previous = this.boardMaximized;
    if (previous && (previous.workspaceId !== workspaceId || previous.index !== index)) {
      const prevRuntime = this.workspaceViews.get(previous.workspaceId);
      if (prevRuntime?.maximizedPane === previous.index) this.toggleMaximizePane(prevRuntime, previous.index);
      this.boardMaximized = null;
    }
    this.setBoardOpen(false);
    this.openWorkspace(workspaceId);
    this.markPaneSeen(workspaceId, index);
    const runtime = this.workspaceViews.get(workspaceId);
    if (!runtime) return;
    if (runtime.panes.length > 1 && runtime.maximizedPane !== index) {
      this.toggleMaximizePane(runtime, index);
      this.boardMaximized = { workspaceId, index };
    }
    // openWorkspace focuses the first terminal on the next frame; win that race.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => runtime.panes[index]?.terminal?.show(true)),
    );
  }

  private markPaneSeen(workspaceId: string, index: number): void {
    const sessionId = this.workspaceViews.get(workspaceId)?.panes[index]?.session?.session_id;
    if (sessionId) this.seenAt.set(sessionId, Date.now());
  }

  private async confirmStopFromBoard(workspaceId: string): Promise<void> {
    const workspace = this.store.get().workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    this.confirmDialog.setCopy(
      `Stop every agent in "${workspace.name}"?`,
      "Their terminals close. The workspace and its layout are kept.",
      "Stop all",
    );
    if (!(await this.confirmDialog.ask())) return;
    this.stopWorkspace(workspace);
  }

  private startPaneFromBoard(workspaceId: string, index: number): void {
    const workspace = this.store.get().workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    const runtime = this.ensureWorkspaceRuntime(workspace);
    const pane = runtime.panes[index];
    if (!pane) return;
    if (pane.terminal) void this.restartPane(runtime, index);
    else void this.startPane(workspace, index, runtime);
  }

  private scheduleMission(): void {
    if ((!this.isMission() && !this.isFrequency()) || this.missionFrame !== null) return;
    this.missionFrame = requestAnimationFrame(() => {
      this.missionFrame = null;
      if (this.isMission()) this.renderMission();
      if (this.isFrequency()) this.renderFrequency();
    });
  }

  private renderMission(): void {
    if (!this.isMission()) return;
    this.mission.render(this.buildOverview());
  }

  private renderFrequency(): void {
    if (!this.isFrequency()) return;
    const before = this.tunedKey();
    this.ensureTuned();
    const after = this.tunedKey();
    this.applyOnAir();
    this.frequency.render({ ...this.buildOverview(), tunedKey: after || null });
    this.syncCarrier();
    if (before !== after && this.tuned) {
      const pane = this.workspaceViews.get(this.tuned.workspaceId)?.panes[this.tuned.index];
      requestAnimationFrame(() => {
        pane?.terminal?.refresh();
        pane?.terminal?.show(true);
      });
    }
  }

  private tunedKey(): string {
    return this.tuned ? `${this.tuned.workspaceId}:${this.tuned.index}` : "";
  }

  /** Keep a station selected on the active band. */
  private ensureTuned(): void {
    const state = this.store.get();
    const workspace = state.workspaces.find((item) => item.id === state.activeWorkspaceId);
    if (!workspace) {
      this.tuned = null;
      return;
    }
    if (this.tuned?.workspaceId === workspace.id && this.tuned.index < workspace.slots) return;
    let index = 0;
    const runtime = this.workspaceViews.get(workspace.id);
    const sessions = this.sessionsByWorkspace.get(workspace.id);
    for (let i = 0; i < workspace.slots; i += 1) {
      const pane = runtime?.panes[i];
      if (pane?.terminal || pane?.starting || sessions?.has(i)) {
        index = i;
        break;
      }
    }
    this.tuned = { workspaceId: workspace.id, index };
  }

  /** Glass speaker and carriers for the whole Frequency layout. */
  private syncCarrier(): void {
    const on = this.isFrequency();
    const changed = document.body.classList.contains("fq-carrier") !== on;
    document.body.classList.toggle("fq-carrier", on);
    this.waves.setActive(on);
    if (!changed) return;
    for (const runtime of this.workspaceViews.values()) {
      for (const pane of runtime.panes) pane.terminal?.applyAppearance(this.prefs.terminalFontSize);
    }
  }

  private applyOnAir(): void {
    const key = this.tunedKey();
    for (const runtime of this.workspaceViews.values()) {
      for (const pane of runtime.panes) {
        pane.container.classList.toggle("is-on-air", `${runtime.workspace.id}:${pane.index}` === key);
      }
    }
  }

  private tuneTo(workspaceId: string, index: number): void {
    const workspace = this.store.get().workspaces.find((item) => item.id === workspaceId);
    if (!workspace || index < 0 || index >= workspace.slots) return;
    this.tuned = { workspaceId, index };
    if (this.store.get().activeWorkspaceId !== workspaceId) {
      this.openWorkspace(workspaceId);
      return;
    }
    this.renderFrequency();
    const pane = this.workspaceViews.get(workspaceId)?.panes[index];
    requestAnimationFrame(() => {
      pane?.terminal?.refresh();
      pane?.terminal?.show(true);
    });
  }

  private tuneBy(delta: number): void {
    const seats = this.store.get().workspaces.flatMap((workspace) =>
      Array.from({ length: workspace.slots }, (_, index) => ({ id: workspace.id, index })),
    );
    if (!seats.length) return;
    const current = this.tuned
      ? seats.findIndex((seat) => seat.id === this.tuned?.workspaceId && seat.index === this.tuned?.index)
      : 0;
    const next = seats[(Math.max(0, current) + delta + seats.length) % seats.length];
    if (!next) return;
    this.tuneTo(next.id, next.index);
  }

  /** Radio scan: jump to the next station that needs you, else one that finished. */
  private scanStations(): void {
    const model = this.buildOverview();
    const seats = model.workspaces.flatMap((workspace) =>
      workspace.panes.map((pane) => ({ workspaceId: workspace.workspace.id, index: pane.index, pane })),
    );
    if (!seats.length) {
      this.frequency.notice("Nothing on the dial");
      return;
    }
    const here = this.tunedKey();
    const start = Math.max(0, seats.findIndex((seat) => `${seat.workspaceId}:${seat.index}` === here));
    const order = seats.map((_, i) => seats[(start + 1 + i) % seats.length]).filter((seat) => `${seat.workspaceId}:${seat.index}` !== here);
    const target =
      order.find((seat) => seat.pane.status === "waiting") ??
      order.find((seat) => seat.pane.unseen && seat.pane.status === "idle");
    if (!target) {
      this.frequency.notice("No one else is calling");
      return;
    }
    this.tuneTo(target.workspaceId, target.index);
  }

  /** The dial moved: static on the waves, a quick lock-in on the speaker. */
  private onSeek(): void {
    this.waves.seek();
    this.stage.classList.add("fq-locking");
    window.setTimeout(() => this.stage.classList.remove("fq-locking"), 520);
  }

  private powerTuned(): void {
    const tuned = this.tuned;
    if (!tuned) return;
    const workspace = this.store.get().workspaces.find((item) => item.id === tuned.workspaceId);
    if (!workspace) return;
    const runtime = this.ensureWorkspaceRuntime(workspace);
    const pane = runtime.panes[tuned.index];
    if (!pane || pane.starting) return;
    if (pane.terminal) this.stopPane(runtime, tuned.index);
    else void this.startPane(workspace, tuned.index, runtime);
  }

  private buildOverview(): MCModel {
    const state = this.store.get();
    const agentsById = new Map(state.agents.map((agent) => [agent.id, agent]));
    const folderNames = new Map(this.workspaceFolders.map((folder) => [folder.id, folder.name]));
    const now = Date.now();
    const liveSessions = new Set<string>();
    const workspaces: MCWorkspace[] = state.workspaces.map((workspace) => {
      // Panes on screen right now count as seen.
      const tunedHere = this.isFrequency() && this.tuned?.workspaceId === workspace.id;
      const onScreen = this.isFrequency()
        ? Boolean(tunedHere) && !document.hidden
        : !this.boardOpen && workspace.id === state.activeWorkspaceId && !document.hidden;
      const runtime = this.workspaceViews.get(workspace.id);
      const restored = this.sessionsByWorkspace.get(workspace.id);
      const panes: MCPane[] = [];
      for (let index = 0; index < workspace.slots; index += 1) {
        const agent = agentsById.get(workspace.panes[index]);
        const pane = runtime?.panes[index];
        const session = pane?.session ?? restored?.get(index) ?? null;
        let status: MCStatus;
        let line = "";
        let lastActivity = 0;
        let unseen = false;
        let activity: number[] = [];
        let prompt = "";
        const terminal = pane?.terminal ?? null;
        if (pane?.starting) {
          status = "starting";
        } else if (terminal) {
          const phase = terminal.connection;
          status =
            phase === "ended"
              ? "exited"
              : phase === "lost"
                ? "lost"
                : phase === "live"
                  ? terminal.isBusy
                    ? "working"
                    : (prompt = terminal.inputPrompt())
                      ? "waiting"
                      : "idle"
                  : "connecting";
          line = prompt || terminal.previewLine();
          activity = terminal.activity();
          lastActivity = terminal.lastOutputAt;
          const sessionId = pane?.session?.session_id;
          if (sessionId) {
            liveSessions.add(sessionId);
            const visible = this.isFrequency()
              ? Boolean(tunedHere) && this.tuned?.index === index && !document.hidden
              : onScreen && (runtime?.maximizedPane === null || runtime?.maximizedPane === index);
            // First sighting is a baseline, with a short grace for the burst
            // a terminal prints as it connects: only later output counts as new.
            if (!this.seenAt.has(sessionId)) this.seenAt.set(sessionId, now + 3000);
            else if (visible) this.seenAt.set(sessionId, now);
            unseen = lastActivity > (this.seenAt.get(sessionId) ?? now);
          }
        } else if (session && !runtime) {
          status = "connecting"; // running, not mounted yet
        } else {
          status = agent ? "off" : "missing";
        }
        panes.push({
          index,
          agent,
          agentName: agent?.name ?? session?.agent_name ?? "Agent removed",
          status,
          line,
          lastActivity,
          unseen,
          activity,
          startedAt: session && status !== "off" && status !== "missing" ? session.started_at * 1000 : 0,
          error: pane?.error,
        });
      }
      return { workspace, panes, folderName: folderNames.get(workspace.folder_id) ?? "" };
    });
    for (const sessionId of [...this.seenAt.keys()]) {
      if (!liveSessions.has(sessionId)) this.seenAt.delete(sessionId);
    }
    let focusedKey: string | null = null;
    if (this.isFrequency()) {
      focusedKey = this.tunedKey() || null;
    } else {
      const activeRuntime = state.activeWorkspaceId ? this.workspaceViews.get(state.activeWorkspaceId) : undefined;
      if (!this.boardOpen && activeRuntime) {
        const index = activeRuntime.maximizedPane ?? (activeRuntime.panes.length === 1 ? 0 : null);
        if (index !== null) focusedKey = `${activeRuntime.workspace.id}:${index}`;
      }
    }
    return {
      workspaces,
      activeWorkspaceId: state.activeWorkspaceId,
      boardOpen: this.boardOpen,
      focusedKey,
    };
  }

  private openSettings(): void {
    this.settingsDialog.open(this.prefs, this.store.get().settings.global_cwd);
  }

  private updatePreferences(next: UIPreferences): void {
    const themeChanged = next.uiTheme !== this.prefs.uiTheme;
    this.prefs = { ...next };
    savePreferences(this.prefs);
    applyPreferences(this.prefs);
    this.waves.setMergeThresholdPercent(this.prefs.frequencyMergeThreshold);
    if (themeChanged) {
      this.boardOpen = true;
      this.syncUiTheme();
      // Avatars differ per UI theme (emblems vs uploaded logos): redraw them.
      for (const runtime of this.workspaceViews.values()) {
        for (const pane of runtime.panes) pane.terminal?.refreshAvatar();
      }
      this.render(this.store.get());
    } else if (this.prefs.uiTheme === "swarm") {
      this.render(this.store.get()); // e.g. the swarm agent limit changed
    }
    this.syncZenUI();
    this.renderHeroThemes();
    for (const runtime of this.workspaceViews.values()) {
      for (const pane of runtime.panes) {
        pane.terminal?.applyAppearance(this.prefs.terminalFontSize);
      }
    }
  }

  private toggleZenMode(): void {
    this.updatePreferences({ ...this.prefs, zenMode: !this.prefs.zenMode });
    this.settingsDialog.syncExternal(this.prefs, this.store.get().settings.global_cwd);
  }

  private syncZenUI(): void {
    this.zenBtn.classList.toggle("is-active", this.prefs.zenMode);
    this.zenBtn.setAttribute("aria-pressed", String(this.prefs.zenMode));
    this.frequency.setZen(this.prefs.zenMode);
    requestAnimationFrame(() => {
      const active = this.activeWorkspace();
      if (!active) return;
      const runtime = this.workspaceViews.get(active.id);
      if (runtime) {
        for (const pane of runtime.panes) pane.terminal?.refresh();
      }
    });
  }

  private renderHeroThemes(): void {
    this.heroThemeBar.replaceChildren();
    const current = getThemeSpec(this.prefs.theme);
    const modeToggle = el("button", {
      class: "hero-theme-pill hero-mode-toggle",
      text: current.mode === "dark" ? "Dark" : "Light",
      attrs: { type: "button", title: "Toggle Dark / Light mode" },
    });
    modeToggle.addEventListener("click", () => {
      const fam = THEME_FAMILIES.find((f) => f.family === current.family) ?? THEME_FAMILIES[0];
      this.updatePreferences({
        ...this.prefs,
        theme: current.mode === "dark" ? fam.light.id : fam.dark.id,
      });
    });
    this.heroThemeBar.append(modeToggle);

    for (const fam of THEME_FAMILIES) {
      const spec = current.mode === "light" ? fam.light : fam.dark;
      const dot = el("i");
      dot.style.background = spec.swatches[2];
      const btn = el("button", {
        class: `hero-theme-pill ${current.family === fam.family ? "is-selected" : ""}`,
        attrs: { type: "button", title: `${spec.name} — ${spec.tagline}` },
        children: [dot, el("span", { text: fam.label })],
      });
      btn.addEventListener("click", () => {
        this.updatePreferences({ ...this.prefs, theme: spec.id });
      });
      this.heroThemeBar.append(btn);
    }
  }

  private openCommandPalette(): void {
    const state = this.store.get();
    const active = this.activeWorkspace();
    const items: PaletteItem[] = [];

    items.push({
      id: "act:new-ws",
      group: "Actions",
      label: "New workspace",
      shortcut: shortcutLabel("Cmd+↵"),
      run: () => void this.openWorkspaceDialog(),
    });
    if (active) {
      items.push({
        id: "act:edit-ws",
        group: "Actions",
        label: `Edit workspace "${active.name}"`,
        hint: this.isMission() ? "Name, emblem, layout & agents" : "Name, logo, layout & agents",
        run: () => this.openEditWorkspace(active),
      });
      items.push({
        id: "act:start-all",
        group: "Actions",
        label: `Start all panes in "${active.name}"`,
        run: () => void this.startWorkspace(active),
      });
      items.push({
        id: "act:stop-all",
        group: "Actions",
        label: `Stop all panes in "${active.name}"`,
        run: () => this.stopWorkspace(active),
      });
      items.push({
        id: "act:reset-splits",
        group: "Actions",
        label: "Reset pane split sizes",
        run: () => this.resetAllGridSplits(),
      });
    }
    items.push({
      id: "act:settings",
      group: "Actions",
      label: "Open Settings",
      hint: "Themes, palettes, font size",
      shortcut: "Ctrl+,",
      run: () => this.openSettings(),
    });
    const curSpec = getThemeSpec(this.prefs.theme);
    items.push({
      id: "act:toggle-mode",
      group: "Actions",
      label: curSpec.mode === "dark" ? "Switch to Light mode" : "Switch to Dark mode",
      hint: curSpec.familyName,
      run: () => {
        const fam = THEME_FAMILIES.find((f) => f.family === curSpec.family) ?? THEME_FAMILIES[0];
        const nextTheme = curSpec.mode === "dark" ? fam.light : fam.dark;
        this.updatePreferences({ ...this.prefs, theme: nextTheme.id });
        this.toaster.show(`Switched to ${nextTheme.name}`, "info");
      },
    });
    items.push({
      id: "act:zen",
      group: "Actions",
      label: this.prefs.zenMode ? "Exit Zen mode" : "Enter Zen mode",
      shortcut: "Ctrl+Shift+Z",
      run: () => this.toggleZenMode(),
    });
    items.push({
      id: "act:sidebar",
      group: "Actions",
      label: this.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
      run: () => this.toggleSidebar(),
    });
    items.push({
      id: "act:add-agent",
      group: "Actions",
      label: "Add new agent",
      run: () => this.openAddAgent(),
    });
    if (native) {
      items.push({
        id: "act:open-project",
        group: "Actions",
        label: "Switch project folder…",
        run: () => void native?.openProject(),
      });
    }

    for (const ws of state.workspaces) {
      items.push({
        id: `ws:${ws.id}`,
        group: "Workspaces",
        label: ws.name,
        hint: layoutShort(ws.slots),
        keywords: ws.cwd,
        run: () => this.openWorkspace(ws.id),
      });
    }

    if (this.isMission()) {
      items.push({
        id: "act:board",
        group: "Actions",
        label: "Show Mission Control board",
        run: () => this.setBoardOpen(true),
      });
    }
    if (this.isFrequency()) {
      items.push({
        id: "act:tune-next",
        group: "Actions",
        label: "Tune to the next station",
        hint: "Frequency",
        shortcut: "Ctrl+Shift+→",
        run: () => this.tuneBy(1),
      });
      items.push({
        id: "act:scan",
        group: "Actions",
        label: "Scan for a station that needs you",
        hint: "Frequency",
        shortcut: "Ctrl+Shift+S",
        run: () => this.scanStations(),
      });
      items.push({
        id: "act:tune-prev",
        group: "Actions",
        label: "Tune to the previous station",
        shortcut: "Ctrl+Shift+←",
        run: () => this.tuneBy(-1),
      });
    }
    for (const uiTheme of UI_THEMES) {
      items.push({
        id: `ui:${uiTheme.id}`,
        group: "Themes",
        label: `Theme: ${uiTheme.name}${uiTheme.id === this.prefs.uiTheme ? " (current)" : ""}`,
        hint: uiTheme.tagline,
        run: () => {
          this.updatePreferences({ ...this.prefs, uiTheme: uiTheme.id });
          this.settingsDialog.syncExternal(this.prefs, this.store.get().settings.global_cwd);
          this.toaster.show(`Theme: ${uiTheme.name}`, "info");
        },
      });
    }

    for (const theme of THEMES) {
      items.push({
        id: `theme:${theme.id}`,
        group: "Color Palettes",
        label: `Palette: ${theme.name}`,
        hint: theme.tagline,
        run: () => {
          this.updatePreferences({ ...this.prefs, theme: theme.id });
          this.toaster.show(`Theme set to ${theme.name}`, "info");
        },
      });
    }

    const surfaces: Array<[SurfaceStyle, string]> = [
      ["studio", "Studio Hairline"],
      ["floating", "Floating Islands"],
      ["glass", "Atmospheric Glass"],
    ];
    for (const [surfId, surfLabel] of surfaces) {
      items.push({
        id: `surf:${surfId}`,
        group: "Surface Styles",
        label: `Surface: ${surfLabel}`,
        run: () => {
          this.updatePreferences({ ...this.prefs, surface: surfId });
          this.toaster.show(`Surface style: ${surfLabel}`, "info");
        },
      });
    }

    for (const agent of this.visibleAgents(state.agents)) {
      items.push({
        id: `agent:${agent.id}`,
        group: "Quick Launch Agent",
        label: `Launch ${agent.name}`,
        hint: agent.builtin ? "Built-in" : agent.command,
        run: () => void this.quickWorkspace(agent),
      });
    }

    this.commandPalette.open(items);
  }

  private openHelp(): void {
    if (!this.helpDialog.open) this.helpDialog.showModal();
  }
}

function renderFatal(root: HTMLElement, err: unknown): void {
  const retry = el("button", {
    class: "btn btn-primary",
    text: "Reload",
    attrs: { type: "button" },
  });
  retry.addEventListener("click", () => location.reload());
  root.replaceChildren(
    el("div", {
      class: "fatal",
      children: [
        el("div", {
          class: "fatal-mark",
          children: [el("img", { attrs: { src: "/logo.png", alt: "" } })],
        }),
        el("h1", { text: "Zani Harness could not start" }),
        el("p", { text: messageOf(err) }),
        retry,
      ],
    }),
  );
}

export async function boot(): Promise<void> {
  const root = document.getElementById("app");
  if (!root) return;
  try {
    const app = new HarnessApp(root);
    app.start();
  } catch (err) {
    renderFatal(root, err);
  }
}

/** Columns × rows for a pane grid. The classic layouts up to 8; past that (Swarm can hold up to 30), close to square. */
function gridShape(slots: number): [number, number] {
  if (slots <= 1) return [1, 1];
  if (slots === 2) return [2, 1];
  if (slots <= 4) return [2, 2];
  if (slots <= 6) return [3, 2];
  if (slots <= 8) return [4, 2];
  const cols = Math.ceil(Math.sqrt(slots));
  return [cols, Math.ceil(slots / cols)];
}
