import { el } from "../dom";
import { icons } from "../icons";
import {
  DEFAULT_PREFS,
  THEMES,
  type DensityMode,
  type SurfaceStyle,
  type ThemeId,
  type UIPreferences,
} from "../themes";

export type SettingsHandlers = {
  onPrefsChange: (prefs: UIPreferences) => void;
  onCwdModeChange: (globalCwd: boolean) => Promise<void>;
  onResetLayouts: () => void;
};

const SURFACES: Array<{ id: SurfaceStyle; label: string; hint: string }> = [
  { id: "studio", label: "Studio Hairline", hint: "Crisp 1px borders & flat precision" },
  { id: "floating", label: "Floating Islands", hint: "Rounded cards over open canvas" },
  { id: "glass", label: "Atmospheric Glass", hint: "Frosted chrome & subtle ambient glow" },
];

const DENSITIES: Array<{ id: DensityMode; label: string }> = [
  { id: "compact", label: "Compact" },
  { id: "balanced", label: "Balanced" },
  { id: "spacious", label: "Spacious" },
];

export class SettingsDialog {
  readonly dialog: HTMLDialogElement;
  private prefs: UIPreferences;
  private globalCwd = true;
  private readonly handlers: SettingsHandlers;
  private readonly themeButtons = new Map<ThemeId, HTMLButtonElement>();
  private readonly surfaceButtons = new Map<SurfaceStyle, HTMLButtonElement>();
  private readonly densityButtons = new Map<DensityMode, HTMLButtonElement>();
  private readonly fontValue: HTMLElement;
  private readonly fontDec: HTMLButtonElement;
  private readonly fontInc: HTMLButtonElement;
  private readonly zenBtn: HTMLButtonElement;
  private readonly cwdProjectBtn: HTMLButtonElement;
  private readonly cwdCustomBtn: HTMLButtonElement;
  private opener: HTMLElement | null = null;

