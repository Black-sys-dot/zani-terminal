"use strict";

const { app, BrowserWindow, Menu, dialog, ipcMain, shell, clipboard } = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");
const { fileURLToPath } = require("url");

const APP_NAME = "Zani Harness";

// App code lives under ~/.local/share/zani-harness/versions/<version>.
// User data lives under ~/.local/share/zani-harness/user-data and is shared by
// every version, so promoting v2 never touches it. ZANI_USER_DATA isolates a
// development build.
const APP_HOME =
  process.env.ZANI_HOME ||
  (process.platform === "linux"
    ? path.join(os.homedir(), ".local", "share", "zani-harness")
    : path.join(app.getPath("appData"), "zani-harness"));
const USER_DATA = process.env.ZANI_USER_DATA || path.join(APP_HOME, "user-data");
const LEGACY_USER_DATA =
  process.platform === "linux"
    ? path.join(os.homedir(), ".config", "Zani Harness")
    : path.join(app.getPath("appData"), "Zani Harness");

function migrateLegacyUserData() {
  if (LEGACY_USER_DATA === USER_DATA) return;
  try {
    fs.mkdirSync(USER_DATA, { recursive: true });
    for (const name of ["app-state.json", "backend.log"]) {
      const source = path.join(LEGACY_USER_DATA, name);
      const target = path.join(USER_DATA, name);
      if (fs.existsSync(source) && !fs.existsSync(target)) {
        fs.copyFileSync(source, target);
      }
    }
  } catch {
    /* best-effort; never block startup */
  }
}

app.setPath("userData", USER_DATA);
migrateLegacyUserData();

let mainWindow = null;
let backend = null;
let backendPort = null;
let projectPath = null;
let quitting = false;
let backendLog = "";

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.whenReady().then(start).catch(failStartup);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void start();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => {
    quitting = true;
    stopBackend();
  });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDirectory(value) {
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
}

function stateFile() {
  return path.join(app.getPath("userData"), "app-state.json");
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), "utf8")) || {};
  } catch {
    return {};
  }
}

function writeState(patch) {
  try {
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify({ ...readState(), ...patch }, null, 2));
  } catch {
    /* state is best-effort */
  }
}

