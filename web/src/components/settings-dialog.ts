import { el } from "../dom";
import { icons } from "../icons";
import {
  DEFAULT_PREFS,
  FREQUENCY_MERGE_THRESHOLD_MAX,
  SWARM_MAX_AGENTS_LIMIT,
  FREQUENCY_MERGE_THRESHOLD_MIN,
  THEME_FAMILIES,
  UI_THEMES,
  getThemeSpec,
  type DensityMode,
  type SurfaceStyle,
  type ThemeFamilyId,
  type ThemeMode,
  type UIPreferences,
  type UIThemeId,
} from "../themes";

export type SettingsTab = "themes" | "appearance" | "general";

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: "themes", label: "Themes" },
  { id: "appearance", label: "Appearance" },
  { id: "general", label: "General" },
];

/** A small, CSS-drawn picture of each UI theme's layout. */
function themePreview(id: UIThemeId): HTMLElement {
  const preview = el("div", { class: `ui-preview ui-preview--${id}`, attrs: { "aria-hidden": "true" } });
  if (id === "classic") {
    const grid = el("div", { class: "uip-grid" });
    for (let i = 0; i < 4; i += 1) grid.append(el("i", { class: "uip-pane" }));
    preview.append(
      el("div", { class: "uip-rail", children: [el("i"), el("i"), el("i")] }),
      el("div", { class: "uip-drawer", children: [el("b"), el("b"), el("b"), el("b")] }),
      grid,
    );
  } else if (id === "frequency") {
    const dial = el("div", { class: "uip-fq-dial" });
    for (const state of ["", "is-on", "", "is-hot", ""]) {
      dial.append(el("i", { class: state }));
    }
    preview.append(
      el("div", { class: "uip-fq-lcd", children: [el("b"), el("i")] }),
      dial,
      el("div", { class: "uip-fq-wire" }),
    );
  } else {
    const cards = el("div", { class: "uip-cards" });
    const states = ["work", "idle", "work", "off", "idle", "work"];
    for (const state of states) {
      cards.append(
        el("div", {
          class: `uip-card uip-card--${state}`,
          children: [el("i", { class: "uip-dot" }), el("b"), el("b", { class: "uip-short" })],
        }),
      );
    }
    preview.append(
      el("div", { class: "uip-topbar", children: [el("i"), el("b"), el("b"), el("b")] }),
      cards,
    );
  }
  return preview;
}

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
  private tab: SettingsTab = "themes";
  private readonly tabButtons = new Map<SettingsTab, HTMLButtonElement>();
  private readonly tabPanels = new Map<SettingsTab, HTMLElement>();
  private swarmSection!: HTMLElement;
  private swarmSlider!: HTMLInputElement;
  private swarmValue!: HTMLElement;
  private readonly uiThemeButtons = new Map<UIThemeId, HTMLButtonElement>();
  private readonly familyButtons = new Map<ThemeFamilyId, HTMLButtonElement>();
  private readonly modeDarkBtn: HTMLButtonElement;
  private readonly modeLightBtn: HTMLButtonElement;
  private readonly surfaceButtons = new Map<SurfaceStyle, HTMLButtonElement>();
  private readonly densityButtons = new Map<DensityMode, HTMLButtonElement>();
  private readonly fontValue: HTMLElement;
  private readonly fontDec: HTMLButtonElement;
  private readonly fontInc: HTMLButtonElement;
  private readonly zenBtn: HTMLButtonElement;
  private readonly cwdProjectBtn: HTMLButtonElement;
  private readonly cwdCustomBtn: HTMLButtonElement;
  private readonly frequencySection: HTMLElement;
  private readonly mergeSlider: HTMLInputElement;
  private readonly mergeValue: HTMLElement;
  private opener: HTMLElement | null = null;

  constructor(initialPrefs: UIPreferences, handlers: SettingsHandlers) {
    this.prefs = { ...initialPrefs };
    this.handlers = handlers;

    this.modeDarkBtn = el("button", {
      class: "settings-pill",
      text: "Dark",
      attrs: { type: "button" },
    });
    this.modeLightBtn = el("button", {
      class: "settings-pill",
      text: "Light",
      attrs: { type: "button" },
    });
    this.modeDarkBtn.addEventListener("click", () => this.setMode("dark"));
    this.modeLightBtn.addEventListener("click", () => this.setMode("light"));

    const uiThemeGrid = el("div", { class: "ui-theme-grid", attrs: { role: "radiogroup", "aria-label": "Theme" } });
    for (const theme of UI_THEMES) {
      const btn = el("button", {
        class: "ui-theme-card",
        attrs: { type: "button", role: "radio", "data-ui-theme": theme.id },
        children: [
          themePreview(theme.id),
          el("div", {
            class: "ui-theme-copy",
            children: [
              el("div", {
                class: "ui-theme-title",
                children: [
                  el("strong", { text: theme.name }),
                  el("span", { class: "ui-theme-active", text: "Active" }),
                ],
              }),
              el("span", { class: "ui-theme-tagline", text: theme.tagline }),
              el("p", { text: theme.description }),
              el("ul", {
                class: "ui-theme-highlights",
                children: theme.highlights.map((item) => el("li", { text: item })),
              }),
            ],
          }),
        ],
      });
      btn.addEventListener("click", () => this.updatePrefs({ uiTheme: theme.id }));
      this.uiThemeButtons.set(theme.id, btn);
      uiThemeGrid.append(btn);
    }

    const themeGrid = el("div", { class: "settings-theme-grid" });
    for (const fam of THEME_FAMILIES) {
      const swatches = el("div", {
        class: "theme-swatches",
        children: [fam.dark.swatches[0], fam.light.swatches[0], fam.dark.swatches[2]].map((hex) => {
          const dot = el("span", { class: "theme-swatch" });
          dot.style.background = hex;
          return dot;
        }),
      });
      const btn = el("button", {
        class: "theme-card",
        attrs: { type: "button", "data-family-id": fam.family },
        children: [
          swatches,
          el("div", {
            class: "theme-card-copy",
            children: [
              el("strong", { text: fam.label }),
              el("span", { class: "theme-card-sub", text: fam.dark.name }),
            ],
          }),
          el("span", { class: "theme-card-check", html: icons.check }),
        ],
      });
      btn.addEventListener("click", () => {
        const currentMode = getThemeSpec(this.prefs.theme).mode;
        const target = currentMode === "light" ? fam.light.id : fam.dark.id;
        this.updatePrefs({ theme: target });
      });
      this.familyButtons.set(fam.family, btn);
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
      text: "Reset defaults",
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

    const tabBar = el("div", {
      class: "settings-tabs",
      attrs: { role: "tablist", "aria-label": "Settings sections" },
    });
    for (const tab of TABS) {
      const btn = el("button", {
        class: "settings-tab",
        text: tab.label,
        attrs: { type: "button", role: "tab", id: `settings-tab-${tab.id}`, "aria-controls": `settings-panel-${tab.id}` },
      });
      btn.addEventListener("click", () => this.setTab(tab.id));
      btn.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const order = TABS.map((t) => t.id);
        const next = order[(order.indexOf(this.tab) + (event.key === "ArrowRight" ? 1 : order.length - 1)) % order.length];
        this.setTab(next);
        this.tabButtons.get(next)?.focus();
      });
      this.tabButtons.set(tab.id, btn);
      tabBar.append(btn);
    }

    const section = (label: string, hint: string, content: HTMLElement) =>
      el("section", {
        class: "settings-section",
        children: [
          el("div", {
            class: "settings-section-head",
            children: [
              el("span", { class: "settings-label", text: label, attrs: { id: label === "Wave splitting" ? "settings-fq-merge-label" : undefined } }),
              el("span", {
                class: "settings-hint",
                text: hint,
                attrs: { id: hint.startsWith("How readily extra waves") ? "settings-fq-merge-hint" : undefined },
              }),
            ],
          }),
          content,
        ],
      });

    this.mergeValue = el("span", { class: "settings-range-val", text: "78%" });
    this.mergeSlider = el("input", {
      class: "settings-range",
      attrs: {
        type: "range",
        min: String(FREQUENCY_MERGE_THRESHOLD_MIN),
        max: String(FREQUENCY_MERGE_THRESHOLD_MAX),
        step: "1",
        "aria-labelledby": "settings-fq-merge-label",
        "aria-describedby": "settings-fq-merge-hint",
      },
    }) as HTMLInputElement;
    this.mergeSlider.addEventListener("input", () => {
      const value = Number(this.mergeSlider.value);
      this.mergeValue.textContent = `${value}%`;
      this.updatePrefs({ frequencyMergeThreshold: value });
    });
    this.frequencySection = section(
      "Wave splitting",
      "How readily extra waves split off the main wave as the song gets more intense, and rejoin it as it calms. It adapts to each song, so there is no need to retune per track. Lower splits sooner and more; 100% keeps a single wave.",
      el("div", {
        class: "settings-range-row",
        children: [this.mergeSlider, this.mergeValue],
      }),
    );
    this.frequencySection.hidden = true;

    this.swarmValue = el("span", { class: "settings-range-val", text: "12" });
    this.swarmSlider = el("input", {
      class: "settings-range",
      attrs: { type: "range", min: "2", max: String(SWARM_MAX_AGENTS_LIMIT), step: "1", "aria-label": "Most agents in a swarm" },
    }) as HTMLInputElement;
    this.swarmSlider.addEventListener("input", () => {
      const value = Number(this.swarmSlider.value);
      this.swarmValue.textContent = String(value);
      this.updatePrefs({ swarmMaxAgents: value });
    });
    this.swarmSection = section(
      "Most agents in a swarm",
      `How many agents one workspace can hold in Swarm (up to ${SWARM_MAX_AGENTS_LIMIT}). Every agent is a real CLI running on this computer, so past a dozen or so it gets heavy.`,
      el("div", { class: "settings-range-row", children: [this.swarmSlider, this.swarmValue] }),
    );
    this.swarmSection.hidden = true;

    const panel = (id: SettingsTab, children: HTMLElement[]) => {
      const node = el("div", {
        class: "settings-panel",
        attrs: { role: "tabpanel", id: `settings-panel-${id}`, "aria-labelledby": `settings-tab-${id}` },
        children,
      });
      this.tabPanels.set(id, node);
      return node;
    };

    const themesPanel = panel("themes", [
      section("Theme", "Changes the whole layout. Your terminals keep running.", uiThemeGrid),
      this.frequencySection,
      this.swarmSection,
      el("p", {
        class: "settings-note",
        text: "Colour palette, dark/light, density and font size (in Appearance) apply to every theme.",
      }),
    ]);

    const appearancePanel = panel("appearance", [
      el("section", {
        class: "settings-section",
        children: [
          el("div", {
            class: "settings-section-head",
            children: [
              el("span", { class: "settings-label", text: "Mode" }),
              el("span", { class: "settings-hint", text: "Every palette has Dark and Light" }),
            ],
          }),
          el("div", { class: "settings-pills", children: [this.modeDarkBtn, this.modeLightBtn] }),
        ],
      }),
      section("Color palette", "Updates app & terminals live", themeGrid),
      section("Surface style", "Chrome framing and depth", surfaceGrid),
      el("div", {
        class: "settings-two-col",
        children: [
          el("section", {
            class: "settings-section",
            children: [el("span", { class: "settings-label", text: "UI density" }), densityRow],
          }),
          el("section", {
            class: "settings-section",
            children: [
              el("span", { class: "settings-label", text: "Terminal font size" }),
              el("div", { class: "font-stepper", children: [this.fontDec, this.fontValue, this.fontInc] }),
            ],
          }),
        ],
      }),
    ]);

    const generalPanel = panel("general", [
      el("div", {
        class: "settings-two-col",
        children: [
          el("section", {
            class: "settings-section",
            children: [
              el("span", { class: "settings-label", text: "New workspace folder" }),
              el("div", { class: "settings-pills", children: [this.cwdProjectBtn, this.cwdCustomBtn] }),
            ],
          }),
          el("section", {
            class: "settings-section",
            children: [
              el("span", { class: "settings-label", text: "Focus & stage" }),
              el("div", { class: "settings-pills", children: [this.zenBtn, resetSplitsBtn] }),
            ],
          }),
        ],
      }),
    ]);

    const body = el("div", {
      class: "dialog-form settings-form",
      children: [
        el("header", {
          class: "dialog-head settings-head",
          children: [
            el("div", {
              class: "settings-head-copy",
              children: [
                el("h3", { text: "Settings", attrs: { id: "settings-dialog-title" } }),
                el("p", { text: "Themes, appearance and workspace defaults." }),
              ],
            }),
          ],
        }),
        tabBar,
        el("div", { class: "settings-panels", children: [themesPanel, appearancePanel, generalPanel] }),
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

  open(prefs: UIPreferences, globalCwd: boolean, tab?: SettingsTab): void {
    if (tab) this.tab = tab;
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

  private setMode(mode: ThemeMode): void {
    const spec = getThemeSpec(this.prefs.theme);
    const fam = THEME_FAMILIES.find((f) => f.family === spec.family) ?? THEME_FAMILIES[0];
    this.updatePrefs({ theme: mode === "light" ? fam.light.id : fam.dark.id });
  }

  private setTab(tab: SettingsTab): void {
    this.tab = tab;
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
    for (const [id, btn] of this.tabButtons) {
      const selected = id === this.tab;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-selected", String(selected));
      btn.tabIndex = selected ? 0 : -1;
    }
    for (const [id, node] of this.tabPanels) node.hidden = id !== this.tab;
    for (const [id, btn] of this.uiThemeButtons) {
      const selected = id === this.prefs.uiTheme;
      btn.classList.toggle("is-selected", selected);
      btn.setAttribute("aria-checked", String(selected));
    }

    const activeSpec = getThemeSpec(this.prefs.theme);
    this.modeDarkBtn.classList.toggle("is-selected", activeSpec.mode === "dark");
    this.modeLightBtn.classList.toggle("is-selected", activeSpec.mode === "light");

    for (const fam of THEME_FAMILIES) {
      const btn = this.familyButtons.get(fam.family);
      if (!btn) continue;
      btn.classList.toggle("is-selected", fam.family === activeSpec.family);
      const sub = btn.querySelector<HTMLElement>(".theme-card-sub");
      if (sub) {
        sub.textContent = activeSpec.mode === "light" ? fam.light.name : fam.dark.name;
      }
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

    this.swarmSection.hidden = this.prefs.uiTheme !== "swarm";
    this.swarmSlider.value = String(this.prefs.swarmMaxAgents);
    this.swarmValue.textContent = String(this.prefs.swarmMaxAgents);

    const fq = this.prefs.uiTheme === "frequency";
    this.frequencySection.hidden = !fq;
    const merge = this.prefs.frequencyMergeThreshold;
    this.mergeSlider.value = String(merge);
    this.mergeValue.textContent = `${merge}%`;
  }
}
