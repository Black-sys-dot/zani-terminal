import type { Agent } from "../api";
import { el, reconcile } from "../dom";
import { icons } from "../icons";
import { fillAvatar } from "./avatar";

export type AgentListActions = {
  onSelect: (agent: Agent) => void;
  onLaunch: (agent: Agent) => void;
  onEdit: (agent: Agent) => void;
  onRemove: (agent: Agent) => void;
  onAdd: () => void;
};

function iconButton(action: string, label: string, icon: string): HTMLButtonElement {
  const button = el("button", {
    class: "icon-btn agent-action",
    html: icon,
    attrs: { type: "button", "data-act": action, title: label, "aria-label": label },
  });
  return button;
}

export class AgentList {
  private readonly host: HTMLElement;
  private readonly actions: AgentListActions;

  constructor(host: HTMLElement, actions: AgentListActions) {
    this.host = host;
    this.actions = actions;
  }

  render(agents: readonly Agent[], selectedId: string | null): void {
    if (!agents.length) {
      if (this.host.querySelector(".agent-empty")) return;
      const add = el("button", {
        class: "btn btn-ghost btn-sm",
        text: "Add an agent",
        attrs: { type: "button" },
      });
      add.addEventListener("click", this.actions.onAdd);
      this.host.replaceChildren(
        el("div", {
          class: "agent-empty",
          children: [
            el("span", { class: "agent-empty-mark", html: icons.terminal }),
            el("strong", { text: "No agents yet" }),
            el("p", { text: "Add a CLI that is already on your PATH." }),
            add,
          ],
        }),
      );
      return;
    }
    this.host.querySelector(".agent-empty")?.remove();
    reconcile(
      this.host,
      agents,
      (agent) => agent.id,
      (agent) => this.createRow(agent),
      (node, agent) => this.updateRow(node, agent, selectedId),
    );
  }

  private createRow(agent: Agent): HTMLElement {
    const card = el("button", {
      class: "agent-card",
      attrs: { type: "button" },
      children: [
        el("span", { class: "agent-avatar" }),
        el("span", {
          class: "agent-meta",
          children: [
            el("strong", { class: "agent-name" }),
            el("span", { class: "agent-cmd" }),
          ],
        }),
      ],
    });
    const actions = el("div", {
      class: "agent-actions",
      children: [
        iconButton("launch", "Launch", icons.play),
        iconButton("edit", "Edit", icons.edit),
        iconButton("remove", "Remove", icons.trash),
      ],
    });
    return el("div", { class: "agent-row", children: [card, actions] });
  }

  private updateRow(node: HTMLElement, agent: Agent, selectedId: string | null): void {
    const card = node.querySelector<HTMLButtonElement>(".agent-card");
    const avatar = node.querySelector<HTMLElement>(".agent-avatar");
    const name = node.querySelector<HTMLElement>(".agent-name");
    const command = node.querySelector<HTMLElement>(".agent-cmd");
    const launch = node.querySelector<HTMLButtonElement>('[data-act="launch"]');
    const edit = node.querySelector<HTMLButtonElement>('[data-act="edit"]');
    const remove = node.querySelector<HTMLButtonElement>('[data-act="remove"]');
    if (!card || !avatar || !name || !command || !launch || !edit || !remove) return;

    const selected = agent.id === selectedId;
    card.dataset.railLabel = agent.name;
    card.classList.toggle("is-selected", selected);
    node.classList.toggle("is-selected", selected);
    card.setAttribute("aria-current", selected ? "true" : "false");
    card.setAttribute(
      "aria-label",
      agent.builtin
        ? `Select ${agent.name}`
        : `Select ${agent.name} (click to edit when selected, right-click to edit)`,
    );
    card.onclick = () => {
      if (selected && !agent.builtin) {
        this.actions.onEdit(agent);
      } else {
        this.actions.onSelect(agent);
      }
    };
    card.oncontextmenu = (event) => {
      event.preventDefault();
      if (!agent.builtin) {
        this.actions.onEdit(agent);
      }
    };
    card.ondblclick = () => this.actions.onLaunch(agent);

    name.textContent = agent.name;
    command.textContent = agent.builtin ? "Built-in Zani TUI" : agent.command || "(no command)";
    const logoKey = `${agent.id}:${agent.name}:${agent.logo_path}:${document.documentElement.dataset.ui ?? ""}`;
    if (avatar.dataset.logo !== logoKey) {
      avatar.dataset.logo = logoKey;
      fillAvatar(avatar, agent);
    }

    launch.onclick = (event) => {
      event.stopPropagation();
      this.actions.onLaunch(agent);
    };
    edit.hidden = agent.builtin;
    remove.hidden = agent.builtin;
    edit.onclick = (event) => {
      event.stopPropagation();
      this.actions.onEdit(agent);
    };
    remove.onclick = (event) => {
      event.stopPropagation();
      this.actions.onRemove(agent);
    };
  }
}
