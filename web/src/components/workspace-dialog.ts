import type { Agent, Workspace } from "../api";
import { el } from "../dom";
import { layoutLabel, messageOf } from "../format";
import { icons } from "../icons";
import { pickNativeImage } from "../platform";
import { WORKSPACE_PRESETS } from "../workspace-icons";
import { createAvatar, fillWorkspaceAvatar } from "./avatar";
import { EmblemPicker } from "./emblem-picker";

export type WorkspaceConfig = {
  name: string;
  slots: number;
  cwd: string;
  panes: string[];
  paneCwds: string[];
  icon: string;
  logo_path: string;
  emblem: string;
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
  private readonly cwdInput: HTMLInputElement;
  private readonly cwdBrowse: HTMLButtonElement;
  private readonly logoInput: HTMLInputElement;
  private readonly avatarPreview: HTMLElement;
  private readonly emblemPicker: EmblemPicker;
  private readonly slotButtons = new Map<number, HTMLButtonElement>();
  private readonly iconButtons = new Map<string, HTMLButtonElement>();
  private readonly layoutHint: HTMLElement;
  private readonly list: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly rows = new Map<string, RowRefs>();
  private agents: Agent[] = [];
  private quantities = new Map<string, number>();
  private slots = 4;
  private selectedIcon = "default";
  private selectedLogoPath = "";
  private handler: ((config: WorkspaceConfig) => Promise<boolean>) | null = null;
  private folderPicker: ((current: string) => Promise<string | null>) | null = null;
  private opener: HTMLElement | null = null;
  private submitting = false;

  constructor() {
    this.avatarPreview = el("div", { class: "workspace-avatar dlg-avatar-preview" });

    this.nameInput = el("input", {
      attrs: {
        name: "name",
        placeholder: "Workspace 1",
        autocomplete: "off",
        maxlength: "80",
      },
    });
    this.emblemPicker = new EmblemPicker(() => this.updatePreview());
    this.nameInput.addEventListener("input", () => this.updatePreview());

    const iconGrid = el("div", { class: "ws-icon-picker-grid" });
    for (const preset of WORKSPACE_PRESETS) {
      const btn = el("button", {
        class: "ws-icon-option",
        attrs: {
          type: "button",
          title: preset.label,
          "aria-label": preset.label,
        },
      });
      if (preset.svg) {
        btn.innerHTML = preset.svg;
      } else {
        btn.append(el("span", { class: "ws-icon-initials-preview", text: "Abc" }));
      }
      btn.addEventListener("click", () => {
        this.selectedIcon = preset.id;
        this.updateSelectedIconUI();
        this.updatePreview();
      });
      this.iconButtons.set(preset.id, btn);
      iconGrid.append(btn);
    }

    this.logoInput = el("input", {
      attrs: {
        name: "logo_path",
        type: "text",
        placeholder: "Optional image path or https://...",
        autocomplete: "off",
        spellcheck: "false",
      },
    });
    this.logoInput.addEventListener("input", () => {
      this.selectedLogoPath = this.logoInput.value.trim();
      this.updatePreview();
    });

    const browseImageBtn = el("button", {
      class: "btn btn-ghost btn-sm folder-pick",
      html: icons.image,
      attrs: { type: "button", title: "Browse local image", "aria-label": "Browse image" },
    });
    browseImageBtn.addEventListener("click", () => void this.browseImage());

    const clearImageBtn = el("button", {
      class: "btn btn-ghost btn-sm",
      text: "Clear",
      attrs: { type: "button", title: "Clear image" },
    });
    clearImageBtn.addEventListener("click", () => {
      this.logoInput.value = "";
      this.selectedLogoPath = "";
      this.updatePreview();
    });

    this.cwdInput = el("input", {
      attrs: {
        name: "cwd",
        type: "text",
        placeholder: "/path/to/project",
        autocomplete: "off",
        spellcheck: "false",
        required: true,
      },
    });

    this.cwdBrowse = el("button", {
      class: "btn btn-ghost btn-sm folder-pick",
      html: icons.folder,
      attrs: {
        type: "button",
        title: "Choose base folder",
        "aria-label": "Choose base folder",
      },
    });
    this.cwdBrowse.addEventListener("click", () => void this.pickBaseFolder());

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
              children: [
                el("span", { class: "ui-classic-only", text: "Choose a name and logo, pick the pane count, and allocate agents." }),
                el("span", { class: "ui-mc-only", text: "Choose a name and emblem, pick the pane count, and allocate agents." }),
              ],
            }),
          ],
        }),
        el("div", {
          class: "ws-preview-header",
          children: [
            this.avatarPreview,
            el("div", {
              class: "ws-preview-meta",
              children: [
                el("strong", { class: "ws-preview-name", text: "Workspace 1" }),
                el("span", { class: "ws-preview-hint ui-classic-only", text: "Customize logo or icon below" }),
                el("span", { class: "ws-preview-hint ui-mc-only", text: "Mission Control emblem · pick a colour and symbol below" }),
              ],
            }),
          ],
        }),
        el("label", { class: "field", children: [el("span", { text: "Name" }), this.nameInput] }),
        this.emblemPicker.root,
        el("div", {
          class: "field ui-classic-only",
          children: [el("span", { text: "Workspace icon / badge" }), iconGrid],
        }),
        el("label", {
          class: "field ui-classic-only",
          children: [
            el("span", { text: "Custom image logo (optional)" }),
            el("div", { class: "folder-row", children: [this.logoInput, browseImageBtn, clearImageBtn] }),
          ],
        }),
        el("label", {
          class: "field",
          children: [
            el("span", { text: "Base folder" }),
            el("div", {
              class: "folder-row",
              children: [this.cwdInput, this.cwdBrowse],
            }),
          ],
        }),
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

  open(
    agents: Agent[],
    defaultName: string,
    defaultCwd: string,
    pickFolder: (current: string) => Promise<string | null>,
    initialSlots = 4,
  ): void {
    this.agents = agents;
    this.quantities = new Map(agents.map((agent) => [agent.id, 0]));
    this.folderPicker = pickFolder;
    this.slots = SLOT_OPTIONS.includes(initialSlots) ? initialSlots : 4;
    if (agents.length === 1) this.quantities.set(agents[0].id, this.slots);
    this.nameInput.value = defaultName;
    this.selectedIcon = "default";
    this.selectedLogoPath = "";
    this.logoInput.value = "";
    this.emblemPicker.set("", defaultName);
    this.cwdInput.value = defaultCwd;
    this.setError("");
    this.submitting = false;
    this.updateSelectedIconUI();
    this.updatePreview();
    this.buildRows();
    this.render();
    this.opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!this.dialog.open) this.dialog.showModal();
    this.nameInput.focus();
    this.nameInput.select();
  }

  private updateSelectedIconUI(): void {
    for (const [id, btn] of this.iconButtons) {
      const isSel = id === this.selectedIcon || (this.selectedIcon === "▦" && id === "default");
      btn.classList.toggle("is-selected", isSel);
      btn.classList.toggle("is-active", isSel);
    }
  }

  private updatePreview(): void {
    const name = this.nameInput.value.trim() || "Workspace";
    const mock: Workspace = {
      id: "preview",
      name,
      slots: this.slots,
      panes: [],
      pane_cwds: [],
      cwd: "",
      created_at: 0,
      icon: this.selectedIcon,
      logo_path: this.selectedLogoPath,
      emblem: this.emblemPicker.value,
      folder_id: "",
    };
    fillWorkspaceAvatar(this.avatarPreview, mock);
    this.emblemPicker.setName(name);
    const metaName = this.form.querySelector<HTMLElement>(".ws-preview-name");
    if (metaName) metaName.textContent = name;
  }

  private async browseImage(): Promise<void> {
    const nativeFile = await pickNativeImage();
    if (nativeFile) {
      this.logoInput.value = nativeFile;
      this.selectedLogoPath = nativeFile;
      this.updatePreview();
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp,image/svg+xml,image/gif";
    input.style.display = "none";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const path = (file as any).path || "";
      if (path) {
        this.logoInput.value = path;
        this.selectedLogoPath = path;
        this.updatePreview();
      }
      input.remove();
    };
    document.body.append(input);
    input.click();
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

  private async pickBaseFolder(): Promise<void> {
    if (!this.folderPicker) return;
    const picked = await this.folderPicker(this.cwdInput.value.trim());
    if (picked) this.cwdInput.value = picked;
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
    this.updatePreview();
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
    const cwd = this.cwdInput.value.trim();
    if (!cwd) {
      this.setError("Choose a base folder.");
      return;
    }
    const panes: string[] = [];
    const paneCwds: string[] = [];
    for (const agent of this.agents) {
      const quantity = this.quantities.get(agent.id) ?? 0;
      for (let count = 0; count < quantity; count += 1) {
        panes.push(agent.id);
        paneCwds.push("");
      }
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
    this.handler({
      name: this.nameInput.value.trim(),
      slots: this.slots,
      cwd,
      panes,
      paneCwds,
      icon: this.selectedIcon,
      logo_path: this.selectedLogoPath,
      emblem: this.emblemPicker.value,
    })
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
