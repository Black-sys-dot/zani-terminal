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
