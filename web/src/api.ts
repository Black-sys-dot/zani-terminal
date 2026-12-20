export type Agent = {
  id: string;
  name: string;
  command: string;
  logo_path: string;
  builtin: boolean;
};

export type Settings = {
  global_cwd: boolean;
  project_path: string;
};

export type Session = {
  session_id: string;
  agent_id: string;
  agent_name: string;
  cwd: string;
  pid: number;
  running: boolean;
  attached: boolean;
  started_at: number;
  exited_at: number | null;
  workspace_id: string;
  pane_index: number | null;
};

export type Workspace = {
  id: string;
  name: string;
  slots: number;
  cwd: string;
  panes: string[];
  pane_cwds: string[];
  /** Model each pane's agent starts on ("" = the CLI's default). */
  pane_models?: string[];
  created_at: number;
  icon: string;
  logo_path: string;
  folder_id: string;
  /** Mission Control emblem choice, "symbol:colour" ("" = from the name). */
  emblem?: string;
};

export type WorkspaceFolder = {
  id: string;
  name: string;
  color?: string;
};

export type WorkspaceInput = {
  name: string;
  slots: number;
  cwd: string | null;
  panes: string[];
  pane_cwds: string[];
  icon?: string;
  logo_path?: string;
  folder_id?: string;
  emblem?: string;
};

export type WorkspacePatch = {
  name?: string;
  slots?: number;
  panes?: string[];
  cwd?: string;
  pane_cwds?: string[];
  icon?: string;
  logo_path?: string;
  folder_id?: string;
  emblem?: string;
};

export type AgentPatch = {
  name?: string;
  command?: string;
  logo_path?: string;
};

const REQUEST_TIMEOUT_MS = 15_000;

function timeoutSignal(): AbortSignal | undefined {
  const api = AbortSignal as unknown as { timeout?: (ms: number) => AbortSignal };
  return typeof api.timeout === "function" ? api.timeout(REQUEST_TIMEOUT_MS) : undefined;
}

async function errorMessage(res: Response): Promise<string> {
  const body = await res.text();
  if (!body) return res.statusText || `HTTP ${res.status}`;
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string" && parsed.detail) return parsed.detail;
    if (Array.isArray(parsed.detail)) {
      const parts = parsed.detail.map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "msg" in item) {
          return String((item as { msg: unknown }).msg);
        }
        return "";
      });
      const joined = parts.filter(Boolean).join("; ");
      if (joined) return joined;
    }
  } catch {
    /* response was not JSON */
  }
  return body;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: timeoutSignal() });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<T>;
}

