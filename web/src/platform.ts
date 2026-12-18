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
  paste?: () => Promise<boolean>;
  pathForFile?: (file: File) => string;
  savePasteImage?: (data: ArrayBuffer, type: string) => Promise<string | null>;
  getPrefs?: () => Promise<unknown>;
  savePrefs?: (prefs: unknown) => Promise<boolean>;
  info: () => Promise<NativeInfo>;
  watchPlayback?: (on: boolean) => Promise<boolean>;
  onPlayback?: (
    fn: (frame: { level: number; rms?: number; bands: number[]; wave: number[]; spectrum?: number[] }) => void,
  ) => () => void;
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

/** Run a native paste into the focused element. False when unavailable. */
export async function nativePaste(): Promise<boolean> {
  if (!native?.paste) return false;
  try {
    return Boolean(await native.paste());
  } catch {
    return false;
  }
}

/**
 * Paths an agent CLI can attach for files from a paste event: the file's own
 * path when it exists on disk, otherwise (an image copied straight to the
 * clipboard) a private temp copy. Null without the native bridge.
 */
export async function pastedFilePaths(files: File[]): Promise<string[] | null> {
  if (!native?.pathForFile || !native.savePasteImage) return null;
  const paths: string[] = [];
  for (const file of files) {
    const onDisk = native.pathForFile(file);
    if (onDisk) {
      paths.push(onDisk);
      continue;
    }
    if (!file.type.startsWith("image/")) continue;
    try {
      const saved = await native.savePasteImage(await file.arrayBuffer(), file.type);
      if (saved) paths.push(saved);
    } catch {
      /* skip this file */
    }
  }
  return paths;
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