function defaultProject() {
  const saved = readState().project;
  if (typeof saved === "string" && isDirectory(saved)) return saved;
  if (process.env.ZANI_PROJECT && isDirectory(process.env.ZANI_PROJECT)) {
    return path.resolve(process.env.ZANI_PROJECT);
  }
  if (!app.isPackaged) return path.resolve(__dirname, "..", "..");
  return app.getPath("home");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function backendInvocation(port) {
  const env = {
    ...process.env,
    ZANI_PROJECT: projectPath,
    ZANI_APP: "1",
    PYTHONUNBUFFERED: "1",
  };
  // Never inherit a stale UI path from a previous version; each build serves
  // its own bundled (or source) web/dist.
  delete env.ZANI_WEB_DIST;

  if (app.isPackaged) {
    const name = process.platform === "win32" ? "zani-backend.exe" : "zani-backend";
    const binary = path.join(process.resourcesPath, "backend", name);
    if (!fs.existsSync(binary)) {
      throw new Error(`Bundled backend not found at ${binary}`);
    }
    const distCandidates = [
      path.join(process.resourcesPath, "backend", "_internal", "web", "dist"),
      path.join(process.resourcesPath, "backend", "web", "dist"),
    ];
    const dist = distCandidates.find((dir) => fs.existsSync(path.join(dir, "index.html")));
    if (dist) env.ZANI_WEB_DIST = dist;
    return {
      command: binary,
      args: [
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "--project",
        projectPath,
      ],
      cwd: projectPath,
      env,
    };
  }

  const repo = path.resolve(__dirname, "..", "..");
  const repoDist = path.join(repo, "web", "dist");
  if (fs.existsSync(path.join(repoDist, "index.html"))) env.ZANI_WEB_DIST = repoDist;
  const venvPython =
    process.platform === "win32"
      ? path.join(repo, ".venv", "Scripts", "python.exe")
      : path.join(repo, ".venv", "bin", "python");
  const python = fs.existsSync(venvPython)
    ? venvPython
    : process.platform === "win32"
      ? "python"
      : "python3";
  env.PYTHONPATH = repo + (env.PYTHONPATH ? path.delimiter + env.PYTHONPATH : "");
  return {
    command: python,
    args: [
      path.join(repo, "zani.py"),
      "web",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--project",
      projectPath,
    ],
    cwd: repo,
    env,
  };
}

function recordBackend(stream, chunk) {
  const text = chunk.toString();
  backendLog = (backendLog + text).slice(-20000);
  stream.write(`[backend] ${text}`);
  try {
    fs.appendFileSync(path.join(app.getPath("userData"), "backend.log"), text);
  } catch {
    /* logging is best-effort */
  }
}

async function waitForHealth(port, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (backend && backend.exitCode !== null) {
      throw new Error(`Backend exited with code ${backend.exitCode}.\n${backendLog.slice(-3000)}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
        signal: AbortSignal.timeout(800),
      });
      if (res.ok) return;
    } catch {
      /* not ready yet */
    }
    await delay(150);
  }
  throw new Error(`Backend did not become ready.\n${backendLog.slice(-3000)}`);
}

async function launchBackend() {
  backendPort = await freePort();
  const invocation = backendInvocation(backendPort);
  backend = spawn(invocation.command, invocation.args, {
    cwd: invocation.cwd,
    env: invocation.env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  backend.stdout.on("data", (chunk) => recordBackend(process.stdout, chunk));
  backend.stderr.on("data", (chunk) => recordBackend(process.stderr, chunk));
  backend.on("exit", (code, signal) => {
    backend = null;
    if (quitting) return;
    dialog.showErrorBox(
      "Zani backend stopped",
      `The backend exited unexpectedly (code ${code}, signal ${signal || "none"}).\n\n${backendLog.slice(-3000)}`,
    );
    app.quit();
  });
  await waitForHealth(backendPort, 25000);
}

function stopBackend() {
  const child = backend;
  if (!child || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
  setTimeout(() => {
    if (child.exitCode !== null) return;
    try {
      child.kill(process.platform === "win32" ? "SIGTERM" : "SIGKILL");
    } catch {
      /* already gone */
    }
  }, 1500);
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: "#0b0d11",
    autoHideMenuBar: true,
    title: `${APP_NAME} — ${path.basename(projectPath)}`,
    icon: path.join(__dirname, "..", "resources", "icon.png"),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = `http://127.0.0.1:${backendPort}`;
    if (url.startsWith(allowed)) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) void shell.openExternal(url);
  });
  mainWindow.webContents.on("context-menu", (_event, params) => {
    const menuTemplate = [];

    if (params.linkURL) {
      menuTemplate.push({
        label: "Open Link in Browser",
        click: () => void shell.openExternal(params.linkURL),
      });
      menuTemplate.push({
        label: "Copy Link Address",
        click: () => clipboard.writeText(params.linkURL),
      });
      menuTemplate.push({ type: "separator" });
    }

    if (params.selectionText) {
      menuTemplate.push({
        label: "Copy",
        accelerator: "CmdOrCtrl+C",
        role: "copy",
      });
    }

    if (params.isEditable) {
      menuTemplate.push({
        label: "Cut",
        accelerator: "CmdOrCtrl+X",
        role: "cut",
      });
      menuTemplate.push({
        label: "Paste",
        accelerator: "CmdOrCtrl+V",
        role: "paste",
      });
    }

    if (params.isEditable || params.selectionText) {
      menuTemplate.push({ type: "separator" });
      menuTemplate.push({
        label: "Select All",
        accelerator: "CmdOrCtrl+A",
        role: "selectAll",
      });
    }

    if (menuTemplate.length > 0) {
      const menu = Menu.buildFromTemplate(menuTemplate);
      menu.popup({ window: mainWindow });
    }
  });

  await mainWindow.loadURL(`http://127.0.0.1:${backendPort}`);

  const capturePath = process.env.ZANI_APP_CAPTURE;
  if (capturePath) {
    if (process.env.ZANI_APP_CAPTURE_SETUP === "1") {
      try {
        await setupDemoWorkspace(backendPort);
        await mainWindow.webContents.executeJavaScript(
          "localStorage.removeItem('zani.workspace')",
        );
        await new Promise((resolve) => {
          mainWindow.webContents.once("did-finish-load", resolve);
          mainWindow.webContents.reload();
        });
        await mainWindow.webContents.executeJavaScript(`
          new Promise((resolve, reject) => {
            const start = Date.now();
            const check = () => {
              if (
                document.querySelector(".workspace-row") &&
                document.querySelector(".workspace-grid:not([hidden])")
              ) {
                resolve(true);
                return;
              }
              if (Date.now() - start > 8000) {
                reject(new Error("workspace UI timeout"));
                return;
              }
              setTimeout(check, 100);
            };
            check();
          });
        `);
      } catch (err) {
        console.error("[capture] setup failed", err);
      }
    }
    const newDialogOnly = process.env.ZANI_APP_CAPTURE_NEW_DIALOG === "1";
    if (process.env.ZANI_APP_CAPTURE_DIALOG === "1" || newDialogOnly) {
      try {
        await mainWindow.webContents.executeJavaScript(`
          (() => {
            document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
            document.querySelectorAll(".toast").forEach((toast) => toast.remove());
            document.querySelector("#new-workspace-top")?.click();
            const add = (name) =>
              document.querySelector('[aria-label="Add one ' + name + ' pane"]')?.click();
            add("Demo One");
            add("Demo One");
            add("Demo Two");
            add("Demo Two");
            const dialogCwd = ${JSON.stringify(process.env.ZANI_APP_CAPTURE_DIALOG_CWD || "")};
            if (dialogCwd) {
              const cwdInput = document.querySelector('.workspace-dialog input[name="cwd"]');
              if (cwdInput) cwdInput.value = dialogCwd;
            }
            ${newDialogOnly ? "" : 'document.querySelector(\'.workspace-dialog button[type="submit"]\')?.click();'}
          })();
        `);
      } catch (err) {
        console.error("[capture] dialog failed", err);
      }
    }
    if (process.env.ZANI_APP_CAPTURE_SIDEBAR_DRAG === "1") {
      try {
        const rect = JSON.parse(
          await mainWindow.webContents.executeJavaScript(`
            (() => {
              const el = document.querySelector("#sidebar-resizer");
              if (!el) return "null";
              const r = el.getBoundingClientRect();
              return JSON.stringify({ x: r.x, y: r.y, width: r.width, height: r.height });
            })()
          `),
        );
        if (rect) {
          const startX = Math.round(rect.x + rect.width / 2);
          const startY = Math.round(rect.y + rect.height / 2);
          mainWindow.webContents.sendInputEvent({
            type: "mouseDown", x: startX, y: startY, button: "left", clickCount: 1,
          });
          mainWindow.webContents.sendInputEvent({
            type: "mouseMove", x: startX + 80, y: startY, button: "left",
          });
          mainWindow.webContents.sendInputEvent({
            type: "mouseUp", x: startX + 80, y: startY, button: "left", clickCount: 1,
          });
        }
      } catch (err) {
        console.error("[capture] sidebar drag failed", err);
      }
    }
    const sidebarCapture = process.env.ZANI_APP_CAPTURE_SIDEBAR || "";
    if (sidebarCapture === "collapse" || sidebarCapture === "toggle") {
      try {
        await mainWindow.webContents.executeJavaScript(`
          (() => {
            document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
            document.querySelectorAll(".toast").forEach((toast) => toast.remove());
            document.querySelector("#sidebar-toggle")?.click();
            setTimeout(() => {
              ${sidebarCapture === "toggle"
                ? 'document.querySelector("#sidebar-toggle")?.click();'
                : 'const card = document.querySelector(".agent-card"); card?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));'}
            }, 300);
          })();
        `);
      } catch (err) {
        console.error("[capture] sidebar failed", err);
      }
    }
    const captureDelay = Number(process.env.ZANI_APP_CAPTURE_DELAY || 2500);
    setTimeout(async () => {
      try {
        const image = await mainWindow.webContents.capturePage();
        fs.writeFileSync(capturePath, image.toPNG());
        const state = await mainWindow.webContents.executeJavaScript(
          `JSON.stringify({
            title: document.title,
            agents: document.querySelectorAll(".agent-row").length,
            workspaces: document.querySelectorAll(".workspace-row").length,
            grids: document.querySelectorAll(".workspace-grid:not([hidden])").length,
            panes: document.querySelectorAll(".workspace-grid:not([hidden]) .workspace-pane").length,
            terminals: document.querySelectorAll(".workspace-grid:not([hidden]) .session-view").length,
            dialogOpen: Boolean(document.querySelector(".workspace-dialog[open]")),
            foldersOpen: Boolean(document.querySelector(".workspace-edit-dialog[open]")),
            sidebar: (() => {
              const sidebar = document.querySelector("#sidebar");
              if (!sidebar) return null;
              const rect = sidebar.getBoundingClientRect();
              const tip = document.querySelector(".rail-tip");
              return {
                width: Math.round(rect.width),
                collapsed: sidebar.classList.contains("is-collapsed"),
                cssWidth: getComputedStyle(document.documentElement).getPropertyValue("--sidebar-width").trim(),
                tip: tip?.textContent || "",
                tipVisible: Boolean(tip && !tip.hidden)
              };
            })(),
            dialogGeometry: (() => {
              const d = document.querySelector(".workspace-dialog[open], .workspace-edit-dialog[open]");
              if (!d) return null;
              const r = d.getBoundingClientRect();
              const s = getComputedStyle(d);
              return {
                className: d.className,
                x: r.x, y: r.y, width: r.width, height: r.height,
                display: s.display, visibility: s.visibility, opacity: s.opacity,
                position: s.position, zIndex: s.zIndex,
                centerText: document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.className || "",
                text: (d.textContent || "").replace(/\\s+/g, " ").slice(0, 180)
              };
            })(),
            emptyVisible: !document.querySelector("#empty-state")?.hidden,
            project: document.querySelector("#project-path")?.textContent,
            layout: (() => {
              const pane = document.querySelector(".workspace-grid:not([hidden]) .workspace-pane");
              if (!pane) return null;
              const view = pane.querySelector(".session-view");
              const body = pane.querySelector(".term-body");
              const xterm = pane.querySelector(".xterm");
              const screen = pane.querySelector(".xterm-screen");
              return {
                pane: pane.clientWidth,
                view: view?.clientWidth,
                body: body?.clientWidth,
                xterm: xterm?.clientWidth,
                screen: screen?.clientWidth,
                xtermStyle: xterm?.getAttribute("style"),
                screenStyle: screen?.getAttribute("style")
              };
            })()
          })`,
        );
        console.log(`[capture] ${state}`);
      } catch (err) {
        console.error("[capture] failed", err);
      } finally {
        app.quit();
      }
    }, captureDelay);
  }
}

