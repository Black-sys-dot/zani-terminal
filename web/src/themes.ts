import { saveNativePrefs } from "./platform";

export type ThemeFamilyId =
  | "warm-obsidian"
  | "linear-slate"
  | "tokyo-night"
  | "tactile-hardware"
  | "phosphor-matrix"
  | "rose-pine";

export type ThemeId =
  | "warm-obsidian"
  | "warm-obsidian-light"
  | "linear-slate"
  | "linear-slate-light"
  | "tokyo-night"
  | "tokyo-night-light"
  | "tactile-hardware"
  | "tactile-hardware-light"
  | "phosphor-matrix"
  | "phosphor-matrix-light"
  | "rose-pine"
  | "rose-pine-light";

export type ThemeMode = "dark" | "light";
export type SurfaceStyle = "studio" | "floating" | "glass";
export type DensityMode = "compact" | "balanced" | "spacious";

/**
 * A UI theme changes the whole layout and feel, not just colours. Colour
 * palettes, dark/light, density and font size apply on top of every UI theme.
 * See docs/ui-themes.md for the roadmap and how to add one.
 */
export type UIThemeId = "classic" | "mission-control" | "frequency" | "swarm";

export type UIThemeSpec = {
  id: UIThemeId;
  name: string;
  tagline: string;
  description: string;
  highlights: string[];
};

export const UI_THEMES: readonly UIThemeSpec[] = [
  {
    id: "classic",
    name: "Classic",
    tagline: "Workspace rail, drawer & pane grid",
    description: "The original Zani layout: a rail of workspaces, a drawer of agents, and a resizable grid of terminals.",
    highlights: ["Workspace rail & folders", "Agent drawer", "Resizable pane grid"],
  },
  {
    id: "mission-control",
    name: "Mission Control",
    tagline: "A control room for your agents",
    description: "A live board of every agent across your workspaces: who is working, who needs your approval, and what each one printed last. Agents and workspaces get generated emblems instead of uploaded logos.",
    highlights: ["Live board & \"Needs you\" lane", "Desktop alerts & agent dock", "Generated emblems"],
  },
  {
    id: "frequency",
    name: "Frequency",
    tagline: "Tune one agent. Hear the rest.",
    description: "A radio receiver. One terminal fills the speaker. Every other agent is a station on the dial, and a ticker carries what you are not hearing.",
    highlights: ["One station in the speaker", "Dial across every agent", "Wire ticker"],
  },
  {
    id: "swarm",
    name: "Swarm",
    tagline: "Many agents. One codebase. Live.",
    description: "Launch a whole workspace as one swarm: a master plans and hands out tasks with a reason, every other agent builds at the same time through the zani MCP tools, and you watch it happen in a split code editor with every agent's cursor live.",
    highlights: ["Master + children over MCP", "Split editor with live cursors", "Board, talk & discussion.md"],
  },
];

/** Frequency wave-splitting sensitivity (0–100, stored under its old merge name). Song-relative; 100 keeps one wave. */
export const FREQUENCY_MERGE_THRESHOLD_DEFAULT = 68;
export const FREQUENCY_MERGE_THRESHOLD_MIN = 15;
export const FREQUENCY_MERGE_THRESHOLD_MAX = 100;

export type UIPreferences = {
  uiTheme: UIThemeId;
  theme: ThemeId;
  surface: SurfaceStyle;
  density: DensityMode;
  terminalFontSize: number;
  zenMode: boolean;
  /** Only used when uiTheme is frequency; percent of max playback level. */
  frequencyMergeThreshold: number;
  /** Swarm: most agents one workspace may hold (each runs a real CLI, so keep it sane). */
  swarmMaxAgents: number;
};

export const SWARM_MAX_AGENTS_DEFAULT = 12;
export const SWARM_MAX_AGENTS_LIMIT = 30;

export type ThemeSpec = {
  id: ThemeId;
  family: ThemeFamilyId;
  mode: ThemeMode;
  name: string;
  familyName: string;
  tagline: string;
  isLight: boolean;
  swatches: [string, string, string];
  vars: Record<string, string>;
};

