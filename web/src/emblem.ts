/**
 * Generated "mission patch" emblems used by the Mission Control UI theme
 * instead of uploaded logos: a gradient badge (round for agents, hexagonal
 * for workspaces) with a symbol in the middle. Deterministic per name, so an
 * agent or workspace always gets the same emblem.
 */

export type EmblemKind = "agent" | "workspace";

/** True while the Mission Control UI theme is active. */
export function isMissionUI(): boolean {
  return document.documentElement.dataset.ui === "mission-control";
}

function hash(text: string): number {
  // FNV-1a, 32 bit.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Symbols, drawn as strokes in a 24x24 box. */
const MOTIFS: Record<string, string> = {
  rocket:
    '<path d="M12 2.8c3.1 2 4.6 5.6 4.6 9.6l-2.1 3.6h-5l-2.1-3.6c0-4 1.5-7.6 4.6-9.6z"/><circle cx="12" cy="9.6" r="1.7"/><path d="M9.5 16l-2.2 4.2 3.2-1.6M14.5 16l2.2 4.2-3.2-1.6"/>',
  orbit:
    '<circle cx="12" cy="12" r="4.6"/><ellipse cx="12" cy="12" rx="10" ry="3.6" transform="rotate(-25 12 12)"/>',
  bolt: '<path d="M13.4 2.8 5.8 13.6h5.4L10.2 21.2l8-11h-5.4z"/>',
  spark:
    '<path d="M12 3c.9 4.7 2.5 6.3 7.2 7.2-4.7.9-6.3 2.5-7.2 7.2-.9-4.7-2.5-6.3-7.2-7.2C9.5 9.3 11.1 7.7 12 3z"/><path d="M18.6 16.2v3.6M16.8 18h3.6"/>',
  radar:
    '<circle cx="12" cy="12" r="8.6"/><circle cx="12" cy="12" r="4.4"/><path d="M12 12l6.1-6.1"/><circle cx="15.6" cy="9" r="1.1" fill="currentColor"/>',
  chevrons: '<path d="M5.5 9.5 12 5l6.5 4.5M5.5 14.5 12 10l6.5 4.5M5.5 19.5 12 15l6.5 4.5"/>',
  comet:
    '<circle cx="16" cy="8" r="3.2"/><path d="M13.6 10.4 4 20M12.6 7.2 6.2 13.6M16.8 11.4l-6.4 6.4"/>',
  atom:
    '<circle cx="12" cy="12" r="1.6" fill="currentColor"/><ellipse cx="12" cy="12" rx="9.4" ry="3.7"/><ellipse cx="12" cy="12" rx="9.4" ry="3.7" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9.4" ry="3.7" transform="rotate(120 12 12)"/>',
  crosshair:
    '<circle cx="12" cy="12" r="7.2"/><path d="M12 2.4v5M12 16.6v5M2.4 12h5M16.6 12h5"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/>',
  crystal: '<path d="M8 3.8h8l4.2 5.2L12 20.4 3.8 9z"/><path d="M3.8 9h16.4M12 20.4 9 9l3-5.2L15 9z"/>',
  wave: '<path d="M2.8 9.2c3-3.2 6.2 3.2 9.2 0s6.2 3.2 9.2 0M2.8 15c3-3.2 6.2 3.2 9.2 0s6.2 3.2 9.2 0"/>',
  moon: '<path d="M18.8 14.6A7.6 7.6 0 0 1 9.4 5.2a7.6 7.6 0 1 0 9.4 9.4z"/><path d="M17.2 3.6v3.2M15.6 5.2h3.2"/>',
  flame:
    '<path d="M12 21.2c-3.7 0-6.2-2.4-6.2-5.7 0-3.7 3.1-5.5 3.7-9.1 2 1.3 3.1 3.2 3.3 4.7.9-.8 1.5-2 1.6-3.4 2.4 2 3.8 4.5 3.8 7.8 0 3.3-2.5 5.7-6.2 5.7z"/><path d="M12 21.2c-1.5 0-2.5-1-2.5-2.4 0-1.6 1.3-2.4 2.5-3.8 1.2 1.4 2.5 2.2 2.5 3.8 0 1.4-1 2.4-2.5 2.4z"/>',
  compass: '<circle cx="12" cy="12" r="8.8"/><path d="M15.8 8.2l-2.2 5.4-5.4 2.2 2.2-5.4z"/><circle cx="12" cy="12" r=".9" fill="currentColor"/>',
  core: '<path d="M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z"/><path d="M12 8.4l3.1 1.8v3.6L12 15.6l-3.1-1.8v-3.6z" fill="currentColor"/>',
  scanner:
    '<path d="M2.6 12S6.2 5.4 12 5.4 21.4 12 21.4 12 17.8 18.6 12 18.6 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  satellite:
    '<path d="M4.4 9.6 9.6 4.4l2.6 2.6L7 12.2zM19.6 14.4l-5.2 5.2-2.6-2.6 5.2-5.2z"/><path d="M9.6 9.6l4.8 4.8"/><path d="M16.2 4.2a3.6 3.6 0 0 1 3.6 3.6M15.8 6.6a1.6 1.6 0 0 1 1.6 1.6"/>',
  star: '<path d="M12 3.2l2.6 5.5 6 .8-4.4 4.1 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.1 6-.8z"/>',
  terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M7 10l3 2.5L7 15M12.5 15.5h4.5"/>',
  code: '<path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5M13.4 4.8l-2.8 14.4"/>',
  git: '<circle cx="6.5" cy="5.5" r="2.2"/><circle cx="6.5" cy="18.5" r="2.2"/><circle cx="17.5" cy="8" r="2.2"/><path d="M6.5 7.7v8.6M17.5 10.2c0 4-4.5 4.2-9.6 6.6"/>',
  database:
    '<ellipse cx="12" cy="5.8" rx="7.5" ry="2.8"/><path d="M4.5 5.8v12.4c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8V5.8M4.5 12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8"/>',
  cloud: '<path d="M7 18.5h10.2a4.3 4.3 0 0 0 .5-8.6 6 6 0 0 0-11.5 1.6A3.6 3.6 0 0 0 7 18.5z"/>',
  globe:
    '<circle cx="12" cy="12" r="8.8"/><path d="M3.2 12h17.6M12 3.2c2.6 2.4 3.9 5.4 3.9 8.8s-1.3 6.4-3.9 8.8c-2.6-2.4-3.9-5.4-3.9-8.8S9.4 5.6 12 3.2z"/>',
  shield: '<path d="M12 3 19.5 6v5.6c0 4.6-3.1 8-7.5 9.4-4.4-1.4-7.5-4.8-7.5-9.4V6z"/><path d="M8.8 12.2l2.2 2.2 4.4-4.6"/>',
  cube: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
  flask: '<path d="M9.5 3h5M10.3 3v6.2L4.8 18.4A1.8 1.8 0 0 0 6.4 21h11.2a1.8 1.8 0 0 0 1.6-2.6l-5.5-9.2V3"/><path d="M7.2 14.5h9.6"/>',
  bug: '<rect x="7.5" y="8" width="9" height="12" rx="4.5"/><path d="M9.5 8a2.5 2.5 0 0 1 5 0M12 12v8M3.5 13h4M16.5 13h4M4.5 8.5l3 2M19.5 8.5l-3 2M4.5 18.5l3-2M19.5 18.5l-3-2"/>',
  gamepad:
    '<path d="M7.5 7.5h9a4.5 4.5 0 0 1 4.4 5.4l-.8 4a2.4 2.4 0 0 1-4.2 1L14.4 16H9.6l-1.5 1.9a2.4 2.4 0 0 1-4.2-1l-.8-4A4.5 4.5 0 0 1 7.5 7.5z"/><path d="M8 10.5v3M6.5 12h3"/><circle cx="15.5" cy="11" r=".9" fill="currentColor"/><circle cx="17" cy="13" r=".9" fill="currentColor"/>',
  music: '<path d="M9 18V5.5l10-2v12.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3z"/>',
  chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z"/><path d="M8.5 9.2h7M8.5 12.2h4.5"/>',
  bot: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 5.2V8M9.5 16.2h5"/><circle cx="12" cy="4" r="1.2"/><circle cx="9.5" cy="12.6" r="1" fill="currentColor"/><circle cx="14.5" cy="12.6" r="1" fill="currentColor"/>',
  neural:
    '<circle cx="12" cy="5" r="1.8"/><circle cx="5" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/><circle cx="8" cy="19" r="1.8"/><circle cx="16" cy="19" r="1.8"/><path d="M10.6 6.2 6.3 10.7M13.4 6.2l4.3 4.5M6.1 13.6l1.2 3.7M17.9 13.6l-1.2 3.7M9.8 19h4.4M6.8 12h10.4"/>',
  chart: '<path d="M4 20h16M7 16.5v-4M11.5 16.5V8M16 16.5V11"/><path d="M5.5 9.5 11 5l4 3 4.5-3.5"/>',
  book: '<path d="M4.5 5.5c2.6-1.3 5.1-1.3 7.5 0v14c-2.4-1.3-4.9-1.3-7.5 0zM19.5 5.5c-2.6-1.3-5.1-1.3-7.5 0v14c2.4-1.3 4.9-1.3 7.5 0z"/>',
  leaf: '<path d="M5 19c0-8.5 5-14 15-14 0 10-5.5 15-14 15"/><path d="M5 19 13 11"/>',
};

/** Symbols offered in the emblem picker, in display order, with labels. */
export const EMBLEM_SYMBOLS: ReadonlyArray<{ id: string; label: string }> = [
  ["rocket", "Rocket"], ["orbit", "Planet"], ["satellite", "Satellite"], ["radar", "Radar"],
  ["comet", "Comet"], ["moon", "Moon"], ["star", "Star"], ["spark", "Spark"],
  ["bolt", "Bolt"], ["flame", "Flame"], ["atom", "Atom"], ["core", "Core"],
  ["crystal", "Crystal"], ["crosshair", "Crosshair"], ["compass", "Compass"], ["scanner", "Scanner"],
  ["chevrons", "Chevrons"], ["wave", "Wave"], ["terminal", "Terminal"], ["code", "Code"],
  ["git", "Git branch"], ["bug", "Bug"], ["flask", "Lab"], ["database", "Database"],
  ["cloud", "Cloud"], ["globe", "Globe"], ["shield", "Shield"], ["cube", "Cube"],
  ["bot", "Bot"], ["neural", "Neural net"], ["chat", "Chat"], ["video", "Video"],
  ["music", "Music"], ["gamepad", "Game"], ["chart", "Chart"], ["book", "Book"],
  ["leaf", "Leaf"],
].map(([id, label]) => ({ id, label }));

const AUTO_MOTIFS = Object.keys(MOTIFS);

/** Workspace names that say what they are get a matching symbol. */
const WORKSPACE_KEYWORDS: Array<[RegExp, string]> = [
  [/zani/, "radar"],
  [/git|github|gitlab/, "git"],
  [/music|lmms|audio|song|sound/, "music"],
  [/video|youtube|\byt\b|shorts|clip|film/, "video"],
  [/discord|chat|slack|telegram|whatsapp/, "chat"],
  [/\bbots?\b|agent/, "bot"],
  [/lora|train|model|\bml\b|neural|\bai\b/, "neural"],
  [/data|\bdb\b|sql|postgres/, "database"],
  [/cloud|server|deploy|infra/, "cloud"],
  [/game|play/, "gamepad"],
  [/web|site|browser|frontend/, "globe"],
  [/test|lab|experiment|sim/, "flask"],
  [/story|book|doc|write|blog|library/, "book"],
  [/secur|auth|vault/, "shield"],
  [/bug|debug|fix/, "bug"],
  [/stat|chart|analytic|metric|finance|trade/, "chart"],
  [/space|rocket|launch/, "rocket"],
];

/** Well-known agent CLIs get a fitting symbol instead of a random one. */
const KEYWORD_MOTIFS: Array<[RegExp, string]> = [
  [/claude/, "spark"],
  [/gemini/, "star"],
  [/codex|openai|gpt/, "core"],
  [/cursor/, "crosshair"],
  [/antigravity|\bagy\b/, "orbit"],
  [/grok/, "scanner"],
  [/aider|copilot/, "comet"],
  [/zani/, "radar"],
  [/build/, "chevrons"],
];

type Palette = { a: string; b: string; ring: string };

/** Curated gradient pairs [from hue, to hue]: no muddy olives or browns. */
const PALETTES: ReadonlyArray<[number, number]> = [
  [188, 222], // cyan → blue
  [262, 232], // violet → indigo
  [300, 268], // magenta → purple
  [352, 322], // coral → rose
  [32, 8], // amber → ember
  [158, 192], // emerald → teal
  [208, 252], // sky → indigo
  [328, 288], // pink → violet
  [174, 146], // aqua → green
  [276, 304], // purple → orchid
  [4, 340], // red → crimson
  [228, 196], // blue → cyan
];

/** Number of colours offered in the emblem picker. */
export const EMBLEM_COLOR_COUNT = PALETTES.length;

/** CSS gradient for a colour swatch in the picker. */
export function emblemSwatch(index: number): string {
  const [hue, hue2] = PALETTES[index % PALETTES.length];
  return `linear-gradient(135deg, hsl(${hue} 80% 60%), hsl(${hue2} 70% 36%))`;
}

/**
 * A stored emblem choice, "symbol:colour". Either part may be empty, which
 * means "from the name" (so "" is fully automatic).
 */
export function parseEmblem(value: string | undefined): { symbol: string; color: number | null } {
  const [rawSymbol = "", rawColor = ""] = (value ?? "").split(":");
  const symbol = rawSymbol in MOTIFS ? rawSymbol : "";
  const color = /^\d+$/.test(rawColor) ? Number(rawColor) % PALETTES.length : null;
  return { symbol, color };
}

export function formatEmblem(symbol: string, color: number | null): string {
  return symbol || color !== null ? `${symbol}:${color ?? ""}` : "";
}

function paletteFor(index: number): Palette {
  const [hue, hue2] = PALETTES[index % PALETTES.length];
  return {
    a: `hsl(${hue} 80% 60%)`,
    b: `hsl(${hue2} 70% 36%)`,
    ring: `hsl(${hue} 88% 72%)`,
  };
}

/** Faint texture inside the badge; one of four, picked from the hash. */
function pattern(kind: number, clip: string): string {
  const style = 'stroke="#fff" stroke-opacity=".16" fill="none" stroke-width="1"';
  let body = "";
  switch (kind % 4) {
    case 0: // dial ticks
      for (let i = 0; i < 24; i += 1) {
        const angle = (i / 24) * Math.PI * 2;
        const inner = i % 6 === 0 ? 14.2 : 15.6;
        const x1 = 24 + Math.cos(angle) * inner;
        const y1 = 24 + Math.sin(angle) * inner;
        const x2 = 24 + Math.cos(angle) * 17;
        const y2 = 24 + Math.sin(angle) * 17;
        body += `<line x1="${x1.toFixed(2)}" y1="${y1.toFixed(2)}" x2="${x2.toFixed(2)}" y2="${y2.toFixed(2)}"/>`;
      }
      break;
    case 1: // diagonal stripes
      for (let i = -48; i < 48; i += 5) body += `<line x1="${i}" y1="0" x2="${i + 48}" y2="48"/>`;
      break;
    case 2: // concentric rings
      body = '<circle cx="24" cy="24" r="16"/><circle cx="24" cy="24" r="12.5" stroke-dasharray="2 3"/>';
      break;
    default: // horizon lines
      for (let y = 30; y < 46; y += 3.2) body += `<line x1="0" y1="${y.toFixed(1)}" x2="48" y2="${y.toFixed(1)}"/>`;
  }
  return `<g class="emblem-pattern" ${style} clip-path="url(#${clip})">${body}</g>`;
}

function hexPath(cx: number, cy: number, r: number): string {
  const points: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = Math.PI / 6 + (i * Math.PI) / 3;
    points.push(`${(cx + Math.cos(angle) * r).toFixed(2)} ${(cy + Math.sin(angle) * r).toFixed(2)}`);
  }
  return `M${points.join("L")}Z`;
}