async function setupDemoWorkspace(port) {
  const base = `http://127.0.0.1:${port}`;
  const post = async (path, body) => {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: ${await res.text()}`);
    return res.json();
  };
  const requested = Number(process.env.ZANI_APP_CAPTURE_SLOTS || 4);
  const slots = [1, 2, 4, 6, 8].includes(requested) ? requested : 4;
  const first = await post("/api/agents", { name: "Demo One", command: "cat" });
  const second = await post("/api/agents", { name: "Demo Two", command: "cat" });
  const panes = Array.from({ length: slots }, (_unused, index) =>
    index % 2 === 0 ? first.id : second.id,
  );
  const workspace = await post("/api/workspaces", {
    name: `Demo ${slots}`,
    slots,
    panes,
  });
  for (let index = 0; index < slots; index += 1) {
    await post("/api/sessions", {
      agent_id: workspace.panes[index],
      workspace_id: workspace.id,
      pane_index: index,
    });
  }
  console.log(`[capture] demo workspace ${workspace.id} (${slots} panes)`);
}

async function chooseProject() {
  const options = {
    title: "Open project",
    defaultPath: projectPath,
    properties: ["openDirectory", "createDirectory"],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  if (result.canceled || !result.filePaths.length) return;
  await switchProject(result.filePaths[0]);
}

async function switchProject(folder) {
  if (!isDirectory(folder)) {
    dialog.showErrorBox("Could not open project", `Not a directory:\n${folder}`);
    return;
  }
  try {
    const res = await fetch(`http://127.0.0.1:${backendPort}/api/project`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: folder }),
    });
    if (!res.ok) throw new Error(await res.text());
    const data = await res.json();
    projectPath = data.path;
    writeState({ project: projectPath });
    if (mainWindow) {
      mainWindow.setTitle(`${APP_NAME} — ${path.basename(projectPath)}`);
      mainWindow.webContents.reload();
    }
  } catch (err) {
    dialog.showErrorBox("Could not open project", String(err && err.message ? err.message : err));
  }
}

