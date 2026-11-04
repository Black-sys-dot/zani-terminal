import type { Workspace } from "../api";
import { el, reconcile } from "../dom";
import { layoutShort } from "../format";
import { icons } from "../icons";

export type WorkspaceListActions = {
  onOpen: (workspace: Workspace) => void;
  onDelete: (workspace: Workspace) => void;
  onAdd: () => void;
};

export class WorkspaceList {
  private readonly host: HTMLElement;
  private readonly actions: WorkspaceListActions;

  constructor(host: HTMLElement, actions: WorkspaceListActions) {
    this.host = host;
    this.actions = actions;
  }

  render(
    workspaces: readonly Workspace[],
    activeId: string | null,
    running: Map<string, number>,
  ): void {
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
    this.host.querySelector(".workspace-empty")?.remove();
    reconcile(
      this.host,
      workspaces,
      (workspace) => workspace.id,
      () => this.createRow(),
      (node, workspace) => this.updateRow(node, workspace, activeId, running),
    );
  }

  private createRow(): HTMLElement {
    const card = el("button", {
      class: "workspace-card",
      attrs: { type: "button" },
      children: [
        el("span", { class: "workspace-icon", html: icons.grid }),
        el("span", {
          class: "workspace-meta",
          children: [
            el("strong", { class: "workspace-name" }),
            el("span", { class: "workspace-sub" }),
          ],
        }),
      ],
    });
    const remove = el("button", {
      class: "workspace-delete",
      text: "×",
      attrs: { type: "button", title: "Delete workspace", "aria-label": "Delete workspace" },
    });
    return el("div", { class: "workspace-row", children: [card, remove] });
  }

  private updateRow(
    node: HTMLElement,
    workspace: Workspace,
    activeId: string | null,
    running: Map<string, number>,
  ): void {
    const card = node.querySelector<HTMLButtonElement>(".workspace-card");
    const name = node.querySelector<HTMLElement>(".workspace-name");
    const sub = node.querySelector<HTMLElement>(".workspace-sub");
    const remove = node.querySelector<HTMLButtonElement>(".workspace-delete");
    if (!card || !name || !sub || !remove) return;

    const active = workspace.id === activeId;
    const runningCount = running.get(workspace.id) ?? 0;
    card.classList.toggle("is-active", active);
    card.setAttribute("aria-current", active ? "true" : "false");
    card.title = `${workspace.name} — ${workspace.cwd}`;
    name.textContent = workspace.name;
    sub.textContent =
      runningCount > 0
        ? `${layoutShort(workspace.slots)} · ${runningCount}/${workspace.slots} running`
        : `${layoutShort(workspace.slots)} · idle`;
    card.onclick = () => this.actions.onOpen(workspace);
    remove.setAttribute("aria-label", `Delete ${workspace.name}`);
    remove.onclick = (event) => {
      event.stopPropagation();
      this.actions.onDelete(workspace);
    };
  }
}