  constructor(initialPrefs: UIPreferences, handlers: SettingsHandlers) {
    this.prefs = { ...initialPrefs };
    this.handlers = handlers;

    const themeGrid = el("div", { class: "settings-theme-grid" });
    for (const theme of THEMES) {
      const swatches = el("div", {
        class: "theme-swatches",
        children: theme.swatches.map((hex) => {
          const dot = el("span", { class: "theme-swatch" });
          dot.style.background = hex;
          return dot;
        }),
      });
      const btn = el("button", {
        class: "theme-card",
        attrs: { type: "button", "data-theme-id": theme.id },
        children: [
          swatches,
          el("div", {
            class: "theme-card-copy",
            children: [
              el("strong", { text: theme.name }),
              el("span", { text: theme.tagline }),
            ],
          }),
          el("span", { class: "theme-card-check", html: icons.check }),
        ],
      });
      btn.addEventListener("click", () => {
        this.updatePrefs({ theme: theme.id });
      });
      this.themeButtons.set(theme.id, btn);
      themeGrid.append(btn);
    }

    const surfaceGrid = el("div", { class: "settings-seg-grid" });
    for (const surf of SURFACES) {
      const btn = el("button", {
        class: "surface-card",
        attrs: { type: "button" },
        children: [
          el("strong", { text: surf.label }),
          el("span", { text: surf.hint }),
        ],
      });
      btn.addEventListener("click", () => {
        this.updatePrefs({ surface: surf.id });
      });
      this.surfaceButtons.set(surf.id, btn);
      surfaceGrid.append(btn);
    }

    const densityRow = el("div", { class: "settings-pills" });
    for (const dens of DENSITIES) {
      const btn = el("button", {
        class: "settings-pill",
        text: dens.label,
        attrs: { type: "button" },
      });
      btn.addEventListener("click", () => {
        this.updatePrefs({ density: dens.id });
      });
      this.densityButtons.set(dens.id, btn);
      densityRow.append(btn);
    }

    this.fontValue = el("span", { class: "font-stepper-val" });
    this.fontDec = el("button", {
      class: "icon-btn ws-step",
      text: "−",
      attrs: { type: "button", "aria-label": "Decrease terminal font size" },
    });
    this.fontInc = el("button", {
      class: "icon-btn ws-step",
      text: "+",
      attrs: { type: "button", "aria-label": "Increase terminal font size" },
    });
    this.fontDec.addEventListener("click", () => {
      this.updatePrefs({
        terminalFontSize: Math.max(10, this.prefs.terminalFontSize - 1),
      });
    });
    this.fontInc.addEventListener("click", () => {
      this.updatePrefs({
        terminalFontSize: Math.min(20, this.prefs.terminalFontSize + 1),
      });
    });

    this.zenBtn = el("button", {
      class: "settings-pill",
      attrs: { type: "button" },
    });
    this.zenBtn.addEventListener("click", () => {
      this.updatePrefs({ zenMode: !this.prefs.zenMode });
    });

    this.cwdProjectBtn = el("button", {
      class: "settings-pill",
      text: "This project",
      attrs: { type: "button" },
    });
    this.cwdCustomBtn = el("button", {
      class: "settings-pill",
      text: "Remember folder",
      attrs: { type: "button" },
    });
    this.cwdProjectBtn.addEventListener("click", () => void this.setCwdMode(true));
    this.cwdCustomBtn.addEventListener("click", () => void this.setCwdMode(false));

    const resetSplitsBtn = el("button", {
      class: "btn btn-ghost btn-sm",
      text: "Reset pane splits",
      attrs: { type: "button" },
    });
    resetSplitsBtn.addEventListener("click", () => this.handlers.onResetLayouts());

    const resetAllBtn = el("button", {
      class: "btn btn-ghost btn-sm",
      text: "Reset appearance",
      attrs: { type: "button" },
    });
    resetAllBtn.addEventListener("click", () => {
      this.updatePrefs({ ...DEFAULT_PREFS });
    });

    const closeBtn = el("button", {
      class: "btn btn-primary",
      text: "Done",
      attrs: { type: "button" },
    });
    closeBtn.addEventListener("click", () => this.dialog.close());

    const body = el("div", {
      class: "dialog-form settings-form",
      children: [
        el("header", {
          class: "dialog-head settings-head",
          children: [
            el("div", {
              class: "settings-head-copy",
              children: [
                el("h3", { text: "Appearance & Settings", attrs: { id: "settings-dialog-title" } }),
                el("p", { text: "Changes apply live so you can compare palettes, surfaces, and layout density." }),
              ],
            }),
            el("span", { class: "brand-tag", text: "v2 preview" }),
          ],
        }),
        el("section", {
          class: "settings-section",
          children: [
            el("div", {
              class: "settings-section-head",
              children: [
                el("span", { class: "settings-label", text: "Color palette" }),
                el("span", { class: "settings-hint", text: "Updates both app chrome & terminal colors" }),
              ],
            }),
            themeGrid,
          ],
        }),
        el("section", {
          class: "settings-section",
          children: [
            el("div", {
              class: "settings-section-head",
              children: [
                el("span", { class: "settings-label", text: "Surface & layout style" }),
                el("span", { class: "settings-hint", text: "Chrome framing and depth" }),
              ],
            }),
            surfaceGrid,
          ],
        }),
        el("div", {
          class: "settings-two-col",
          children: [
            el("section", {
              class: "settings-section",
              children: [
                el("span", { class: "settings-label", text: "UI density" }),
                densityRow,
              ],
            }),
            el("section", {
              class: "settings-section",
              children: [
                el("span", { class: "settings-label", text: "Terminal font size" }),
                el("div", {
                  class: "font-stepper",
                  children: [this.fontDec, this.fontValue, this.fontInc],
                }),
              ],
            }),
          ],
        }),
        el("div", {
          class: "settings-two-col",
          children: [
            el("section", {
              class: "settings-section",
              children: [
                el("span", { class: "settings-label", text: "New workspace folder" }),
                el("div", {
                  class: "settings-pills",
                  children: [this.cwdProjectBtn, this.cwdCustomBtn],
                }),
              ],
            }),
            el("section", {
              class: "settings-section",
              children: [
                el("span", { class: "settings-label", text: "Focus & stage" }),
                el("div", {
                  class: "settings-pills",
                  children: [this.zenBtn, resetSplitsBtn],
                }),
              ],
            }),
          ],
        }),
        el("div", {
          class: "dialog-actions settings-actions",
          children: [resetAllBtn, closeBtn],
        }),
      ],
    });

    this.dialog = el("dialog", {
      class: "dialog settings-dialog",
      attrs: { "aria-labelledby": "settings-dialog-title" },
      children: [body],
    });

    this.dialog.addEventListener("close", () => {
      this.opener?.focus({ preventScroll: true });
      this.opener = null;
    });

    this.syncUI();
  }

  open(prefs: UIPreferences, globalCwd: boolean): void {
    this.prefs = { ...prefs };
    this.globalCwd = globalCwd;
    this.syncUI();
    this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!this.dialog.open) this.dialog.showModal();
  }

  syncExternal(prefs: UIPreferences, globalCwd: boolean): void {
    this.prefs = { ...prefs };
    this.globalCwd = globalCwd;
    this.syncUI();
  }

  private async setCwdMode(globalCwd: boolean): Promise<void> {
    this.globalCwd = globalCwd;
    this.syncUI();
    await this.handlers.onCwdModeChange(globalCwd);
  }

  private updatePrefs(patch: Partial<UIPreferences>): void {
    this.prefs = { ...this.prefs, ...patch };
    this.syncUI();
    this.handlers.onPrefsChange({ ...this.prefs });
  }

  private syncUI(): void {
    for (const [id, btn] of this.themeButtons) {
      btn.classList.toggle("is-selected", id === this.prefs.theme);
    }
    for (const [id, btn] of this.surfaceButtons) {
      btn.classList.toggle("is-selected", id === this.prefs.surface);
    }
    for (const [id, btn] of this.densityButtons) {
      btn.classList.toggle("is-selected", id === this.prefs.density);
    }
    this.fontValue.textContent = `${this.prefs.terminalFontSize}px`;
    this.fontDec.disabled = this.prefs.terminalFontSize <= 10;
    this.fontInc.disabled = this.prefs.terminalFontSize >= 20;

    this.zenBtn.textContent = this.prefs.zenMode ? "Zen mode: On" : "Zen mode: Off";
    this.zenBtn.classList.toggle("is-selected", this.prefs.zenMode);

    this.cwdProjectBtn.classList.toggle("is-selected", this.globalCwd);
    this.cwdCustomBtn.classList.toggle("is-selected", !this.globalCwd);
  }
}
