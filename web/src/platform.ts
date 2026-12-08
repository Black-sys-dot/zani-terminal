import { copyText } from "./format";

export type NativeInfo = {
  version: string;
  platform: string;
  packaged: boolean;
  project: string;
  channel?: string;
};

export type ZaniNativeBridge = {
  pickFolder: (current?: string) => Promise<string | null>;
  pickFile?: (options?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => Promise<string | null>;
  openProject: () => Promise<string | null>;
  openExternal?: (url: string) => Promise<boolean>;
  writeClipboard?: (text: string) => Promise<boolean>;
  readClipboard?: () => Promise<string>;
  readClipboardFiles?: () => Promise<string[]>;
  getPrefs?: () => Promise<unknown>;
  savePrefs?: (prefs: unknown) => Promise<boolean>;
  info: () => Promise<NativeInfo>;
};

declare global {
  interface Window {
    zani?: ZaniNativeBridge;
  }
}

export const native = typeof window !== "undefined" ? (window.zani ?? null) : null;

export async function openExternalUrl(url: string): Promise<boolean> {
  if (native?.openExternal) {
    try {
      const ok = await native.openExternal(url);
      if (ok) return true;
    } catch {
      /* fallback */
    }
  }
  try {
    const win = window.open(url, "_blank", "noopener,noreferrer");
    return Boolean(win);
  } catch {
    return false;
  }
}

export async function writeClipboard(text: string): Promise<boolean> {
  if (native?.writeClipboard) {
    try {
      const ok = await native.writeClipboard(text);
      if (ok) return true;
    } catch {
      /* fallback */
    }
  }
  return copyText(text);
}

export async function readClipboard(): Promise<string> {
  if (native?.readClipboard) {
    try {
      const text = await native.readClipboard();
      if (typeof text === "string") return text;
    } catch {
      /* fallback */
    }
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    return "";
  }
}

/**
 * Non-text clipboard content as file paths (copied files, or a copied image
 * saved to a temp PNG). Returns null when there is no native bridge (plain
 * browser), [] when the clipboard holds nothing attachable.
 */
export async function readClipboardFiles(): Promise<string[] | null> {
  if (!native?.readClipboardFiles) return null;
  try {
    const files = await native.readClipboardFiles();
    return Array.isArray(files) ? files.filter((f) => typeof f === "string" && f) : [];
  } catch {
    return [];
  }
}

export async function pickNativeFolder(current?: string): Promise<string | null> {
  if (!native) return null;
  try {
    return await native.pickFolder(current);
  } catch {
    return null;
  }
}

export async function pickNativeImage(): Promise<string | null> {
  if (!native || !native.pickFile) return null;
  try {
    return await native.pickFile({
      title: "Choose a logo image",
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "svg", "gif"] },
      ],
    });
  } catch {
    return null;
  }
}

export async function nativeInfo(): Promise<NativeInfo | null> {
  if (!native) return null;
  try {
    return await native.info();
  } catch {
    return null;
  }
}

export async function loadNativePrefs(): Promise<unknown | null> {
  if (!native?.getPrefs) return null;
  try {
    return await native.getPrefs();
  } catch {
    return null;
  }
}

export async function saveNativePrefs(prefs: unknown): Promise<void> {
  if (!native?.savePrefs) return;
  try {
    await native.savePrefs(prefs);
  } catch {
    /* best-effort */
  }
}
