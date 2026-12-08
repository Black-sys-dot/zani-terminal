"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zani", {
  pickFolder: (current) => ipcRenderer.invoke("zani:pick-folder", current),
  pickFile: (options) => ipcRenderer.invoke("zani:pick-file", options),
  openProject: () => ipcRenderer.invoke("zani:open-project"),
  openExternal: (url) => ipcRenderer.invoke("zani:open-external", url),
  writeClipboard: (text) => ipcRenderer.invoke("zani:write-clipboard", text),
  readClipboard: () => ipcRenderer.invoke("zani:read-clipboard"),
  readClipboardFiles: () => ipcRenderer.invoke("zani:read-clipboard-files"),
  getPrefs: () => ipcRenderer.invoke("zani:get-prefs"),
  savePrefs: (prefs) => ipcRenderer.invoke("zani:save-prefs", prefs),
  info: () => ipcRenderer.invoke("zani:info"),
});
