import type { Connection } from "./state";

export function messageOf(err: unknown): string {
  if (err instanceof DOMException && err.name === "TimeoutError") {
    return "The server took too long to respond";
  }
  if (err instanceof TypeError) return "Cannot reach the Zani server";
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return "Something went wrong";
}

export function shortenPath(path: string, max = 46): string {
  if (path.length <= max) return path;
  const parts = path.split("/").filter(Boolean);
  if (!parts.length) return path;
  let tail = "";
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const candidate = `/${parts[index]}${tail}`;
    if (candidate.length + 2 > max) break;
    tail = candidate;
  }
  return tail ? `…${tail}` : `…/${parts[parts.length - 1]}`;
}

export function basename(path: string): string {
  const parts = path.split("/").filter(Boolean);
  return parts[parts.length - 1] || path;
}

export function avatarTone(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash + char.charCodeAt(0)) % 4;
  return `tone-${hash}`;
}

export function logoUrl(agentId: string, version?: string): string {
  const url = `/api/agents/${encodeURIComponent(agentId)}/logo`;
  return version ? `${url}?v=${encodeURIComponent(version)}` : url;
}

export function workspaceLogoUrl(workspaceId: string, version?: string): string {
  const url = `/api/workspaces/${encodeURIComponent(workspaceId)}/logo`;
  return version ? `${url}?v=${encodeURIComponent(version)}` : url;
}

export function nameInitials(name: string, max = 2): string {
  const words = name.trim().split(/[\s_-]+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, max).toUpperCase();
  return words.slice(0, max).map((w) => w.charAt(0).toUpperCase()).join("");
}

export function statusLabel(phase: Connection): string {
  switch (phase) {
    case "connecting":
      return "Connecting";
    case "live":
      return "Live";
    case "ended":
      return "Ended";
    case "lost":
      return "Disconnected";
    default:
      return "Idle";
  }
}

export function layoutLabel(slots: number): string {
  switch (slots) {
    case 1:
      return "1 pane";
    case 2:
      return "2 panes · side by side";
    case 4:
      return "4 panes · 2×2";
    case 6:
      return "6 panes · 3×2";
    case 8:
      return "8 panes · 4×2";
    default:
      return `${slots} panes`;
  }
}

export function layoutShort(slots: number): string {
  switch (slots) {
    case 2:
      return "2×1";
    case 4:
      return "2×2";
    case 6:
      return "3×2";
    case 8:
      return "4×2";
    default:
      return "1×1";
  }
}

export function isMac(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}

export function shortcutLabel(keys: string): string {
  return isMac() ? keys.replace("Cmd", "⌘") : keys.replace("Cmd", "Ctrl");
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}
