import { api, type Agent, type Session, type Settings, type Workspace } from "./api";
import { AgentList } from "./components/agent-list";
import { FormDialog } from "./components/dialog";
import { Toaster } from "./components/toast";
import { WorkspaceDialog } from "./components/workspace-dialog";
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
import { native, nativeInfo, pickNativeFolder } from "./platform";
import { installShortcuts } from "./shortcuts";
import {
  createStore,
  type Connection,
  type PaneSession,
  type State,
} from "./state";
import { SessionTerminal } from "./terminal";

const LS_AGENT = "zani.agent";
const LS_WORKSPACE = "zani.workspace";
const LS_CWDS = "zani.cwds";
const MAX_RECENT_CWDS = 6;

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
};

const SHELL = `
<div class="shell">
  <aside class="sidebar">
    <header class="brand">
      <div class="brand-mark"><img src="/logo.png" alt="" /></div>
      <div class="brand-copy">
        <h1>Zani</h1>
        <p>Harness</p>
      </div>
      <span class="brand-tag" id="brand-tag">local</span>
    </header>

    <div class="project-row">
      <button class="project-chip" id="project-chip" type="button" title="Copy project path">
        <span class="project-icon">${icons.folder}</span>
        <span class="project-path" id="project-path">Loading project…</span>
        <span class="project-copy">${icons.copy}</span>
      </button>
      <button class="icon-btn project-switch" id="project-switch" type="button" title="Open project" aria-label="Open project">${icons.folder}</button>
    </div>

    <div class="section-row">
      <span class="section-title">Workspaces <span class="agent-count" id="workspace-count"></span></span>
      <button class="icon-btn" id="new-workspace" type="button" title="New workspace" aria-label="New workspace">${icons.plus}</button>
    </div>
    <div class="workspace-list" id="workspace-list"></div>

    <div class="section-row">
      <span class="section-title">Agents <span class="agent-count" id="agent-count"></span></span>
      <button class="icon-btn" id="add-agent" type="button" title="Add agent" aria-label="Add agent">${icons.plus}</button>
    </div>
    <div class="agent-list" id="agent-list"></div>

    <footer class="sidebar-foot">
      <div class="cwd-mode" role="group" aria-label="Workspace directory">
        <button class="seg" id="mode-project" type="button" aria-pressed="true">This project</button>
        <button class="seg" id="mode-custom" type="button" aria-pressed="false">Choose…</button>
      </div>
      <button class="btn btn-primary launch-btn" id="new-workspace-btn" type="button">
        ${icons.grid}
        <span>New workspace</span>
        <kbd>${shortcutLabel("Cmd+↵")}</kbd>
      </button>
      <div class="foot-row">
        <button class="link-btn" id="shortcuts-btn" type="button">${icons.keyboard}<span>Shortcuts</span></button>
        <span class="foot-project" id="foot-project"></span>
      </div>
    </footer>
  </aside>

  <main class="main">
    <div class="mobile-bar">
      <button class="icon-btn" id="menu-btn" type="button" aria-label="Open sidebar">${icons.menu}</button>
      <span class="mobile-title">Zani Harness</span>
      <button class="icon-btn" id="mobile-new-workspace" type="button" aria-label="New workspace">${icons.plus}</button>
    </div>

    <div class="workspace-bar" id="workspace-bar" hidden>
      <div class="workspace-heading">
        <span class="workspace-kicker">Workspace</span>
        <strong id="workspace-name"></strong>
        <span class="workspace-meta" id="workspace-meta"></span>
      </div>
      <div class="workspace-actions">
        <button class="btn btn-ghost btn-sm" id="start-all" type="button">${icons.play}<span>Start all</span></button>
        <button class="btn btn-ghost btn-sm" id="stop-all" type="button">${icons.stop}<span>Stop all</span></button>
        <button class="btn btn-ghost btn-sm" id="new-workspace-top" type="button">${icons.plus}<span>New</span></button>
      </div>
    </div>

    <div class="stage" id="stage"></div>

    <section class="empty-state" id="empty-state">
      <div class="hero">
        <div class="hero-copy">
          <p class="kicker">No workspace</p>
          <h2>Run a grid of agents in <span class="hero-project" id="hero-project">this project</span></h2>
          <p class="hero-sub">Choose 1, 2, 4, 6, or 8 panes, assign agents and quantities, and watch the whole workspace at once.</p>
          <div class="hero-actions">
            <button class="btn btn-primary btn-lg" id="hero-new-workspace" type="button">
              ${icons.grid}<span>New workspace</span>
            </button>
            <button class="btn btn-ghost btn-lg" id="hero-add" type="button">
              ${icons.plus}<span>Add agent</span>
            </button>
          </div>
          <dl class="legend">
            <div><dt><kbd>${shortcutLabel("Cmd")}</kbd><kbd>↵</kbd></dt><dd>New workspace</dd></div>
            <div><dt><kbd>Ctrl</kbd><kbd>Tab</kbd></dt><dd>Next workspace</dd></div>
            <div><dt><kbd>Alt</kbd><kbd>1–9</kbd></dt><dd>Jump to workspace</dd></div>
            <div><dt><kbd>?</kbd></dt><dd>All shortcuts</dd></div>
          </dl>
        </div>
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

function buildHelpDialog(): HTMLDialogElement {
  const rows: Array<[string[], string]> = [
    [[shortcutLabel("Cmd"), "↵"], "Create a new workspace"],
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
  private readonly workspaceViews = new Map<string, WorkspaceRuntime>();
  private readonly sessionsByWorkspace = new Map<string, Map<number, PaneSession>>();
  private readonly agentDialog: FormDialog;
  private readonly cwdDialog: FormDialog;
  private readonly confirmDialog: FormDialog;
  private readonly workspaceDialog: WorkspaceDialog;
  private readonly helpDialog: HTMLDialogElement;

  private readonly brandTag: HTMLElement;
  private readonly projectPath: HTMLElement;
  private readonly projectChip: HTMLButtonElement;
  private readonly projectSwitch: HTMLButtonElement;
  private readonly workspaceCount: HTMLElement;
  private readonly agentCount: HTMLElement;
  private readonly addAgentBtn: HTMLButtonElement;
  private readonly modeProject: HTMLButtonElement;
  private readonly modeCustom: HTMLButtonElement;
  private readonly newWorkspaceBtn: HTMLButtonElement;
  private readonly footProject: HTMLElement;
  private readonly menuBtn: HTMLButtonElement;
  private readonly mobileNewWorkspace: HTMLButtonElement;
  private readonly workspaceBar: HTMLElement;
  private readonly workspaceName: HTMLElement;
  private readonly workspaceMeta: HTMLElement;
  private readonly startAllBtn: HTMLButtonElement;
  private readonly stopAllBtn: HTMLButtonElement;
  private readonly stage: HTMLElement;
  private readonly emptyState: HTMLElement;
  private readonly heroProject: HTMLElement;
  private readonly scrim: HTMLElement;

  private launching = false;
  private packaged = false;
  private channel = "production";
  private editingAgent: Agent | null = null;
  private recentCwds = loadRecentCwds();
  private pendingWorkspaceCwd = "";

  constructor(root: HTMLElement) {
    this.root = root;
    root.innerHTML = SHELL;

    this.brandTag = must<HTMLElement>(root, "#brand-tag");
    this.projectPath = must<HTMLElement>(root, "#project-path");
    this.projectChip = must<HTMLButtonElement>(root, "#project-chip");
    this.projectSwitch = must<HTMLButtonElement>(root, "#project-switch");
    this.workspaceCount = must<HTMLElement>(root, "#workspace-count");
    this.agentCount = must<HTMLElement>(root, "#agent-count");
    this.addAgentBtn = must<HTMLButtonElement>(root, "#add-agent");
    this.modeProject = must<HTMLButtonElement>(root, "#mode-project");
    this.modeCustom = must<HTMLButtonElement>(root, "#mode-custom");
    this.newWorkspaceBtn = must<HTMLButtonElement>(root, "#new-workspace-btn");
    this.footProject = must<HTMLElement>(root, "#foot-project");
    this.menuBtn = must<HTMLButtonElement>(root, "#menu-btn");
    this.mobileNewWorkspace = must<HTMLButtonElement>(root, "#mobile-new-workspace");
    this.workspaceBar = must<HTMLElement>(root, "#workspace-bar");
    this.workspaceName = must<HTMLElement>(root, "#workspace-name");
    this.workspaceMeta = must<HTMLElement>(root, "#workspace-meta");
    this.startAllBtn = must<HTMLButtonElement>(root, "#start-all");
    this.stopAllBtn = must<HTMLButtonElement>(root, "#stop-all");
    this.stage = must<HTMLElement>(root, "#stage");
    this.emptyState = must<HTMLElement>(root, "#empty-state");
    this.heroProject = must<HTMLElement>(root, "#hero-project");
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
      onDelete: (workspace) => void this.deleteWorkspace(workspace),
      onAdd: () => void this.openWorkspaceDialog(),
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
    this.helpDialog = buildHelpDialog();
    document.body.append(
      this.agentDialog.element,
      this.cwdDialog.element,
      this.confirmDialog.element,
      this.workspaceDialog.dialog,
      this.helpDialog,
    );

    this.projectSwitch.hidden = !native;
    this.brandTag.textContent = native ? "desktop" : "local";
    this.bindEvents();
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

    this.store.subscribe((state) => this.render(state));
    this.render(this.store.get());
    installShortcuts({
      launch: () => void this.openWorkspaceDialog(),
      cycle: (delta) => this.cycleWorkspace(delta),
      jump: (index) => this.jumpWorkspace(index),
      help: () => this.openHelp(),
    });
  }

  start(): void {
    void this.hydrate();
  }

  private async hydrate(): Promise<void> {
    const info = await nativeInfo();
    this.packaged = info?.packaged ?? false;
    this.channel = info?.channel || "production";
    this.brandTag.textContent =
      this.channel !== "production" ? this.channel : native ? "desktop" : "local";

    let settings: Settings;
    let allAgents: Agent[];
    let workspaces: Workspace[];
    let sessions: Session[];
    try {
      [settings, allAgents, workspaces, sessions] = await Promise.all([
        api.settings(),
        api.agents(),
        api.workspaces(),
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
      this.openWorkspace(active);
    }
  }

  private bindEvents(): void {
    for (const button of [
      this.newWorkspaceBtn,
      this.mobileNewWorkspace,
      must<HTMLButtonElement>(this.root, "#new-workspace"),
      must<HTMLButtonElement>(this.root, "#new-workspace-top"),
      must<HTMLButtonElement>(this.root, "#hero-new-workspace"),
    ]) {
      button.addEventListener("click", () => void this.openWorkspaceDialog());
    }
    for (const button of [
      this.addAgentBtn,
      must<HTMLButtonElement>(this.root, "#hero-add"),
    ]) {
      button.addEventListener("click", () => this.openAddAgent());
    }
    this.startAllBtn.addEventListener("click", () => {
      const workspace = this.activeWorkspace();
      if (workspace) void this.startWorkspace(workspace);
    });
    this.stopAllBtn.addEventListener("click", () => {
      const workspace = this.activeWorkspace();
      if (workspace) this.stopWorkspace(workspace);
    });
    this.modeProject.addEventListener("click", () => void this.setCwdMode(true));
    this.modeCustom.addEventListener("click", () => void this.setCwdMode(false));
    this.projectChip.addEventListener("click", () => void this.copyProjectPath());
    must<HTMLButtonElement>(this.root, "#shortcuts-btn").addEventListener("click", () =>
      this.openHelp(),
    );
    this.menuBtn.addEventListener("click", () => document.body.classList.toggle("nav-open"));
    this.scrim.addEventListener("click", () => document.body.classList.remove("nav-open"));
    this.projectSwitch.addEventListener("click", () => {
      void native?.openProject();
    });
  }

  private render(state: State): void {
    const path = state.settings.project_path;
    this.projectPath.textContent = path ? shortenPath(path, 36) : "Loading project…";
    this.projectPath.parentElement?.setAttribute("title", path || "Project path");
    this.footProject.textContent = path ? basename(path) : "";
    this.heroProject.textContent = path ? basename(path) : "this project";

    const agents = this.visibleAgents(state.agents);
    this.agentCount.textContent = agents.length ? String(agents.length) : "";
    this.workspaceCount.textContent = state.workspaces.length
      ? String(state.workspaces.length)
      : "";
    this.agentList.render(agents, state.selectedAgentId);
    this.workspaceList.render(
      state.workspaces,
      state.activeWorkspaceId,
      this.runningCounts(state.workspaces),
    );

    this.modeProject.classList.toggle("is-active", state.settings.global_cwd);
    this.modeCustom.classList.toggle("is-active", !state.settings.global_cwd);
    this.modeProject.setAttribute("aria-pressed", String(state.settings.global_cwd));
    this.modeCustom.setAttribute("aria-pressed", String(!state.settings.global_cwd));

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
  }

  private renderWorkspaceBar(state: State): void {
    const workspace = state.workspaces.find(
      (item) => item.id === state.activeWorkspaceId,
    );
    if (!workspace) return;
    const count = this.runningCounts(state.workspaces).get(workspace.id) ?? 0;
    const runtime = this.workspaceViews.get(workspace.id);
    const busy = runtime?.starting ?? false;
    this.workspaceName.textContent = workspace.name;
    this.workspaceMeta.textContent = `${layoutShort(workspace.slots)} · ${count}/${workspace.slots} running`;
    this.startAllBtn.disabled = busy || count === workspace.slots;
    this.stopAllBtn.disabled = busy || count === 0;
  }

  private refreshWorkspaceChrome(): void {
    const state = this.store.get();
    this.workspaceList.render(
      state.workspaces,
      state.activeWorkspaceId,
      this.runningCounts(state.workspaces),
    );
    if (state.workspaces.some((workspace) => workspace.id === state.activeWorkspaceId)) {
      this.renderWorkspaceBar(state);
    }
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

  private openWorkspace(id: string): void {
    const state = this.store.get();
    const workspace = state.workspaces.find((item) => item.id === id);
    if (!workspace) return;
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
    requestAnimationFrame(() => {
      for (const pane of runtime.panes) pane.terminal?.show(false);
      runtime.panes.find((pane) => pane.terminal)?.terminal?.show(true);
    });
    document.body.classList.remove("nav-open");
  }

  private ensureWorkspaceRuntime(workspace: Workspace): WorkspaceRuntime {
    const existing = this.workspaceViews.get(workspace.id);
    if (existing) return existing;

    const grid = el("div", {
      class: `workspace-grid grid--${workspace.slots}`,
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
    const runtime: WorkspaceRuntime = {
      workspace,
      grid,
      panes,
      starting: false,
    };
    this.workspaceViews.set(workspace.id, runtime);
    for (let index = 0; index < panes.length; index += 1) {
      const restored = this.sessionsByWorkspace.get(workspace.id)?.get(index);
      if (restored) this.mountPaneSession(runtime, index, restored);
      else this.renderPanePlaceholder(runtime, index);
    }
    return runtime;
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
    });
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

    const head = el("div", {
      class: "pane-placeholder-head",
      children: [
        el("span", { class: `pip ${agent ? "pip--idle" : "pip--lost"}` }),
        el("strong", { text: agent?.name ?? "Agent removed" }),
        el("span", {
          class: "pane-placeholder-state",
          text: error ? "Failed" : agent ? "Idle" : "Missing",
        }),
      ],
    });

    const body = el("div", { class: "pane-placeholder-body" });
    if (!agent) {
      body.append(
        el("p", {
          text: "This agent no longer exists. Delete this workspace and create a new one.",
        }),
      );
      const remove = el("button", {
        class: "btn btn-ghost btn-sm",
        text: "Delete workspace",
        attrs: { type: "button" },
      });
      remove.addEventListener("click", () => void this.deleteWorkspace(workspace));
      body.append(remove);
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
        void this.startPane(workspace, index, runtime);
      });
      body.append(start);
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

  private async deleteWorkspace(workspace: Workspace): Promise<void> {
    this.confirmDialog.setCopy(
      `Delete "${workspace.name}"?`,
      "This stops its running panes and removes the layout. Agents and logos are kept.",
      "Delete workspace",
    );
    const result = await this.confirmDialog.ask();
    if (!result) return;
    try {
      await api.deleteWorkspace(workspace.id);
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
      return;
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
    if (next) this.openWorkspace(next);
    else this.render(this.store.get());
    this.toaster.show(`Deleted "${workspace.name}"`, "success");
  }

  private async openWorkspaceDialog(): Promise<void> {
    const state = this.store.get();
    const agents = this.visibleAgents(state.agents);
    if (!agents.length) {
      this.toaster.show("Add an agent first.", "info");
      this.openAddAgent();
      return;
    }
    let cwd = state.settings.project_path;
    if (!state.settings.global_cwd) {
      const picked = await this.pickCwd();
      if (!picked) return;
      cwd = picked;
    }
    this.pendingWorkspaceCwd = cwd;
    this.workspaceDialog.open(agents, `Workspace ${state.workspaces.length + 1}`);
  }

  private async saveWorkspace(config: {
    name: string;
    slots: number;
    panes: string[];
  }): Promise<boolean> {
    const state = this.store.get();
    try {
      const workspace = await api.createWorkspace({
        name: config.name || `Workspace ${state.workspaces.length + 1}`,
        slots: config.slots,
        cwd: this.pendingWorkspaceCwd || state.settings.project_path,
        panes: config.panes,
      });
      if (!state.settings.global_cwd && this.pendingWorkspaceCwd) {
        this.rememberCwd(this.pendingWorkspaceCwd);
      }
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
    this.modeProject.disabled = true;
    this.modeCustom.disabled = true;
    try {
      const settings = await api.patchSettings(global);
      this.store.set({ settings });
      this.toaster.show(
        global ? "Workspaces use this project" : "Choose a directory for each workspace",
        "info",
      );
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    } finally {
      this.modeProject.disabled = false;
      this.modeCustom.disabled = false;
    }
  }

  private async copyProjectPath(): Promise<void> {
    const path = this.store.get().settings.project_path;
    if (!path) return;
    const ok = await copyText(path);
    this.toaster.show(ok ? "Project path copied" : "Could not copy path", ok ? "success" : "error");
  }

  private async pickCwd(): Promise<string | null> {
    if (native) return pickNativeFolder();
    this.cwdDialog.setDatalist("cwd", this.recentCwds);
    const result = await this.cwdDialog.ask({
      cwd: this.recentCwds[0] ?? this.store.get().settings.project_path,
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
      "A display name and a command that is already on your PATH.",
      "Add agent",
    );
    this.agentDialog.open({ name: "", command: "", logo_path: "" });
  }

  private openEditAgent(agent: Agent): void {
    this.editingAgent = agent;
    this.agentDialog.setCopy("Edit agent", "Update the name, command, or logo path.", "Save changes");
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
    } catch (err) {
      this.toaster.show(messageOf(err), "error");
    }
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
