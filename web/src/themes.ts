export type ThemeId =
  | "warm-obsidian"
  | "linear-slate"
  | "tokyo-night"
  | "tactile-hardware"
  | "phosphor-matrix"
  | "rose-pine"
  | "daylight-paper";

export type SurfaceStyle = "studio" | "floating" | "glass";
export type DensityMode = "compact" | "balanced" | "spacious";

export type UIPreferences = {
  theme: ThemeId;
  surface: SurfaceStyle;
  density: DensityMode;
  terminalFontSize: number;
  zenMode: boolean;
};

export type ThemeSpec = {
  id: ThemeId;
  name: string;
  tagline: string;
  isLight: boolean;
  swatches: [string, string, string];
  vars: Record<string, string>;
};

export const THEMES: readonly ThemeSpec[] = [
  {
    id: "warm-obsidian",
    name: "Warm Obsidian",
    tagline: "Deep obsidian with warm amber gold",
    isLight: false,
    swatches: ["#08090c", "#13161d", "#e4b15a"],
    vars: {
      "--bg-0": "#08090c",
      "--bg-1": "#0d0f14",
      "--bg-2": "#13161d",
      "--bg-3": "#1a1e27",
      "--inset": "#090a0d",
      "--line-1": "rgba(255, 246, 228, 0.06)",
      "--line-2": "rgba(255, 246, 228, 0.12)",
      "--line-3": "rgba(255, 246, 228, 0.22)",
      "--ink-1": "#f2ecdf",
      "--ink-2": "#b0aca1",
      "--ink-3": "#757a72",
      "--ink-4": "#4b4f4a",
      "--signal": "#e4b15a",
      "--signal-ink": "#1c1408",
      "--signal-soft": "rgba(228, 177, 90, 0.14)",
      "--struct": "#8aa4c8",
      "--struct-soft": "rgba(138, 164, 200, 0.12)",
      "--ok": "#8fbf8a",
      "--danger": "#e08b84",
      "--warn": "#e4b15a",
      "--term-bg": "#0a0b0e",
      "--term-fg": "#ece6d8",
      "--term-selection": "#3d3628",
      "--term-black": "#1a1c22",
      "--term-magenta": "#c4a0c0",
      "--term-cyan": "#8fb8b0",
      "--term-bright": "#f6f1e6",
      "--hover-tint": "rgba(255, 246, 228, 0.04)",
      "--hover-tint-strong": "rgba(255, 246, 228, 0.08)",
      "--chrome-bg": "rgba(13, 15, 20, 0.78)",
      "--card-bg": "linear-gradient(180deg, #11141a, #0b0d11)",
      "--head-bg": "linear-gradient(180deg, #14171e, #101319)",
    },
  },
  {
    id: "linear-slate",
    name: "Linear Slate",
    tagline: "Crisp neutral charcoal & indigo signal",
    isLight: false,
    swatches: ["#0a0b0e", "#161821", "#818cf8"],
    vars: {
      "--bg-0": "#090a0d",
      "--bg-1": "#0e1015",
      "--bg-2": "#151821",
      "--bg-3": "#1d212d",
      "--inset": "#08090c",
      "--line-1": "rgba(226, 232, 240, 0.07)",
      "--line-2": "rgba(226, 232, 240, 0.13)",
      "--line-3": "rgba(226, 232, 240, 0.24)",
      "--ink-1": "#eef2ff",
      "--ink-2": "#a5b4fc",
      "--ink-3": "#7b849b",
      "--ink-4": "#4c5368",
      "--signal": "#818cf8",
      "--signal-ink": "#0f1124",
      "--signal-soft": "rgba(129, 140, 248, 0.16)",
      "--struct": "#38bdf8",
      "--struct-soft": "rgba(56, 189, 248, 0.13)",
      "--ok": "#4ade80",
      "--danger": "#f87171",
      "--warn": "#fbbf24",
      "--term-bg": "#0b0c11",
      "--term-fg": "#e2e8f0",
      "--term-selection": "#2a314c",
      "--term-black": "#1c202c",
      "--term-magenta": "#c084fc",
      "--term-cyan": "#67e8f9",
      "--term-bright": "#f8fafc",
      "--hover-tint": "rgba(226, 232, 240, 0.045)",
      "--hover-tint-strong": "rgba(226, 232, 240, 0.09)",
      "--chrome-bg": "rgba(14, 16, 21, 0.80)",
      "--card-bg": "linear-gradient(180deg, #13161f, #0d0f15)",
      "--head-bg": "linear-gradient(180deg, #161923, #12151d)",
    },
  },
  {
    id: "tokyo-night",
    name: "Tokyo Night",
    tagline: "Midnight indigo with neon sky & jade",
    isLight: false,
    swatches: ["#13141c", "#1a1b26", "#7aa2f7"],
    vars: {
      "--bg-0": "#11121a",
      "--bg-1": "#161722",
      "--bg-2": "#1c1e2c",
      "--bg-3": "#24283b",
      "--inset": "#0f1017",
      "--line-1": "rgba(169, 177, 214, 0.08)",
      "--line-2": "rgba(169, 177, 214, 0.16)",
      "--line-3": "rgba(122, 162, 247, 0.34)",
      "--ink-1": "#c0caf5",
      "--ink-2": "#a9b1d6",
      "--ink-3": "#787c99",
      "--ink-4": "#4b5170",
      "--signal": "#7aa2f7",
      "--signal-ink": "#0e1326",
      "--signal-soft": "rgba(122, 162, 247, 0.16)",
      "--struct": "#bb9af7",
      "--struct-soft": "rgba(187, 154, 247, 0.14)",
      "--ok": "#9ece6a",
      "--danger": "#f7768e",
      "--warn": "#e0af68",
      "--term-bg": "#141620",
      "--term-fg": "#c0caf5",
      "--term-selection": "#283457",
      "--term-black": "#15161e",
      "--term-magenta": "#bb9af7",
      "--term-cyan": "#7dcfff",
      "--term-bright": "#e0e7ff",
      "--hover-tint": "rgba(192, 202, 245, 0.045)",
      "--hover-tint-strong": "rgba(192, 202, 245, 0.09)",
      "--chrome-bg": "rgba(22, 23, 34, 0.82)",
      "--card-bg": "linear-gradient(180deg, #1a1c29, #13151f)",
      "--head-bg": "linear-gradient(180deg, #1e2030, #181a26)",
    },
  },
  {
    id: "tactile-hardware",
    name: "Tactile TE",
    tagline: "Industrial matte graphite & signal orange",
    isLight: false,
    swatches: ["#141413", "#1e1e1c", "#ff6b35"],
    vars: {
      "--bg-0": "#111110",
      "--bg-1": "#171715",
      "--bg-2": "#1f1f1c",
      "--bg-3": "#2a2a26",
      "--inset": "#0d0d0c",
      "--line-1": "rgba(255, 255, 250, 0.07)",
      "--line-2": "rgba(255, 255, 250, 0.14)",
      "--line-3": "rgba(255, 255, 250, 0.28)",
      "--ink-1": "#f4f3ef",
      "--ink-2": "#b8b6ae",
      "--ink-3": "#828078",
      "--ink-4": "#52504b",
      "--signal": "#ff6b35",
      "--signal-ink": "#1f0902",
      "--signal-soft": "rgba(255, 107, 53, 0.16)",
      "--struct": "#a3b18a",
      "--struct-soft": "rgba(163, 177, 138, 0.14)",
      "--ok": "#74c69d",
      "--danger": "#ff5c5c",
      "--warn": "#ffb703",
      "--term-bg": "#131312",
      "--term-fg": "#f0efe9",
      "--term-selection": "#4a2a1d",
      "--term-black": "#1d1d1b",
      "--term-magenta": "#d4a373",
      "--term-cyan": "#90be6d",
      "--term-bright": "#ffffff",
      "--hover-tint": "rgba(255, 255, 250, 0.04)",
      "--hover-tint-strong": "rgba(255, 255, 250, 0.08)",
      "--chrome-bg": "rgba(23, 23, 21, 0.84)",
      "--card-bg": "linear-gradient(180deg, #1b1b19, #141412)",
      "--head-bg": "linear-gradient(180deg, #21211e, #1a1a18)",
    },
  },
  {
    id: "phosphor-matrix",
    name: "Phosphor CRT",
    tagline: "Dark phosphor terminal with emerald mint",
    isLight: false,
    swatches: ["#050907", "#0c1410", "#34d399"],
    vars: {
      "--bg-0": "#050907",
      "--bg-1": "#08100c",
      "--bg-2": "#0e1913",
      "--bg-3": "#15251c",
      "--inset": "#040705",
      "--line-1": "rgba(167, 243, 208, 0.07)",
      "--line-2": "rgba(167, 243, 208, 0.14)",
      "--line-3": "rgba(52, 211, 153, 0.30)",
      "--ink-1": "#ecfdf5",
      "--ink-2": "#a7f3d0",
      "--ink-3": "#6ee7b7",
      "--ink-4": "#3b6e57",
      "--signal": "#34d399",
      "--signal-ink": "#042317",
      "--signal-soft": "rgba(52, 211, 153, 0.14)",
      "--struct": "#2dd4bf",
      "--struct-soft": "rgba(45, 212, 191, 0.12)",
      "--ok": "#4ade80",
      "--danger": "#fb7185",
      "--warn": "#facc15",
      "--term-bg": "#060c09",
      "--term-fg": "#d1fae5",
      "--term-selection": "#143f2d",
      "--term-black": "#0c1712",
      "--term-magenta": "#a78bfa",
      "--term-cyan": "#5eead4",
      "--term-bright": "#f0fdf4",
      "--hover-tint": "rgba(167, 243, 208, 0.04)",
      "--hover-tint-strong": "rgba(167, 243, 208, 0.08)",
      "--chrome-bg": "rgba(8, 16, 12, 0.82)",
      "--card-bg": "linear-gradient(180deg, #0b1510, #070d0a)",
      "--head-bg": "linear-gradient(180deg, #0e1b14, #0a130e)",
    },
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    tagline: "Atmospheric muted plum & rose gold",
    isLight: false,
    swatches: ["#191724", "#26233a", "#ebbcba"],
    vars: {
      "--bg-0": "#15131f",
      "--bg-1": "#191724",
      "--bg-2": "#1f1d2e",
      "--bg-3": "#2a273f",
      "--inset": "#12101b",
      "--line-1": "rgba(224, 222, 244, 0.07)",
      "--line-2": "rgba(224, 222, 244, 0.14)",
      "--line-3": "rgba(235, 188, 186, 0.30)",
      "--ink-1": "#e0def4",
      "--ink-2": "#b4b0d0",
      "--ink-3": "#827da0",
      "--ink-4": "#524e6e",
      "--signal": "#ebbcba",
      "--signal-ink": "#231417",
      "--signal-soft": "rgba(235, 188, 186, 0.15)",
      "--struct": "#c4a7e7",
      "--struct-soft": "rgba(196, 167, 231, 0.14)",
      "--ok": "#9ccfd8",
      "--danger": "#eb6f92",
      "--warn": "#f6c177",
      "--term-bg": "#171522",
      "--term-fg": "#e0def4",
      "--term-selection": "#3a3552",
      "--term-black": "#211e30",
      "--term-magenta": "#c4a7e7",
      "--term-cyan": "#9ccfd8",
      "--term-bright": "#f4f2ff",
      "--hover-tint": "rgba(224, 222, 244, 0.04)",
      "--hover-tint-strong": "rgba(224, 222, 244, 0.08)",
      "--chrome-bg": "rgba(25, 23, 36, 0.84)",
      "--card-bg": "linear-gradient(180deg, #1d1b2c, #171522)",
      "--head-bg": "linear-gradient(180deg, #221f34, #1b1929)",
    },
  },
  {
    id: "daylight-paper",
    name: "Daylight Paper",
    tagline: "Warm sunlit parchment with deep charcoal ink",
    isLight: true,
    swatches: ["#f4f1ea", "#ffffff", "#b86414"],
    vars: {
      "--bg-0": "#ebe7de",
      "--bg-1": "#f4f1ea",
      "--bg-2": "#ffffff",
      "--bg-3": "#e5e0d5",
      "--inset": "#e3dfd6",
      "--line-1": "rgba(28, 25, 23, 0.08)",
      "--line-2": "rgba(28, 25, 23, 0.15)",
      "--line-3": "rgba(28, 25, 23, 0.28)",
      "--ink-1": "#1c1917",
      "--ink-2": "#44403c",
      "--ink-3": "#78716c",
      "--ink-4": "#a8a29e",
      "--signal": "#c26a19",
      "--signal-ink": "#fffaf5",
      "--signal-soft": "rgba(194, 106, 25, 0.14)",
      "--struct": "#2563eb",
      "--struct-soft": "rgba(37, 99, 235, 0.12)",
      "--ok": "#16a34a",
      "--danger": "#dc2626",
      "--warn": "#d97706",
      "--term-bg": "#faf8f4",
      "--term-fg": "#1c1917",
      "--term-selection": "#fde6ba",
      "--term-black": "#292524",
      "--term-magenta": "#9333ea",
      "--term-cyan": "#0d9488",
      "--term-bright": "#0c0a09",
      "--hover-tint": "rgba(28, 25, 23, 0.04)",
      "--hover-tint-strong": "rgba(28, 25, 23, 0.08)",
      "--chrome-bg": "rgba(244, 241, 234, 0.85)",
      "--card-bg": "linear-gradient(180deg, #ffffff, #f8f6f1)",
      "--head-bg": "linear-gradient(180deg, #faf8f4, #f0ede5)",
    },
  },
];

