"use strict";

const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("zani", {
  pickFolder: (current) => ipcRenderer.invoke("zani:pick-folder", current),
  pickFile: (options) => ipcRenderer.invoke("zani:pick-file", options),
  openProject: () => ipcRenderer.invoke("zani:open-project"),
  openExternal: (url) => ipcRenderer.invoke("zani:open-external", url),
  writeClipboard: (text) => ipcRenderer.invoke("zani:write-clipboard", text),
  readClipboard: () => ipcRenderer.invoke("zani:read-clipboard"),
  paste: () => ipcRenderer.invoke("zani:paste"),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  savePasteImage: (data, type) => ipcRenderer.invoke("zani:save-paste-image", data, type),
  getPrefs: () => ipcRenderer.invoke("zani:get-prefs"),
  savePrefs: (prefs) => ipcRenderer.invoke("zani:save-prefs", prefs),
  info: () => ipcRenderer.invoke("zani:info"),
  watchPlayback: (on) => ipcRenderer.invoke("zani:watch-playback", Boolean(on)),
  onPlayback: (fn) => {
    const listener = (_event, frame) => fn(frame);
    ipcRenderer.on("zani:playback", listener);
    return () => ipcRenderer.removeListener("zani:playback", listener);
  },
});