function showAbout() {
  void dialog.showMessageBox(mainWindow || undefined, {
    type: "info",
    title: `About ${APP_NAME}`,
    message: `${APP_NAME} ${app.getVersion()}`,
    detail:
      `Project: ${projectPath}\n` +
      `Platform: ${process.platform}\n` +
      `Backend: ${app.isPackaged ? "bundled" : "source"}\n` +
      `Data: ${app.getPath("userData")}\n\n` +
      "Run CLI agents in a local terminal harness.",
    buttons: ["Close"],
  });
}

function buildMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac ? [{ role: "appMenu" }] : []),
    {
      label: "File",
      submenu: [
        {
          label: "Open Project…",
          accelerator: "CmdOrCtrl+O",
          click: () => void chooseProject(),
        },
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [{ label: `About ${APP_NAME}`, click: showAbout }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.handle("zani:pick-folder", async (_event, current) => {
  const options = {
    title: "Choose a working directory",
    defaultPath: typeof current === "string" && isDirectory(current) ? current : projectPath,
    properties: ["openDirectory", "createDirectory"],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : result.filePaths[0] || null;
});

ipcMain.handle("zani:pick-file", async (_event, options = {}) => {
  const dialogOptions = {
    title: options.title || "Choose a file",
    defaultPath: projectPath,
    properties: ["openFile"],
    filters: options.filters || [
      { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "svg", "gif"] },
      { name: "All Files", extensions: ["*"] },
    ],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);
  return result.canceled ? null : result.filePaths[0] || null;
});

ipcMain.handle("zani:open-project", async () => {
  await chooseProject();
  return projectPath;
});

ipcMain.handle("zani:info", () => ({
  version: app.getVersion(),
  platform: process.platform,
  packaged: app.isPackaged,
  project: projectPath,
  channel: process.env.ZANI_APP_CHANNEL || "production",
}));

ipcMain.handle("zani:open-external", async (_event, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    try {
      await shell.openExternal(url);
      return true;
    } catch (err) {
      console.error("[open-external] failed", err);
      return false;
    }
  }
  return false;
});

ipcMain.handle("zani:write-clipboard", (_event, text) => {
  if (typeof text === "string") {
    clipboard.writeText(text);
    return true;
  }
  return false;
});

ipcMain.handle("zani:read-clipboard", () => {
  return clipboard.readText();
});

// Clipboard content that is not text, as file paths an agent CLI can attach.
// Copied files (file manager) give their own paths; a copied image (screenshot,
// browser "Copy image") is written to a private temp PNG. Pasting the path is
// what lets Claude Code, Codex and friends attach the image.
const PASTE_DIR = path.join(os.tmpdir(), `zani-paste-${process.getuid ? process.getuid() : "user"}`);
const PASTE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function clipboardFilePaths() {
  const formats = clipboard.availableFormats();
  let list = "";
  if (formats.includes("text/uri-list")) {
    list = clipboard.read("text/uri-list");
  } else if (formats.includes("x-special/gnome-copied-files")) {
    list = clipboard.readBuffer("x-special/gnome-copied-files").toString("utf8");
  }
  const paths = [];
  for (const line of list.split(/\r?\n/)) {
    const uri = line.trim();
    if (!uri.startsWith("file://")) continue;
    try {
      paths.push(fileURLToPath(uri));
    } catch {
      /* skip malformed entries */
    }
  }
  return paths;
}

async function prunePasteDir() {
  let names = [];
  try {
    names = await fs.promises.readdir(PASTE_DIR);
  } catch {
    return;
  }
  const cutoff = Date.now() - PASTE_MAX_AGE_MS;
  for (const name of names) {
    const file = path.join(PASTE_DIR, name);
    try {
      const stat = await fs.promises.stat(file);
      if (stat.isFile() && stat.mtimeMs < cutoff) await fs.promises.unlink(file);
    } catch {
      /* ignore */
    }
  }
}

ipcMain.handle("zani:read-clipboard-files", async () => {
  const files = clipboardFilePaths();
  if (files.length) return files;
  const image = clipboard.readImage();
  if (image.isEmpty()) return [];
  await fs.promises.mkdir(PASTE_DIR, { recursive: true, mode: 0o700 });
  void prunePasteDir();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
  const file = path.join(PASTE_DIR, `paste-${stamp}-${process.hrtime.bigint() % 100000n}.png`);
  await fs.promises.writeFile(file, image.toPNG(), { mode: 0o600 });
  return [file];
});

ipcMain.handle("zani:get-prefs", () => {
  return readState().prefs || null;
});

ipcMain.handle("zani:save-prefs", (_event, prefs) => {
  if (prefs && typeof prefs === "object") {
    writeState({ prefs });
    return true;
  }
  return false;
});

async function start() {
  projectPath = defaultProject();
  buildMenu();
  await launchBackend();
  await createWindow();
}

function failStartup(err) {
  const detail = err && err.stack ? err.stack : String(err);
  try {
    dialog.showErrorBox(`${APP_NAME} could not start`, detail);
  } catch {
    console.error(detail);
  }
  quitting = true;
  stopBackend();
  app.quit();
}