const LS_PREFS = "zani.prefs.v2";

export const DEFAULT_PREFS: UIPreferences = {
  theme: "warm-obsidian",
  surface: "studio",
  density: "balanced",
  terminalFontSize: 13,
  zenMode: false,
};

export function loadPreferences(): UIPreferences {
  try {
    const raw = localStorage.getItem(LS_PREFS);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<UIPreferences>;
    const validTheme = THEMES.some((t) => t.id === parsed.theme)
      ? (parsed.theme as ThemeId)
      : DEFAULT_PREFS.theme;
    const validSurface: SurfaceStyle =
      parsed.surface === "studio" || parsed.surface === "floating" || parsed.surface === "glass"
        ? parsed.surface
        : DEFAULT_PREFS.surface;
    const validDensity: DensityMode =
      parsed.density === "compact" || parsed.density === "balanced" || parsed.density === "spacious"
        ? parsed.density
        : DEFAULT_PREFS.density;
    const fontSize =
      typeof parsed.terminalFontSize === "number" &&
      parsed.terminalFontSize >= 10 &&
      parsed.terminalFontSize <= 20
        ? Math.round(parsed.terminalFontSize)
        : DEFAULT_PREFS.terminalFontSize;
    return {
      theme: validTheme,
      surface: validSurface,
      density: validDensity,
      terminalFontSize: fontSize,
      zenMode: Boolean(parsed.zenMode),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePreferences(prefs: UIPreferences): void {
  try {
    localStorage.setItem(LS_PREFS, JSON.stringify(prefs));
  } catch {
    /* best effort */
  }
}

export function getThemeSpec(id: ThemeId): ThemeSpec {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function applyPreferences(prefs: UIPreferences): void {
  const root = document.documentElement;
  const spec = getThemeSpec(prefs.theme);

  root.dataset.theme = spec.id;
  root.dataset.surface = prefs.surface;
  root.dataset.density = prefs.density;
  root.style.colorScheme = spec.isLight ? "light" : "dark";

  for (const [key, value] of Object.entries(spec.vars)) {
    root.style.setProperty(key, value);
  }

  document.body.classList.toggle("is-zen", prefs.zenMode);
  document.body.classList.toggle("is-light", spec.isLight);
}
