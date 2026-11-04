"use strict";

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("zani", {
  pickFolder: () => ipcRenderer.invoke("zani:pick-folder"),
  openProject: () => ipcRenderer.invoke("zani:open-project"),
  info: () => ipcRenderer.invoke("zani:info"),
});
