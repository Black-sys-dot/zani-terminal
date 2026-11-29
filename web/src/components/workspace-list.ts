import type { Workspace, WorkspaceFolder } from "../api";
import { el } from "../dom";
import { layoutShort } from "../format";
import { icons } from "../icons";
import { createMiniAvatar, createWorkspaceAvatar } from "./avatar";

export type WorkspaceListActions = {
  onOpen: (workspace: Workspace) => void;
  onEdit: (workspace: Workspace) => void;
  onDelete: (workspace: Workspace) => void;
  onAdd: () => void;
  onAddFolder: () => void;
  onRenameFolder: (folder: WorkspaceFolder) => void;
  onDeleteFolder: (folder: WorkspaceFolder) => void;
  onDropOnWorkspace: (sourceId: string, targetId: string) => void;
  onDropOnFolder: (sourceId: string, folderId: string) => void;
  onDropToRoot: (sourceId: string) => void;
};

const LS_COLLAPSED_FOLDERS = "zani.collapsed_folders";

export class WorkspaceList {
  private readonly host: HTMLElement;
  private readonly actions: WorkspaceListActions;
  private readonly collapsedFolders = new Set<string>();
  private activeDragSourceId: string | null = null;
  private lastBusyIds: ReadonlySet<string> = new Set();

  constructor(host: HTMLElement, actions: WorkspaceListActions) {
    this.host = host;
    this.actions = actions;
    this.loadCollapsedState();
  }

  private loadCollapsedState(): void {
    try {
      const raw = localStorage.getItem(LS_COLLAPSED_FOLDERS);
      if (raw) {
        const ids = JSON.parse(raw);
        if (Array.isArray(ids)) {
          for (const id of ids) this.collapsedFolders.add(String(id));
        }
      }
    } catch {
      /* ignore storage errors */
    }
  }

  private saveCollapsedState(): void {
    try {
      localStorage.setItem(
        LS_COLLAPSED_FOLDERS,
        JSON.stringify(Array.from(this.collapsedFolders)),
      );
    } catch {
      /* ignore storage errors */
    }
  }

  render(
    workspaces: readonly Workspace[],
    activeId: string | null,
    running: Map<string, number>,
    folders: readonly WorkspaceFolder[],
    busyIds: ReadonlySet<string> = this.lastBusyIds,
  ): void {
    this.lastBusyIds = busyIds;
    if (!workspaces.length) {
      if (this.host.querySelector(".workspace-empty")) return;
      const add = el("button", {
        class: "btn btn-ghost btn-sm",
        text: "New workspace",
        attrs: { type: "button" },
      });
      add.addEventListener("click", this.actions.onAdd);
      this.host.replaceChildren(
        el("div", {
          class: "workspace-empty",
          children: [
            el("span", { class: "agent-empty-mark", html: icons.grid }),
            el("strong", { text: "No workspaces" }),
            el("p", { text: "Create a grid of 1, 2, 4, 6, or 8 agent panes." }),
            add,
          ],
        }),
      );
      return;
    }

    const sections: HTMLElement[] = [];

    // Render each folder group
    for (const folder of folders) {
      const entries = workspaces.filter((w) => w.folder_id === folder.id);
      const isCollapsed = this.collapsedFolders.has(folder.id);

      const section = el("section", {
        class: "workspace-folder-group",
        attrs: { "data-folder-id": folder.id },
      });
      if (isCollapsed) section.classList.add("is-collapsed");

      // Folder head toggle
      const chevron = el("span", {
        class: "workspace-folder-chevron",
        html: isCollapsed ? icons.chevronRight : icons.chevronDown,
      });

      // Standard folder icon (clean folder SVG)
      const folderIcon = el("span", {
        class: "workspace-folder-icon",
        html: icons.folder,
      });

      // Mini preview avatars for collapsed rail view
      const miniGrid = el("div", { class: "workspace-folder-mini-grid" });
      for (const entry of entries.slice(0, 4)) {
        miniGrid.append(createMiniAvatar(entry));
      }

      const folderName = el("span", {
        class: "workspace-folder-name",
        text: folder.name,
      });

      const countBadge = el("span", {
        class: "workspace-folder-count",
        text: String(entries.length),
      });

      const toggleBtn = el("button", {
        class: "workspace-folder-heading",
        attrs: {
          type: "button",
          "aria-expanded": String(!isCollapsed),
          title: `${folder.name} (${entries.length} workspaces) — click to ${isCollapsed ? "expand" : "collapse"}`,
        },
        children: [chevron, folderIcon, miniGrid, folderName, countBadge],
      });
      if (entries.length > 0) {
        toggleBtn.classList.add("has-entries");
      }

      toggleBtn.addEventListener("click", () => {
        if (this.collapsedFolders.has(folder.id)) {
          this.collapsedFolders.delete(folder.id);
        } else {
          this.collapsedFolders.add(folder.id);
        }
        this.saveCollapsedState();
        this.render(workspaces, activeId, running, folders);
      });

      // Drag over folder header to add to folder
      toggleBtn.addEventListener("dragover", (event) => {
        if (!this.activeDragSourceId) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer!.dropEffect = "move";
        toggleBtn.classList.add("drop-target-folder");
      });

      toggleBtn.addEventListener("dragleave", () => {
        toggleBtn.classList.remove("drop-target-folder");
      });

      toggleBtn.addEventListener("drop", (event) => {
        if (!this.activeDragSourceId) return;
        event.preventDefault();
        event.stopPropagation();
        toggleBtn.classList.remove("drop-target-folder");
        const srcId = this.activeDragSourceId;
        this.actions.onDropOnFolder(srcId, folder.id);
      });

      const renameBtn = el("button", {
        class: "workspace-action",
        html: icons.edit,
        attrs: {
          type: "button",
          "data-action": "rename",
          title: `Rename "${folder.name}"`,
          "aria-label": `Rename ${folder.name}`,
        },
      });
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.actions.onRenameFolder(folder);
      });

