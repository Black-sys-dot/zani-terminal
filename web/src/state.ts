import type { Agent, Session, Settings, Workspace } from "./api";

export type Connection = "idle" | "connecting" | "live" | "ended" | "lost";

export type PaneSession = Session & {
  phase: Connection;
  note?: string;
};

export type State = {
  settings: Settings;
  agents: Agent[];
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  selectedAgentId: string | null;
  booted: boolean;
};

type Listener = (state: State) => void;

const initialState: State = {
  settings: { global_cwd: true, project_path: "" },
  agents: [],
  workspaces: [],
  activeWorkspaceId: null,
  selectedAgentId: null,
  booted: false,
};

export function createStore() {
  let state: State = initialState;
  const listeners = new Set<Listener>();

  return {
    get(): State {
      return state;
    },
    set(patch: Partial<State> | ((current: State) => Partial<State>)): void {
      const next = typeof patch === "function" ? patch(state) : patch;
      state = { ...state, ...next };
      for (const listener of listeners) listener(state);
    },
    subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export type Store = ReturnType<typeof createStore>;
