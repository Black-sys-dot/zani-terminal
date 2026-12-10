import { el } from "../dom";
import {
  EMBLEM_COLOR_COUNT,
  EMBLEM_SYMBOLS,
  autoSymbol,
  createEmblem,
  emblemSwatch,
  formatEmblem,
  parseEmblem,
} from "../emblem";

/**
 * Mission Control's emblem chooser for workspaces: a colour row and a grid of
 * symbols, each drawn as a real badge so the user sees exactly what they get.
 * "Auto" (for either) means "derive it from the workspace name".
 */
export class EmblemPicker {
  readonly root: HTMLElement;
  private readonly onChange: () => void;
  private readonly colorRow: HTMLElement;
  private readonly symbolGrid: HTMLElement;
  private readonly colorButtons = new Map<number | null, HTMLButtonElement>();
  private readonly symbolButtons = new Map<string, HTMLButtonElement>();
  private symbol = "";
  private color: number | null = null;
  private name = "";

  constructor(onChange: () => void) {
    this.onChange = onChange;

    this.colorRow = el("div", { class: "emblem-colors", attrs: { role: "radiogroup", "aria-label": "Emblem colour" } });
    const addColor = (index: number | null, label: string) => {
      const btn = el("button", {
        class: `emblem-swatch ${index === null ? "is-auto" : ""}`,
        attrs: { type: "button", role: "radio", title: label, "aria-label": label },
      });
      if (index !== null) btn.style.background = emblemSwatch(index);
      else btn.textContent = "A";
      btn.addEventListener("click", () => {
        this.color = index;
        this.sync(true);
      });
      this.colorButtons.set(index, btn);
      this.colorRow.append(btn);
    };
    addColor(null, "Auto colour (from the name)");
    for (let i = 0; i < EMBLEM_COLOR_COUNT; i += 1) addColor(i, `Colour ${i + 1}`);

    this.symbolGrid = el("div", { class: "emblem-symbols", attrs: { role: "radiogroup", "aria-label": "Emblem symbol" } });
    const addSymbol = (id: string, label: string) => {
      const btn = el("button", {
        class: `emblem-symbol ${id ? "" : "is-auto"}`,
        attrs: { type: "button", role: "radio", title: label, "aria-label": label },
      });
      btn.addEventListener("click", () => {
        this.symbol = id;
        this.sync(true);
      });
      this.symbolButtons.set(id, btn);
      this.symbolGrid.append(btn);
    };
    addSymbol("", "Auto symbol (from the name)");
    for (const item of EMBLEM_SYMBOLS) addSymbol(item.id, item.label);

    this.root = el("div", {
      class: "field emblem-picker ui-mc-only",
      children: [
        el("div", {
          class: "emblem-picker-head",
          children: [
            el("span", { text: "Emblem" }),
            el("span", { class: "emblem-picker-hint", text: "Auto picks from the name" }),
          ],
        }),
        this.colorRow,
        this.symbolGrid,
      ],
    });
  }

  /** The stored form ("symbol:colour", "" when fully automatic). */
  get value(): string {
    return formatEmblem(this.symbol, this.color);
  }

  set(value: string, name: string): void {
    const parsed = parseEmblem(value);
    this.symbol = parsed.symbol;
    this.color = parsed.color;
    this.name = name;
    this.sync(false);
  }

  /** The workspace name changed: Auto previews depend on it. */
  setName(name: string): void {
    if (name === this.name) return;
    this.name = name;
    this.sync(false);
  }

  private sync(changed: boolean): void {
    const colorPart = this.color === null ? "" : String(this.color);
    for (const [id, btn] of this.symbolButtons) {
      const selected = id === this.symbol;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", String(selected));
      const shown = id || autoSymbol(this.name, "workspace");
      btn.replaceChildren(createEmblem(this.name || "Workspace", "workspace", "", `${shown}:${colorPart}`));
      if (!id) btn.append(el("span", { class: "emblem-symbol-auto", text: "Auto" }));
    }
    for (const [index, btn] of this.colorButtons) {
      const selected = index === this.color;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", String(selected));
    }
    if (changed) this.onChange();
  }
}