      const dissolveBtn = el("button", {
        class: "workspace-action",
        text: "×",
        attrs: {
          type: "button",
          "data-action": "ungroup",
          title: `Ungroup "${folder.name}" (keeps workspaces)`,
          "aria-label": `Ungroup ${folder.name}`,
        },
      });
      dissolveBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.actions.onDeleteFolder(folder);
      });

      const folderActions = el("div", {
        class: "workspace-folder-actions",
        children: [renameBtn, dissolveBtn],
      });

      const head = el("div", { class: "workspace-folder-head", children: [toggleBtn, folderActions] });
      section.append(head);

      if (!isCollapsed) {
        const rows = el("div", { class: "workspace-folder-entries" });

        rows.addEventListener("dragover", (event) => {
          if (!this.activeDragSourceId) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer!.dropEffect = "move";
          rows.classList.add("drop-target-folder");
        });

        rows.addEventListener("dragleave", (event) => {
          if (event.relatedTarget && rows.contains(event.relatedTarget as Node)) return;
          rows.classList.remove("drop-target-folder");
        });

        rows.addEventListener("drop", (event) => {
          if (!this.activeDragSourceId) return;
          event.preventDefault();
          event.stopPropagation();
          rows.classList.remove("drop-target-folder");
          const srcId = this.activeDragSourceId;
          this.actions.onDropOnFolder(srcId, folder.id);
        });

        if (!entries.length) {
          rows.append(
            el("div", {
              class: "workspace-folder-empty-hint",
              text: "Drag workspaces here to add them to this folder",
            }),
          );
        } else {
          for (const workspace of entries) {
            rows.append(this.createRow(workspace, activeId, running, busyIds));
          }
        }
        section.append(rows);
      }

      sections.push(section);
    }

    // Root standalone workspaces (not in any folder)
    const rootEntries = workspaces.filter((w) => !w.folder_id);
    const rootSection = el("section", { class: "workspace-root-section" });

    // Drop target to move workspaces OUT of folders to root
    const rootDropZone = el("div", {
      class: "workspace-root-drop-zone",
      text: "Drop here to move out of folder",
    });

    rootDropZone.addEventListener("dragover", (event) => {
      if (!this.activeDragSourceId) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "move";
      rootDropZone.classList.add("drop-target-root");
    });

    rootDropZone.addEventListener("dragleave", () => {
      rootDropZone.classList.remove("drop-target-root");
    });

    rootDropZone.addEventListener("drop", (event) => {
      if (!this.activeDragSourceId) return;
      event.preventDefault();
      event.stopPropagation();
      rootDropZone.classList.remove("drop-target-root");
      const srcId = this.activeDragSourceId;
      this.actions.onDropToRoot(srcId);
    });

    rootSection.append(rootDropZone);

    for (const workspace of rootEntries) {
      rootSection.append(this.createRow(workspace, activeId, running, busyIds));
    }

    sections.push(rootSection);
    this.host.replaceChildren(...sections);
  }

  private createRow(
    workspace: Workspace,
    activeId: string | null,
    running: Map<string, number>,
    busyIds: ReadonlySet<string>,
  ): HTMLElement {
    const avatar = createWorkspaceAvatar(workspace);

    const nameEl = el("strong", {
      class: "workspace-name",
      text: workspace.name,
    });

    const runningCount = running.get(workspace.id) ?? 0;
    const isBusy = busyIds.has(workspace.id);
    const subEl = el("span", {
      class: "workspace-sub",
      text: isBusy
        ? `${layoutShort(workspace.slots)} · streaming`
        : runningCount > 0
          ? `${layoutShort(workspace.slots)} · ${runningCount}/${workspace.slots} running`
          : `${layoutShort(workspace.slots)} · idle`,
    });

    const meta = el("span", {
      class: "workspace-meta",
      children: [nameEl, subEl],
    });

    const card = el("button", {
      class: "workspace-card",
      attrs: {
        type: "button",
        draggable: "true",
        "data-rail-label": workspace.name,
        "aria-current": workspace.id === activeId ? "true" : "false",
        title: `${workspace.name} — ${workspace.cwd}\nDrag onto another workspace to create a folder!`,
      },
      children: [
        avatar,
        meta,
        runningCount > 0 || isBusy
          ? el("span", {
              class: `ws-status-dot ${isBusy ? "is-busy" : "is-live"}`,
              attrs: { title: isBusy ? "Streaming output" : "Running" },
            })
          : el("span"),
      ],
    });

    card.classList.toggle("is-active", workspace.id === activeId);
    card.classList.toggle("is-busy", isBusy);

    // Click handler to open workspace
    card.addEventListener("click", () => {
      this.actions.onOpen(workspace);
    });

    // Native HTML5 Drag and Drop (Discord style)
    card.addEventListener("dragstart", (event) => {
      if (!event.dataTransfer) return;
      this.activeDragSourceId = workspace.id;
      event.dataTransfer.setData("text/plain", workspace.id);
      event.dataTransfer.effectAllowed = "move";
      card.classList.add("is-dragging");
      this.host.classList.add("is-dragging-any");
    });

    card.addEventListener("dragend", () => {
      card.classList.remove("is-dragging");
      this.host.classList.remove("is-dragging-any");
      this.clearAllDropTargets();
      this.activeDragSourceId = null;
    });

    card.addEventListener("dragover", (event) => {
      if (!this.activeDragSourceId || this.activeDragSourceId === workspace.id) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer!.dropEffect = "move";
      card.classList.add("drop-target-workspace");
    });

    card.addEventListener("dragleave", () => {
      card.classList.remove("drop-target-workspace");
    });

    card.addEventListener("drop", (event) => {
      if (!this.activeDragSourceId || this.activeDragSourceId === workspace.id) return;
      event.preventDefault();
      event.stopPropagation();
      card.classList.remove("drop-target-workspace");
      const srcId = this.activeDragSourceId;
      this.actions.onDropOnWorkspace(srcId, workspace.id);
    });

    // Edit button (pencil icon)
    const editBtn = el("button", {
      class: "workspace-action",
      html: icons.edit,
      attrs: {
        type: "button",
        "data-action": "edit",
        title: `Edit ${workspace.name} (name & logo)`,
        "aria-label": `Edit ${workspace.name}`,
      },
    });
    editBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      this.actions.onEdit(workspace);
    });

    // Delete button (×)
    const removeBtn = el("button", {
      class: "workspace-action",
      text: "×",
      attrs: {
        type: "button",
        "data-action": "delete",
        title: `Delete ${workspace.name}`,
        "aria-label": `Delete ${workspace.name}`,
      },
    });
    removeBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      this.actions.onDelete(workspace);
    });

    const cardActions = el("div", {
      class: "workspace-card-actions",
      children: [editBtn, removeBtn],
    });

    const row = el("div", {
      class: "workspace-row",
      attrs: { "data-workspace-id": workspace.id },
      children: [card, cardActions],
    });

    return row;
  }

  private clearAllDropTargets(): void {
    for (const el of this.host.querySelectorAll(".drop-target-workspace, .drop-target-folder, .drop-target-root")) {
      el.classList.remove("drop-target-workspace", "drop-target-folder", "drop-target-root");
    }
  }
}
