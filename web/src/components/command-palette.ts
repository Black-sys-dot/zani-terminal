import { el } from "../dom";
import { icons } from "../icons";

export type PaletteItem = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords?: string;
  shortcut?: string;
  run: () => void;
};

export class CommandPalette {
  readonly dialog: HTMLDialogElement;
  private readonly input: HTMLInputElement;
  private readonly list: HTMLElement;
  private items: PaletteItem[] = [];
  private filtered: PaletteItem[] = [];
  private activeIndex = 0;
  private opener: HTMLElement | null = null;

  constructor() {
    this.input = el("input", {
      class: "palette-input",
      attrs: {
        type: "text",
        placeholder: "Type a command, workspace, or theme…",
        autocomplete: "off",
        spellcheck: "false",
      },
    });
    this.list = el("div", { class: "palette-list", attrs: { role: "listbox" } });

    const head = el("div", {
      class: "palette-head",
      children: [
        el("span", { class: "palette-icon", html: icons.search }),
        this.input,
        el("kbd", { text: "Esc" }),
      ],
    });

    const box = el("div", {
      class: "palette-box",
      children: [head, this.list],
    });

    this.dialog = el("dialog", {
      class: "dialog palette-dialog",
      attrs: { "aria-label": "Command palette" },
      children: [box],
    });

    this.input.addEventListener("input", () => {
      this.activeIndex = 0;
      this.filter();
    });

    this.input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (this.filtered.length) {
          this.activeIndex = (this.activeIndex + 1) % this.filtered.length;
          this.renderList();
        }
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (this.filtered.length) {
          this.activeIndex = (this.activeIndex - 1 + this.filtered.length) % this.filtered.length;
          this.renderList();
        }
      } else if (event.key === "Enter") {
        event.preventDefault();
        const item = this.filtered[this.activeIndex];
        if (item) {
          this.dialog.close();
          item.run();
        }
      }
    });

    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.dialog.close();
    });

    this.dialog.addEventListener("close", () => {
      this.opener?.focus({ preventScroll: true });
      this.opener = null;
    });
  }

  open(items: PaletteItem[]): void {
    this.items = items;
    this.input.value = "";
    this.activeIndex = 0;
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.filter();
    if (!this.dialog.open) this.dialog.showModal();
    this.input.focus();
  }

  private filter(): void {
    const query = this.input.value.trim().toLowerCase();
    if (!query) {
      this.filtered = this.items.slice(0, 40);
    } else {
      const terms = query.split(/\s+/);
      this.filtered = this.items
        .filter((item) => {
          const hay = `${item.group} ${item.label} ${item.hint ?? ""} ${item.keywords ?? ""}`.toLowerCase();
          return terms.every((term) => hay.includes(term));
        })
        .slice(0, 40);
    }
    if (this.activeIndex >= this.filtered.length) {
      this.activeIndex = Math.max(0, this.filtered.length - 1);
    }
    this.renderList();
  }

  private renderList(): void {
    this.list.replaceChildren();
    if (!this.filtered.length) {
      this.list.append(
        el("div", {
          class: "palette-empty",
          text: "No matching commands or workspaces.",
        }),
      );
      return;
    }

    let lastGroup = "";
    this.filtered.forEach((item, index) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        this.list.append(el("div", { class: "palette-group", text: lastGroup }));
      }
      const row = el("button", {
        class: `palette-item ${index === this.activeIndex ? "is-active" : ""}`,
        attrs: { type: "button", role: "option", "aria-selected": String(index === this.activeIndex) },
        children: [
          el("span", { class: "palette-item-label", text: item.label }),
          item.hint ? el("span", { class: "palette-item-hint", text: item.hint }) : el("span"),
          item.shortcut ? el("kbd", { text: item.shortcut }) : el("span"),
        ],
      });
      row.addEventListener("click", () => {
        this.dialog.close();
        item.run();
      });
      row.addEventListener("pointerenter", () => {
        if (this.activeIndex !== index) {
          this.activeIndex = index;
          this.list.querySelectorAll(".palette-item").forEach((node, i) => {
            node.classList.toggle("is-active", i === index);
          });
        }
      });
      this.list.append(row);
    });

    const activeEl = this.list.querySelector<HTMLElement>(".palette-item.is-active");
    activeEl?.scrollIntoView({ block: "nearest" });
  }
}