/** The symbol an emblem gets when none is chosen. */
export function autoSymbol(name: string, kind: EmblemKind): string {
  const key = name.trim().toLowerCase() || "?";
  const known = (kind === "agent" ? KEYWORD_MOTIFS : WORKSPACE_KEYWORDS).find(([re]) => re.test(key));
  return known ? known[1] : AUTO_MOTIFS[(hash(`${kind}:${key}`) >>> 4) % AUTO_MOTIFS.length];
}

let uid = 0;

/**
 * Emblem SVG markup. Colour and symbol come from `choice` ("symbol:colour",
 * see parseEmblem) where set, otherwise from the name.
 */
export function emblemSvg(name: string, kind: EmblemKind, choice = ""): string {
  const key = name.trim().toLowerCase() || "?";
  const h = hash(`${kind}:${key}`);
  const picked = parseEmblem(choice);
  const colors = paletteFor(picked.color ?? h);
  uid += 1;
  const id = `emb${uid}`;

  const motif = MOTIFS[picked.symbol || autoSymbol(name, kind)];

  const round = kind === "agent";
  const outer = round ? '<circle cx="24" cy="24" r="19"/>' : `<path d="${hexPath(24, 24, 21.5)}"/>`;
  const shape = round
    ? `<circle cx="24" cy="24" r="19" fill="url(#${id}g)"/>`
    : `<path d="${hexPath(24, 24, 21.5)}" stroke-linejoin="round" fill="url(#${id}g)"/>`;
  const inner = round
    ? '<circle cx="24" cy="24" r="16.4" fill="none" stroke="#fff" stroke-opacity=".32" stroke-width="1"/>'
    : `<path d="${hexPath(24, 24, 18.4)}" fill="none" stroke="#fff" stroke-opacity=".32" stroke-width="1" stroke-linejoin="round"/>`;

  // Agents: a partial orbit ring with a satellite dot, placed by the hash.
  let orbit = "";
  if (round) {
    const start = ((h >>> 13) % 360) * (Math.PI / 180);
    const sweep = Math.PI * 1.25;
    const r = 22.6;
    const x1 = 24 + Math.cos(start) * r;
    const y1 = 24 + Math.sin(start) * r;
    const x2 = 24 + Math.cos(start + sweep) * r;
    const y2 = 24 + Math.sin(start + sweep) * r;
    orbit =
      `<g class="emblem-orbit">` +
      `<path d="M${x1.toFixed(2)} ${y1.toFixed(2)}A${r} ${r} 0 1 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${colors.ring}" stroke-opacity=".85" stroke-width="1.3" stroke-linecap="round"/>` +
      `<circle cx="${x2.toFixed(2)}" cy="${y2.toFixed(2)}" r="1.9" fill="${colors.ring}"/>` +
      `</g>`;
  }

  return (
    `<svg class="emblem-svg emblem-svg--${kind}" viewBox="0 0 48 48" aria-hidden="true">` +
    `<defs>` +
    `<linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${colors.a}"/><stop offset="1" stop-color="${colors.b}"/></linearGradient>` +
    `<radialGradient id="${id}h" cx=".3" cy=".22" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".38"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient>` +
    `<clipPath id="${id}c">${outer}</clipPath>` +
    `</defs>` +
    orbit +
    shape +
    pattern(h >>> 20, `${id}c`) +
    `<g clip-path="url(#${id}c)"><rect width="48" height="48" fill="url(#${id}h)"/></g>` +
    inner +
    `<g transform="translate(11.2 12.1) scale(1.07)" fill="none" stroke="rgba(0,0,0,.32)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" color="rgba(0,0,0,.32)">${motif}</g>` +
    `<g transform="translate(11.2 11.2) scale(1.07)" fill="none" stroke="#fff" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" color="#fff">${motif}</g>` +
    `</svg>`
  );
}

/** An emblem in a sizing wrapper (`.emblem`); size it with CSS. */
export function createEmblem(name: string, kind: EmblemKind, extraClass = "", choice = ""): HTMLElement {
  const node = document.createElement("span");
  node.className = `emblem emblem--${kind} ${extraClass}`.trim();
  node.innerHTML = emblemSvg(name, kind, choice);
  return node;
}