async function command(url: string, init?: RequestInit): Promise<void> {
  const res = await fetch(url, { ...init, signal: timeoutSignal() });
  if (!res.ok) throw new Error(await errorMessage(res));
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const api = {
  settings: () => request<Settings>("/api/settings"),
  patchSettings: (global_cwd: boolean) =>
    request<Settings>("/api/settings", jsonInit("PATCH", { global_cwd })),
  agents: () => request<Agent[]>("/api/agents"),
  addAgent: (name: string, command: string, logo_path = "") =>
    request<Agent>("/api/agents", jsonInit("POST", { name, command, logo_path })),
  updateAgent: (id: string, patch: AgentPatch) =>
    request<Agent>(`/api/agents/${encodeURIComponent(id)}`, jsonInit("PATCH", patch)),
  removeAgent: (id: string) =>
    command(`/api/agents/${encodeURIComponent(id)}`, { method: "DELETE" }),
  startSession: (
    agent_id: string,
    cwd?: string,
    workspace_id?: string,
    pane_index?: number,
  ) =>
    request<Session>(
      "/api/sessions",
      jsonInit("POST", {
        agent_id,
        cwd: cwd ?? null,
        workspace_id: workspace_id ?? null,
        pane_index: pane_index ?? null,
      }),
    ),
  sessions: () => request<Session[]>("/api/sessions"),
  stopSession: (session_id: string) =>
    command(`/api/sessions/${encodeURIComponent(session_id)}`, { method: "DELETE" }),
  workspaces: () => request<Workspace[]>("/api/workspaces"),
  workspaceFolders: () => request<WorkspaceFolder[]>("/api/workspaces/folders"),
  createWorkspaceFolder: (name: string, color = "") =>
    request<WorkspaceFolder>("/api/workspaces/folders", jsonInit("POST", { name, color })),
  updateWorkspaceFolder: (id: string, patch: { name?: string; color?: string }) =>
    request<WorkspaceFolder>(
      `/api/workspaces/folders/${encodeURIComponent(id)}`,
      jsonInit("PATCH", patch),
    ),
  deleteWorkspaceFolder: (id: string) =>
    command(`/api/workspaces/folders/${encodeURIComponent(id)}`, { method: "DELETE" }),
  reorderWorkspaces: (order: string[]) =>
    request<Workspace[]>("/api/workspaces/order", jsonInit("PUT", order)),
  createWorkspace: (input: WorkspaceInput) =>
    request<Workspace>("/api/workspaces", jsonInit("POST", input)),
  updateWorkspace: (workspace_id: string, patch: WorkspacePatch) =>
    request<Workspace>(
      `/api/workspaces/${encodeURIComponent(workspace_id)}`,
      jsonInit("PATCH", patch),
    ),
  deleteWorkspace: (workspace_id: string) =>
    command(`/api/workspaces/${encodeURIComponent(workspace_id)}`, { method: "DELETE" }),
};

// ------------------------------------------------------------------ Swarm

export type SwarmMember = {
  callsign: string;
  role: "master" | "child";
  agent_id: string;
  agent_name: string;
  command: string;
  pane_index: number;
  color: string;
  linked: boolean;
  link_kind: string;
  session_id: string;
  status: "offline" | "starting" | "online" | "exited";
  activity: "idle" | "working" | "needs-you";
  focus: { path: string; line: number; end_line: number; action: string; what: string; at: number } | null;
  last_call_at: number | null;
  calls: number;
  edits: number;
  kicked_off: boolean;
  pending_nudges: number;
  model?: string;
  /** A model switch asked for mid-run, applied once the agent is between steps. */
  pending_model?: string | null;
};

export type SwarmTask = {
  id: number;
  title: string;
  why: string;
  done_when: string;
  owner: string;
  files: string[];
  depends_on: number[];
  round: number;
  status: "todo" | "doing" | "blocked" | "done" | "failed" | "dropped";
  summary: string;
  created_by: string;
  created_at: number;
  updated_at: number;
};

export type SwarmSnapshot = {
  run: {
    id: string;
    workspace_id: string;
    workspace_name: string;
    goal: string;
    status: "planning" | "building" | "checking" | "fixing" | "done" | "stopped";
    round: number;
    cwd: string;
    check_command: string;
    auto_approve?: boolean;
    /** horizontal: everyone at once. vertical: one task at a time. */
    mode?: SwarmMode;
    created_at: number;
    finished_at: number | null;
    total_edits: number;
    tasks_done: number;
    tasks_total: number;
    discussion_path: string;
  };
  members: SwarmMember[];
  tasks: SwarmTask[];
  decisions: { id: number; text: string; by: string; approved: boolean; at: number }[];
  notes: { at: number; by: string; kind: "note" | "decision" | "gotcha"; text: string; round: number }[];
  messages: { id: number; at: number; from: string; to: string; text: string; kind?: string }[];
  activity: { at: number; by: string; tool: string; summary: string; path: string }[];
  checks: { round: number; command: string; ok: boolean; code: number; output: string; at: number }[];
  files: Record<string, { version: number; last_by: string; at: number; edits: number }>;
  rounds: { round: number; summary: string; at: number }[];
};

export type SwarmFx = {
  kind: "edit" | "focus" | "run" | "note" | "message" | "done" | "assign" | "check" | "finish" | "restart" | "model";
  pane?: number;
  model?: string;
  by?: string;
  path?: string;
  line?: number;
  end_line?: number;
  action?: string;
  version?: number;
  snippet?: string;
  to?: string;
  text?: string;
  task?: number;
  title?: string;
  files?: string[];
  state?: string;
  ok?: boolean | null;
  command?: string;
  output?: string;
  round?: number;
  at: number;
};

export type SwarmFile = { path: string; text: string; exists: boolean; version: number; too_large?: boolean; binary?: boolean };

export type SwarmMode = "horizontal" | "vertical";

export type ModelChoice = { id: string; label: string; default: boolean };
export type ModelList = { kind: string; models: ModelChoice[]; note: string };
export type RosterPane = { agent_id: string; cwd: string; model: string };

export const swarmApi = {
  models: (agentId: string, refresh = false) =>
    request<ModelList>(`/api/swarm/models/${encodeURIComponent(agentId)}${refresh ? "?refresh=true" : ""}`),
  setModel: (workspaceId: string, pane: number, model: string) =>
    request<{ applied: "saved" | "same" | "queued"; model: string; workspace: Workspace }>(
      `/api/swarm/${encodeURIComponent(workspaceId)}/model`,
      jsonInit("POST", { pane, model }),
    ),
  setRoster: (workspaceId: string, panes: RosterPane[]) =>
    request<{ workspace: Workspace }>(
      `/api/swarm/${encodeURIComponent(workspaceId)}/roster`,
      jsonInit("PUT", { panes }),
    ),
  state: (workspaceId: string) =>
    request<{ snapshot: SwarmSnapshot | null }>(`/api/swarm/${encodeURIComponent(workspaceId)}`),
  start: (workspaceId: string, goal: string, master_pane: number, check_command: string, auto_approve: boolean, mode: SwarmMode) =>
    request<{ snapshot: SwarmSnapshot }>(
      `/api/swarm/${encodeURIComponent(workspaceId)}/start`,
      jsonInit("POST", { goal, master_pane, check_command, auto_approve, mode }),
    ),
  setMode: (workspaceId: string, mode: SwarmMode) =>
    request<{ live: boolean; mode: SwarmMode }>(
      `/api/swarm/${encodeURIComponent(workspaceId)}/mode`,
      jsonInit("POST", { mode }),
    ),
  stop: (workspaceId: string) =>
    command(`/api/swarm/${encodeURIComponent(workspaceId)}/stop`, { method: "POST" }),
  continueRun: (workspaceId: string, text: string) =>
    command(`/api/swarm/${encodeURIComponent(workspaceId)}/continue`, jsonInit("POST", { to: "master", text })),
  say: (workspaceId: string, to: string, text: string) =>
    command(`/api/swarm/${encodeURIComponent(workspaceId)}/say`, jsonInit("POST", { to, text })),
  attach: (workspaceId: string, file: Blob, name: string) =>
    request<{ path: string }>(
      `/api/swarm/${encodeURIComponent(workspaceId)}/attach?name=${encodeURIComponent(name)}`,
      { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file },
    ),
  tree: (workspaceId: string) =>
    request<{ files: string[] }>(`/api/swarm/${encodeURIComponent(workspaceId)}/tree`),
  file: (workspaceId: string, path: string) =>
    request<SwarmFile>(
      `/api/swarm/${encodeURIComponent(workspaceId)}/file?path=${encodeURIComponent(path)}`,
    ),
  socketUrl: (workspaceId: string) => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/ws/swarm/${encodeURIComponent(workspaceId)}`;
  },
};
