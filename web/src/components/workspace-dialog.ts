import type { Agent } from "../api";
import { el } from "../dom";
import { layoutLabel, messageOf } from "../format";
import { createAvatar } from "./avatar";

export type WorkspaceConfig = {
  name: string;
  slots: number;
  panes: string[];
};

const SLOT_OPTIONS = [1, 2, 4, 6, 8];

type RowRefs = {
  row: HTMLElement;
  count: HTMLElement;
  minus: HTMLButtonElement;
  plus: HTMLButtonElement;
};

export class WorkspaceDialog {
  readonly dialog: HTMLDialogElement;
  private readonly form: HTMLFormElement;
  private readonly nameInput: HTMLInputElement;
  private readonly slotButtons = new Map<number, HTMLButtonElement>();
  private readonly layoutHint: HTMLElement;
  private readonly list: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly rows = new Map<string, RowRefs>();
  private agents: Agent[] = [];
  private quantities = new Map<string, number>();
  private slots = 4;
  private handler: ((config: WorkspaceConfig) => Promise<boolean>) | null = null;
  private opener: HTMLElement | null = null;
  private submitting = false;

  constructor() {
    this.nameInput = el("input", {
      attrs: {
        name: "name",
        placeholder: "Workspace 1",
        autocomplete: "off",
        maxlength: "80",
      },
    });
    this.layoutHint = el("p", { class: "workspace-layout-hint" });
    this.list = el("div", { class: "ws-agent-list" });
    this.summary = el("div", { class: "ws-summary", attrs: { role: "status" } });
    this.errorEl = el("p", { class: "dialog-error", attrs: { role: "alert" } });
    this.submitBtn = el("button", {
      class: "btn btn-primary",
      text: "Create & start",
      attrs: { type: "submit" },
    });
    const cancelBtn = el("button", {
      class: "btn btn-ghost",
      text: "Cancel",
      attrs: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => this.dialog.close());

    const slotOptions = el("div", { class: "slot-options" });
    for (const count of SLOT_OPTIONS) {
      const button = el("button", {
        class: "slot-option",
        text: String(count),
        attrs: { type: "button", "aria-label": `${count} panes` },
      });
      button.addEventListener("click", () => this.setSlots(count));
      this.slotButtons.set(count, button);
      slotOptions.append(button);
    }

    this.form = el("form", {
      class: "dialog-form workspace-dialog-form",
      children: [
        el("header", {
          class: "dialog-head",
          children: [
            el("h3", { text: "New workspace", attrs: { id: "workspace-dialog-title" } }),
            el("p", {
              text: "Pick the pane count, then give each agent a quantity. The total must match.",
            }),
          ],
        }),
        el("label", { class: "field", children: [el("span", { text: "Name" }), this.nameInput] }),
        el("fieldset", {
          class: "slot-field",
          children: [
            el("legend", { text: "Panes" }),
            slotOptions,
            this.layoutHint,
          ],
        }),
        el("div", {
          class: "ws-list-head",
          children: [
            el("span", { text: "Agents" }),
            el("span", { class: "ws-list-hint", text: "Use + / − to set quantities" }),
          ],
        }),
        this.list,
        this.summary,
        this.errorEl,
        el("div", { class: "dialog-actions", children: [cancelBtn, this.submitBtn] }),
      ],
    });

    this.dialog = el("dialog", {
      class: "dialog workspace-dialog",
      attrs: { "aria-labelledby": "workspace-dialog-title" },
      children: [this.form],
    });

    this.dialog.addEventListener("close", () => {
      this.opener?.focus({ preventScroll: true });
      this.opener = null;
    });
    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.submit();
    });
  }

  onSubmit(handler: (config: WorkspaceConfig) => Promise<boolean>): void {
    this.handler = handler;
  }

  setError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.classList.toggle("is-visible", Boolean(message));
  }

  open(agents: Agent[], defaultName: string): void {
    this.agents = agents;
    this.quantities = new Map(agents.map((agent) => [agent.id, 0]));
    this.slots = 4;
    if (agents.length === 1) this.quantities.set(agents[0].id, this.slots);
    this.nameInput.value = defaultName;
    this.setError("");
    this.submitting = false;
    this.buildRows();
    this.render();
    this.opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!this.dialog.open) this.dialog.showModal();
    this.nameInput.focus();
    this.nameInput.select();
  }

  private buildRows(): void {
    this.list.replaceChildren();
    this.rows.clear();
    if (!this.agents.length) {
      this.list.append(
        el("div", {
          class: "ws-agent-empty",
          children: [
            el("strong", { text: "No agents yet" }),
            el("p", { text: "Add an agent from the sidebar, then create a workspace." }),
          ],
        }),
      );
      return;
    }
    for (const agent of this.agents) {
      const count = el("span", { class: "ws-qty", text: "0" });
      const minus = el("button", {
        class: "icon-btn ws-step",
        text: "−",
        attrs: { type: "button", "aria-label": `Remove one ${agent.name} pane` },
      });
      const plus = el("button", {
        class: "icon-btn ws-step",
        text: "+",
        attrs: { type: "button", "aria-label": `Add one ${agent.name} pane` },
      });
      minus.addEventListener("click", () => {
        const quantity = this.quantities.get(agent.id) ?? 0;
        if (quantity <= 0) return;
        this.quantities.set(agent.id, quantity - 1);
        this.render();
      });
      plus.addEventListener("click", () => {
        if (this.total() >= this.slots) return;
        this.quantities.set(agent.id, (this.quantities.get(agent.id) ?? 0) + 1);
        this.render();
      });
      const row = el("div", {
        class: "ws-agent-row",
        children: [
          createAvatar(agent),
          el("div", {
            class: "ws-agent-meta",
            children: [
              el("strong", { text: agent.name }),
              el("span", { text: agent.builtin ? "Built-in Zani TUI" : agent.command }),
            ],
          }),
          el("div", { class: "ws-stepper", children: [minus, count, plus] }),
        ],
      });
      this.list.append(row);
      this.rows.set(agent.id, { row, count, minus, plus });
    }
  }

  private total(): number {
    let total = 0;
    for (const quantity of this.quantities.values()) total += quantity;
    return total;
  }

  private trimToSlots(): void {
    let total = this.total();
    if (total <= this.slots) return;
    for (let index = this.agents.length - 1; index >= 0 && total > this.slots; index -= 1) {
      const agent = this.agents[index];
      const quantity = this.quantities.get(agent.id) ?? 0;
      const reduce = Math.min(quantity, total - this.slots);
      this.quantities.set(agent.id, quantity - reduce);
      total -= reduce;
    }
  }

  private setSlots(slots: number): void {
    this.slots = slots;
    this.trimToSlots();
    this.render();
  }

  private render(): void {
    for (const [count, button] of this.slotButtons) {
      button.classList.toggle("is-active", count === this.slots);
      button.setAttribute("aria-pressed", String(count === this.slots));
    }
    this.layoutHint.textContent = layoutLabel(this.slots);

    const total = this.total();
    for (const agent of this.agents) {
      const refs = this.rows.get(agent.id);
      if (!refs) continue;
      const quantity = this.quantities.get(agent.id) ?? 0;
      refs.count.textContent = String(quantity);
      refs.row.classList.toggle("is-selected", quantity > 0);
      refs.minus.disabled = quantity <= 0;
      refs.plus.disabled = total >= this.slots;
    }

    const remaining = this.slots - total;
    this.summary.textContent =
      remaining === 0
        ? `${total} / ${this.slots} selected · ${layoutLabel(this.slots)}`
        : `${total} / ${this.slots} selected · choose ${remaining} more`;
    this.summary.classList.toggle("is-ready", remaining === 0 && this.agents.length > 0);
    this.submitBtn.disabled =
      this.submitting || this.agents.length === 0 || total !== this.slots;
  }

  private submit(): void {
    if (this.submitting) return;
    const total = this.total();
    if (total !== this.slots) {
      this.setError(`Select exactly ${this.slots} panes.`);
      return;
    }
    const panes: string[] = [];
    for (const agent of this.agents) {
      const quantity = this.quantities.get(agent.id) ?? 0;
      for (let count = 0; count < quantity; count += 1) panes.push(agent.id);
    }
    if (panes.length !== this.slots) {
      this.setError("Pane selection is incomplete.");
      return;
    }
    if (!this.handler) {
      this.dialog.close();
      return;
    }
    this.submitting = true;
    this.setError("");
    this.render();
    this.handler({ name: this.nameInput.value.trim(), slots: this.slots, panes })
      .then((shouldClose) => {
        if (shouldClose) this.dialog.close();
      })
      .catch((err: unknown) => this.setError(messageOf(err)))
      .finally(() => {
        this.submitting = false;
        this.render();
      });
  }
}
