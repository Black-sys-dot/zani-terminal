import type { Agent, Workspace } from "../api";
import { el } from "../dom";
import { createAvatar } from "./avatar";

export class PaneAgentDialog {
  readonly dialog: HTMLDialogElement;
  private readonly headTitle: HTMLElement;
  private readonly list: HTMLElement;
  private currentWorkspace: Workspace | null = null;
  private currentPaneIndex = 0;
  private onSelectHandler: ((workspace: Workspace, paneIndex: number, agentId: string) => Promise<void>) | null = null;
  private onEditWorkspaceHandler: ((workspace: Workspace) => void) | null = null;
  private opener: HTMLElement | null = null;

  constructor() {
    this.headTitle = el("h3", { text: "Change agent", attrs: { id: "pane-agent-dialog-title" } });
    this.list = el("div", { class: "pane-agent-list" });

    const editAllBtn = el("button", {
      class: "btn btn-ghost btn-sm",
      text: "Workspace layout & all agents…",
      attrs: { type: "button" },
    });
    editAllBtn.addEventListener("click", () => {
      this.dialog.close();
      if (this.currentWorkspace && this.onEditWorkspaceHandler) {
        this.onEditWorkspaceHandler(this.currentWorkspace);
      }
    });

    const cancelBtn = el("button", {
      class: "btn btn-ghost",
      text: "Cancel",
      attrs: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.dialog.close());

    const content = el("div", {
      class: "dialog-form pane-agent-form",
      children: [
        el("header", {
          class: "dialog-head",
          children: [
            this.headTitle,
            el("p", { text: "Choose an agent to run in this pane." }),
          ],
        }),
        this.list,
        el("div", {
          class: "dialog-actions",
          children: [editAllBtn, cancelBtn],
        }),
      ],
    });

    this.dialog = el("dialog", {
      class: "dialog pane-agent-dialog",
      attrs: { "aria-labelledby": "pane-agent-dialog-title" },
      children: [content],
    });

    this.dialog.addEventListener("close", () => {
      this.opener?.focus({ preventScroll: true });
      this.opener = null;
    });
  }

  onSelect(handler: (workspace: Workspace, paneIndex: number, agentId: string) => Promise<void>): void {
    this.onSelectHandler = handler;
  }

  onEditWorkspace(handler: (workspace: Workspace) => void): void {
    this.onEditWorkspaceHandler = handler;
  }

  open(workspace: Workspace, paneIndex: number, agents: readonly Agent[]): void {
    this.currentWorkspace = workspace;
    this.currentPaneIndex = paneIndex;
    const currentAgentId = workspace.panes[paneIndex];
    this.headTitle.textContent = `Change agent for pane ${paneIndex + 1}`;

    this.list.replaceChildren();
    for (const agent of agents) {
      const isCurrent = agent.id === currentAgentId;
      const item = el("button", {
        class: `pane-agent-item ${isCurrent ? "is-selected" : ""}`,
        attrs: { type: "button" },
        children: [
          createAvatar(agent),
          el("div", {
            class: "pane-agent-meta",
            children: [
              el("strong", { text: agent.name }),
              el("span", { text: agent.builtin ? "Built-in Zani TUI" : agent.command || "(no command)" }),
            ],
          }),
          isCurrent ? el("span", { class: "pane-agent-current-badge", text: "Current" }) : el("span"),
        ],
      });
      item.addEventListener("click", async () => {
        this.dialog.close();
        if (this.currentWorkspace && this.onSelectHandler) {
          await this.onSelectHandler(this.currentWorkspace, this.currentPaneIndex, agent.id);
        }
      });
      this.list.append(item);
    }

    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!this.dialog.open) this.dialog.showModal();
  }
}
