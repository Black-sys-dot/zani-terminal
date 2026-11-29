export type WorkspacePresetIcon = {
  id: string;
  label: string;
  svg: string;
};

const stroke = 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

function wrap(path: string, extra = ""): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" ${stroke} ${extra}>${path}</svg>`;
}

export const WORKSPACE_PRESETS: readonly WorkspacePresetIcon[] = [
  {
    id: "default",
    label: "Initials (Abc)",
    svg: "",
  },
  {
    id: "terminal",
    label: "Terminal CLI",
    svg: wrap('<path d="M4 17l6-6-6-6"/><line x1="12" y1="19" x2="20" y2="19"/>'),
  },
  {
    id: "claude",
    label: "Claude Spark",
    svg: wrap('<path d="M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5z" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="var(--bg-1, #0b0d11)"/>'),
  },
  {
    id: "gemini",
    label: "Gemini Spark",
    svg: wrap('<path d="M12 2C12 7.5 7.5 12 2 12c5.5 0 10 4.5 10 10 0-5.5 4.5-10 10-10-5.5 0-10-4.5-10-10z" fill="currentColor"/>'),
  },
  {
    id: "openai",
    label: "AI Swirl",
    svg: wrap('<circle cx="12" cy="12" r="2.5" fill="currentColor"/><path d="M12 2a10 10 0 0 1 10 10c0 4.4-2.9 8.2-7 9.5M12 2a10 10 0 0 0-10 10c0 4.4 2.9 8.2 7 9.5M12 2v20M7 7.5a6 6 0 0 1 10 0M7 16.5a6 6 0 0 0 10 0"/>'),
  },
  {
    id: "bot",
    label: "Cyber Bot",
    svg: wrap('<rect x="3" y="10" width="18" height="11" rx="3"/><circle cx="8.5" cy="15.5" r="1.5" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.5" fill="currentColor"/><path d="M12 2v4M9 6h6M10 18.5h4"/>'),
  },
  {
    id: "bolt",
    label: "Lightning Surge",
    svg: wrap('<path d="M13 2L3 14h8l-1 8 11-12h-8l1-8z" fill="currentColor"/>'),
  },
  {
    id: "cube",
    label: "Cyber Cube",
    svg: wrap('<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>'),
  },
  {
    id: "git",
    label: "Git Branch",
    svg: wrap('<line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/>'),
  },
  {
    id: "code",
    label: "Code Brackets",
    svg: wrap('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" y1="4" x2="10" y2="20"/>'),
  },
  {
    id: "rocket",
    label: "Warp Rocket",
    svg: wrap('<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-2.05 9.05A22.18 22.18 0 0 1 15 12z"/>'),
  },
  {
    id: "shield",
    label: "Cyber Shield",
    svg: wrap('<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/>'),
  },
  {
    id: "database",
    label: "Database Cluster",
    svg: wrap('<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>'),
  },
  {
    id: "chip",
    label: "AI Processor",
    svg: wrap('<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>'),
  },
  {
    id: "neural",
    label: "Neural Network",
    svg: wrap('<circle cx="12" cy="12" r="2.5"/><circle cx="5" cy="7" r="2"/><circle cx="19" cy="7" r="2"/><circle cx="5" cy="17" r="2"/><circle cx="19" cy="17" r="2"/><path d="M6.8 8.2l3.4 2.6M13.8 13.2l3.4 2.6M6.8 15.8l3.4-2.6M13.8 10.8l3.4-2.6M12 5v4.5M12 14.5V19"/>'),
  },
  {
    id: "cloud",
    label: "Cloud Ops",
    svg: wrap('<path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/><polyline points="13 13 10 16 7 13"/>'),
  },
  {
    id: "target",
    label: "Target Radar",
    svg: wrap('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/>'),
  },
  {
    id: "fire",
    label: "Turbo Flame",
    svg: wrap('<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" fill="currentColor"/>'),
  },
  {
    id: "globe",
    label: "Global Mesh",
    svg: wrap('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'),
  },
  {
    id: "gamepad",
    label: "Game Arcade",
    svg: wrap('<line x1="6" y1="12" x2="10" y2="12"/><line x1="8" y1="10" x2="8" y2="14"/><circle cx="15" cy="13" r="1" fill="currentColor"/><circle cx="18" cy="11" r="1" fill="currentColor"/><rect x="2" y="6" width="20" height="12" rx="6"/>'),
  },
  {
    id: "layers",
    label: "Pane Layers",
    svg: wrap('<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>'),
  },
  {
    id: "infinity",
    label: "DevOps Loop",
    svg: wrap('<path d="M18.178 8c5.096 0 5.096 8 0 8-2.673 0-4.66-2.52-6.178-5-1.518-2.48-3.505-5-6.178-5-5.096 0-5.096 8 0 8 2.673 0 4.66-2.52 6.178-5 1.518 2.48 3.505 5 6.178 5z"/>'),
  },
  {
    id: "flask",
    label: "Research Lab",
    svg: wrap('<path d="M10 2v7.31L4.62 19.3A2 2 0 0 0 6.38 22h11.24a2 2 0 0 0 1.76-2.7L14 9.31V2M8.5 2h7M7 16h10"/>'),
  },
  {
    id: "ghost",
    label: "Phantom Stealth",
    svg: wrap('<circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/><path d="M12 2a8 8 0 0 0-8 8v12l3-3 2.5 2.5L12 19l2.5 2.5L17 19l3 3V10a8 8 0 0 0-8-8z"/>'),
  },
  {
    id: "bug",
    label: "Bug Hunter",
    svg: wrap('<rect x="8" y="6" width="8" height="14" rx="4"/><path d="M6 13h12M4 9l4 2M20 9l-4 2M4 17l4-2M20 17l-4-2M9 3l1 3M15 3l-1 3"/>'),
  },
];

const PRESET_MAP = new Map<string, WorkspacePresetIcon>(
  WORKSPACE_PRESETS.map((p) => [p.id, p]),
);

export function getWorkspacePreset(id: string): WorkspacePresetIcon | undefined {
  return PRESET_MAP.get(id);
}

export function getWorkspaceIconSvg(iconId: string): string | null {
  if (!iconId || iconId === "default" || iconId === "▦") return null;
  const preset = PRESET_MAP.get(iconId);
  if (preset && preset.svg) return preset.svg;
  if (iconId.startsWith("<svg")) return iconId;
  return null;
}
