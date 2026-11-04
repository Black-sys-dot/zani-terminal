export type NativeInfo = {
  version: string;
  platform: string;
  packaged: boolean;
  project: string;
  channel?: string;
};

export type ZaniNativeBridge = {
  pickFolder: () => Promise<string | null>;
  openProject: () => Promise<string | null>;
  info: () => Promise<NativeInfo>;
};

declare global {
  interface Window {
    zani?: ZaniNativeBridge;
  }
}

export const native = typeof window !== "undefined" ? (window.zani ?? null) : null;

export async function pickNativeFolder(): Promise<string | null> {
  if (!native) return null;
  try {
    return await native.pickFolder();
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