export const THEMES: readonly ThemeSpec[] = [
  // 1. Warm Obsidian (Dark / Light)
  {
    id: "warm-obsidian",
    family: "warm-obsidian",
    mode: "dark",
    name: "Warm Obsidian",
    familyName: "Obsidian & Amber",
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
    id: "warm-obsidian-light",
    family: "warm-obsidian",
    mode: "light",
    name: "Warm Parchment",
    familyName: "Obsidian & Amber",
    tagline: "Warm sunlit parchment with burnt amber",
    isLight: true,
    swatches: ["#f4f1ea", "#ffffff", "#c26a19"],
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

  // 2. Linear Slate (Dark / Light)
  {
    id: "linear-slate",
    family: "linear-slate",
    mode: "dark",
    name: "Linear Slate",
    familyName: "Linear Slate",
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
    id: "linear-slate-light",
    family: "linear-slate",
    mode: "light",
    name: "Linear Cloud",
    familyName: "Linear Slate",
    tagline: "Crisp cool porcelain & electric indigo",
    isLight: true,
    swatches: ["#f1f5f9", "#ffffff", "#4f46e5"],
    vars: {
      "--bg-0": "#e8edf5",
      "--bg-1": "#f4f6fb",
      "--bg-2": "#ffffff",
      "--bg-3": "#e2e8f0",
      "--inset": "#dde3ee",
      "--line-1": "rgba(15, 23, 42, 0.08)",
      "--line-2": "rgba(15, 23, 42, 0.14)",
      "--line-3": "rgba(79, 70, 229, 0.30)",
      "--ink-1": "#0f172a",
      "--ink-2": "#334155",
      "--ink-3": "#64748b",
      "--ink-4": "#94a3b8",
      "--signal": "#4f46e5",
      "--signal-ink": "#ffffff",
      "--signal-soft": "rgba(79, 70, 229, 0.12)",
      "--struct": "#0284c7",
      "--struct-soft": "rgba(2, 132, 199, 0.11)",
      "--ok": "#16a34a",
      "--danger": "#dc2626",
      "--warn": "#d97706",
      "--term-bg": "#fafbfe",
      "--term-fg": "#0f172a",
      "--term-selection": "#c7d2fe",
      "--term-black": "#1e293b",
      "--term-magenta": "#7c3aed",
      "--term-cyan": "#0891b2",
      "--term-bright": "#020617",
      "--hover-tint": "rgba(15, 23, 42, 0.04)",
      "--hover-tint-strong": "rgba(15, 23, 42, 0.08)",
      "--chrome-bg": "rgba(244, 246, 251, 0.86)",
      "--card-bg": "linear-gradient(180deg, #ffffff, #f8fafc)",
      "--head-bg": "linear-gradient(180deg, #ffffff, #f1f5f9)",
    },
  },

  // 3. Tokyo Night (Dark / Light)
  {
    id: "tokyo-night",
    family: "tokyo-night",
    mode: "dark",
    name: "Tokyo Night",
    familyName: "Tokyo",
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
    id: "tokyo-night-light",
    family: "tokyo-night",
    mode: "light",
    name: "Tokyo Day",
    familyName: "Tokyo",
    tagline: "Crisp daylight mist with cobalt blue",
    isLight: true,
    swatches: ["#e1e2e7", "#f2f3f7", "#2e7de9"],
    vars: {
      "--bg-0": "#d5d6db",
      "--bg-1": "#e1e2e7",
      "--bg-2": "#f2f3f7",
      "--bg-3": "#cbccd2",
      "--inset": "#cecfd6",
      "--line-1": "rgba(55, 96, 191, 0.10)",
      "--line-2": "rgba(55, 96, 191, 0.18)",
      "--line-3": "rgba(46, 125, 233, 0.36)",
      "--ink-1": "#3760bf",
      "--ink-2": "#4c566a",
      "--ink-3": "#6172b0",
      "--ink-4": "#848cb5",
      "--signal": "#2e7de9",
      "--signal-ink": "#ffffff",
      "--signal-soft": "rgba(46, 125, 233, 0.14)",
      "--struct": "#7847bd",
      "--struct-soft": "rgba(120, 71, 189, 0.12)",
      "--ok": "#587539",
      "--danger": "#f52a65",
      "--warn": "#8c6c3e",
      "--term-bg": "#eceef4",
      "--term-fg": "#2c3448",
      "--term-selection": "#b7c1e3",
      "--term-black": "#374151",
      "--term-magenta": "#7847bd",
      "--term-cyan": "#007197",
      "--term-bright": "#111827",
      "--hover-tint": "rgba(55, 96, 191, 0.05)",
      "--hover-tint-strong": "rgba(55, 96, 191, 0.10)",
      "--chrome-bg": "rgba(225, 226, 231, 0.86)",
      "--card-bg": "linear-gradient(180deg, #f4f5f9, #eaecf2)",
      "--head-bg": "linear-gradient(180deg, #f2f3f7, #e4e6ed)",
    },
  },

  // 4. Tactile Hardware TE (Dark / Light)
  {
    id: "tactile-hardware",
    family: "tactile-hardware",
    mode: "dark",
    name: "Tactile TE",
    familyName: "Tactile TE",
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
    id: "tactile-hardware-light",
    family: "tactile-hardware",
    mode: "light",
    name: "Tactile Chalk",
    familyName: "Tactile TE",
    tagline: "Matte industrial chalk & vermilion orange",
    isLight: true,
    swatches: ["#efeee9", "#ffffff", "#e6511e"],
    vars: {
      "--bg-0": "#e4e3dc",
      "--bg-1": "#efeee9",
      "--bg-2": "#faf9f5",
      "--bg-3": "#dad8d0",
      "--inset": "#dcdbd3",
      "--line-1": "rgba(24, 24, 22, 0.08)",
      "--line-2": "rgba(24, 24, 22, 0.16)",
      "--line-3": "rgba(230, 81, 30, 0.34)",
      "--ink-1": "#181816",
      "--ink-2": "#484742",
      "--ink-3": "#73716a",
      "--ink-4": "#a19e95",
      "--signal": "#e6511e",
      "--signal-ink": "#ffffff",
      "--signal-soft": "rgba(230, 81, 30, 0.14)",
      "--struct": "#4a5d23",
      "--struct-soft": "rgba(74, 93, 35, 0.12)",
      "--ok": "#15803d",
      "--danger": "#dc2626",
      "--warn": "#d97706",
      "--term-bg": "#f7f6f1",
      "--term-fg": "#1c1c19",
      "--term-selection": "#fed7aa",
      "--term-black": "#292925",
      "--term-magenta": "#9a3412",
      "--term-cyan": "#0f766e",
      "--term-bright": "#000000",
      "--hover-tint": "rgba(24, 24, 22, 0.04)",
      "--hover-tint-strong": "rgba(24, 24, 22, 0.08)",
      "--chrome-bg": "rgba(239, 238, 233, 0.86)",
      "--card-bg": "linear-gradient(180deg, #faf9f5, #f2f1eb)",
      "--head-bg": "linear-gradient(180deg, #ffffff, #eae9e2)",
    },
  },

  // 5. Phosphor CRT (Dark / Light)
  {
    id: "phosphor-matrix",
    family: "phosphor-matrix",
    mode: "dark",
    name: "Phosphor CRT",
    familyName: "Phosphor",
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
    id: "phosphor-matrix-light",
    family: "phosphor-matrix",
    mode: "light",
    name: "Phosphor Paper",
    familyName: "Phosphor",
    tagline: "Crisp botanical mint paper & deep emerald",
    isLight: true,
    swatches: ["#ecf4ef", "#ffffff", "#059669"],
    vars: {
      "--bg-0": "#e0ece5",
      "--bg-1": "#ecf4ef",
      "--bg-2": "#f8fcfa",
      "--bg-3": "#d3e4da",
      "--inset": "#d7e7dd",
      "--line-1": "rgba(6, 78, 59, 0.09)",
      "--line-2": "rgba(6, 78, 59, 0.16)",
      "--line-3": "rgba(5, 150, 105, 0.34)",
      "--ink-1": "#063b2b",
      "--ink-2": "#1b5e47",
      "--ink-3": "#4b7a68",
      "--ink-4": "#88ab9c",
      "--signal": "#059669",
      "--signal-ink": "#ffffff",
      "--signal-soft": "rgba(5, 150, 105, 0.14)",
      "--struct": "#0d9488",
      "--struct-soft": "rgba(13, 148, 136, 0.12)",
      "--ok": "#16a34a",
      "--danger": "#e11d48",
      "--warn": "#d97706",
      "--term-bg": "#f5fbf7",
      "--term-fg": "#063b2b",
      "--term-selection": "#a7f3d0",
      "--term-black": "#064e3b",
      "--term-magenta": "#7c3aed",
      "--term-cyan": "#0d9488",
      "--term-bright": "#022c22",
      "--hover-tint": "rgba(6, 78, 59, 0.05)",
      "--hover-tint-strong": "rgba(6, 78, 59, 0.09)",
      "--chrome-bg": "rgba(236, 244, 239, 0.86)",
      "--card-bg": "linear-gradient(180deg, #f8fcfa, #eff7f2)",
      "--head-bg": "linear-gradient(180deg, #ffffff, #e6f2eb)",
    },
  },

  // 6. Rosé Pine (Dark / Dawn Light)
  {
    id: "rose-pine",
    family: "rose-pine",
    mode: "dark",
    name: "Rosé Pine",
    familyName: "Rosé Pine",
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
    id: "rose-pine-light",
    family: "rose-pine",
    mode: "light",
    name: "Rosé Pine Dawn",
    familyName: "Rosé Pine",
    tagline: "Warm sunlit cream & muted rosewood",
    isLight: true,
    swatches: ["#faf4ed", "#fffaf3", "#d7827e"],
    vars: {
      "--bg-0": "#f2e9e1",
      "--bg-1": "#faf4ed",
      "--bg-2": "#fffaf3",
      "--bg-3": "#ebe0d6",
      "--inset": "#ede4da",
      "--line-1": "rgba(87, 82, 121, 0.09)",
      "--line-2": "rgba(87, 82, 121, 0.16)",
      "--line-3": "rgba(215, 130, 126, 0.36)",
      "--ink-1": "#575279",
      "--ink-2": "#6e6a86",
      "--ink-3": "#9893a5",
      "--ink-4": "#b8b3c2",
      "--signal": "#d7827e",
      "--signal-ink": "#ffffff",
      "--signal-soft": "rgba(215, 130, 126, 0.16)",
      "--struct": "#907aa9",
      "--struct-soft": "rgba(144, 122, 169, 0.14)",
      "--ok": "#286983",
      "--danger": "#b4637a",
      "--warn": "#ea9d34",
      "--term-bg": "#fffaf3",
      "--term-fg": "#575279",
      "--term-selection": "#f2decf",
      "--term-black": "#575279",
      "--term-magenta": "#907aa9",
      "--term-cyan": "#56949f",
      "--term-bright": "#393552",
      "--hover-tint": "rgba(87, 82, 121, 0.04)",
      "--hover-tint-strong": "rgba(87, 82, 121, 0.08)",
      "--chrome-bg": "rgba(250, 244, 237, 0.86)",
      "--card-bg": "linear-gradient(180deg, #fffaf3, #f7efe5)",
      "--head-bg": "linear-gradient(180deg, #fffaf3, #f3e9de)",
    },
  },
];

export const THEME_FAMILIES: readonly {
  family: ThemeFamilyId;
  label: string;
  dark: ThemeSpec;
  light: ThemeSpec;
}[] = [
  "warm-obsidian",
  "linear-slate",
  "tokyo-night",
  "tactile-hardware",
  "phosphor-matrix",
  "rose-pine",
].map((fam) => {
  const family = fam as ThemeFamilyId;
  const dark = THEMES.find((t) => t.family === family && t.mode === "dark")!;
  const light = THEMES.find((t) => t.family === family && t.mode === "light")!;
  return { family, label: dark.familyName, dark, light };
});

const LS_PREFS = "zani.prefs.v2";

export const DEFAULT_PREFS: UIPreferences = {
  uiTheme: "classic",
  theme: "warm-obsidian",
  surface: "studio",
  density: "balanced",
  terminalFontSize: 13,
  zenMode: false,
  frequencyMergeThreshold: FREQUENCY_MERGE_THRESHOLD_DEFAULT,
  swarmMaxAgents: SWARM_MAX_AGENTS_DEFAULT,
};

export function normalizeFrequencyMergeThreshold(raw: unknown): number {
  if (typeof raw !== "number" || Number.isNaN(raw)) return FREQUENCY_MERGE_THRESHOLD_DEFAULT;
  return Math.round(
    Math.max(
      FREQUENCY_MERGE_THRESHOLD_MIN,
      Math.min(FREQUENCY_MERGE_THRESHOLD_MAX, raw),
    ),
  );
}

export function normalizePreferences(raw: unknown): UIPreferences {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_PREFS };
  const parsed = raw as Partial<UIPreferences>;
  const normalizedTheme =
    (parsed.theme as string) === "daylight-paper" ? "warm-obsidian-light" : parsed.theme;
  const validTheme = THEMES.some((t) => t.id === normalizedTheme)
    ? (normalizedTheme as ThemeId)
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
  const validUiTheme = UI_THEMES.some((t) => t.id === parsed.uiTheme)
    ? (parsed.uiTheme as UIThemeId)
    : DEFAULT_PREFS.uiTheme;
  return {
    uiTheme: validUiTheme,
    theme: validTheme,
    surface: validSurface,
    density: validDensity,
    terminalFontSize: fontSize,
    zenMode: Boolean(parsed.zenMode),
    frequencyMergeThreshold: normalizeFrequencyMergeThreshold(parsed.frequencyMergeThreshold),
    swarmMaxAgents:
      typeof parsed.swarmMaxAgents === "number" && parsed.swarmMaxAgents >= 2
        ? Math.min(SWARM_MAX_AGENTS_LIMIT, Math.round(parsed.swarmMaxAgents))
        : SWARM_MAX_AGENTS_DEFAULT,
  };
}

export function loadPreferences(): UIPreferences {
  try {
    const raw = localStorage.getItem(LS_PREFS);
    if (!raw) return { ...DEFAULT_PREFS };
    return normalizePreferences(JSON.parse(raw));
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
  void saveNativePrefs(prefs);
}

export function getThemeSpec(id: ThemeId): ThemeSpec {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

export function getUIThemeSpec(id: UIThemeId): UIThemeSpec {
  return UI_THEMES.find((t) => t.id === id) ?? UI_THEMES[0];
}

export function applyPreferences(prefs: UIPreferences): void {
  const root = document.documentElement;
  const spec = getThemeSpec(prefs.theme);

  root.dataset.ui = prefs.uiTheme;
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
