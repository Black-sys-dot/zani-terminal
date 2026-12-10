import type { Workspace, WorkspaceFolder } from "../api";
import { el } from "../dom";
import { layoutShort } from "../format";
import { createMiniAvatar, createWorkspaceAvatar } from "./avatar";

export type GuildRailActions = {
  onOpenWorkspace: (workspace: Workspace) => void;
  onSelectFolder: (folder: WorkspaceFolder) => void;
  onDropOnWorkspace: (sourceId: string, targetId: string) => void;
  onDropOnFolder: (sourceId: string, folderId: string) => void;
};

export class GuildRail {
  private readonly host: HTMLElement;
  private readonly actions: GuildRailActions;
  private dragSourceId: string | null = null;

  constructor(host: HTMLElement, actions: GuildRailActions) {
    this.host = host;
    this.actions = actions;
  }

  render(
    workspaces: readonly Workspace[],
    activeId: string | null,
    running: Map<string, number>,
    folders: readonly WorkspaceFolder[],
    busyIds: ReadonlySet<string>,
  ): void {
    const nodes: HTMLElement[] = [];

    // Folder squircles (Discord 2x2 mini-avatar server folders)
    for (const folder of folders) {
      const entries = workspaces.filter((w) => w.folder_id === folder.id);
      const hasActive = entries.some((w) => w.id === activeId);
      const anyRunning = entries.some((w) => (running.get(w.id) ?? 0) > 0);
      const anyBusy = entries.some((w) => busyIds.has(w.id));

      const miniGrid = el("div", { class: "guild-folder-grid" });
      for (const entry of entries.slice(0, 4)) {
        miniGrid.append(createMiniAvatar(entry));
      }

      const btn = el("button", {
        class: "guild-item guild-folder",
        attrs: {
          type: "button",
          "data-rail-label": `${folder.name} (${entries.length})`,
          "aria-label": `Folder ${folder.name}`,
        },
        children: [miniGrid],
      });

      btn.classList.toggle("is-active", hasActive);
      btn.classList.toggle("is-running", anyRunning);
      btn.classList.toggle("is-busy", anyBusy);

      btn.addEventListener("click", () => {
        this.actions.onSelectFolder(folder);
      });

      btn.addEventListener("dragover", (event) => {
        if (!this.dragSourceId) return;
        event.preventDefault();
        event.dataTransfer!.dropEffect = "move";
        btn.classList.add("is-drop-target");
      });
      btn.addEventListener("dragleave", () => {
        btn.classList.remove("is-drop-target");
      });
      btn.addEventListener("drop", (event) => {
        if (!this.dragSourceId) return;
        event.preventDefault();
        btn.classList.remove("is-drop-target");
        const src = this.dragSourceId;
        this.dragSourceId = null;
        this.actions.onDropOnFolder(src, folder.id);
      });

      const wrap = el("div", {
        class: "guild-wrap",
        children: [
          el("span", { class: "guild-pill" }),
          btn,
          anyRunning || anyBusy
            ? el("span", { class: `guild-badge ${anyBusy ? "is-busy" : "is-live"}` })
            : el("span"),
        ],
      });
      wrap.classList.toggle("is-active", hasActive);
      wrap.classList.toggle("is-running", anyRunning);
      nodes.push(wrap);
    }

    // Standalone workspace squircles
    const rootWorkspaces = workspaces.filter((w) => !w.folder_id);
    if (folders.length > 0 && rootWorkspaces.length > 0) {
      nodes.push(el("div", { class: "guild-sep" }));
    }

    for (const ws of rootWorkspaces) {
      const isActive = ws.id === activeId;
      const runCount = running.get(ws.id) ?? 0;
      const isBusy = busyIds.has(ws.id);

      const avatar = createWorkspaceAvatar(ws);
      avatar.classList.add("guild-avatar");

      const btn = el("button", {
        class: "guild-item guild-ws",
        attrs: {
          type: "button",
          draggable: "true",
          "data-rail-label": `${ws.name} · ${layoutShort(ws.slots)}`,
          "aria-label": ws.name,
          "aria-current": isActive ? "true" : "false",
        },
        children: [avatar],
      });

      btn.classList.toggle("is-active", isActive);
      btn.classList.toggle("is-running", runCount > 0);
      btn.classList.toggle("is-busy", isBusy);

      btn.addEventListener("click", () => {
        this.actions.onOpenWorkspace(ws);
      });

      btn.addEventListener("dragstart", (event) => {
        this.dragSourceId = ws.id;
        event.dataTransfer?.setData("text/plain", ws.id);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
        btn.classList.add("is-dragging");
      });
      btn.addEventListener("dragend", () => {
        this.dragSourceId = null;
        btn.classList.remove("is-dragging");
        this.host.querySelectorAll(".is-drop-target").forEach((n) => n.classList.remove("is-drop-target"));
      });
      btn.addEventListener("dragover", (event) => {
        if (!this.dragSourceId || this.dragSourceId === ws.id) return;
        event.preventDefault();
        event.dataTransfer!.dropEffect = "move";
        btn.classList.add("is-drop-target");
      });
      btn.addEventListener("dragleave", () => {
        btn.classList.remove("is-drop-target");
      });
      btn.addEventListener("drop", (event) => {
        if (!this.dragSourceId || this.dragSourceId === ws.id) return;
        event.preventDefault();
        btn.classList.remove("is-drop-target");
        const src = this.dragSourceId;
        this.dragSourceId = null;
        this.actions.onDropOnWorkspace(src, ws.id);
      });

      const wrap = el("div", {
        class: "guild-wrap",
        children: [
          el("span", { class: "guild-pill" }),
          btn,
          runCount > 0 || isBusy
            ? el("span", { class: `guild-badge ${isBusy ? "is-busy" : "is-live"}` })
            : el("span"),
        ],
      });
      wrap.classList.toggle("is-active", isActive);
      wrap.classList.toggle("is-running", runCount > 0);
      nodes.push(wrap);
    }

    this.host.replaceChildren(...nodes);
  }
}
