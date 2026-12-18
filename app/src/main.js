"use strict";

const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell, clipboard } = require("electron");
const { spawn, execFile } = require("child_process");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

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

function allowSpeakerCapture(permission) {
  // Frequency listens to a playback monitor, never a camera or a screen share.
  return permission === "media" || permission === "audioCapture";
}

async function createWindow() {
  // Electron denies getUserMedia unless a request handler allows it.
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowSpeakerCapture(permission));
  });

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

// Pasted images that have no file on disk (a screenshot copied straight to the
// clipboard) are written to a private temp PNG so the agent CLI can attach
// them by path. The bytes come from the renderer's paste event: Electron's
// main-process clipboard API hangs or returns nothing under Wayland.
const PASTE_DIR = path.join(os.tmpdir(), `zani-paste-${process.getuid ? process.getuid() : "user"}`);
const PASTE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PASTE_MAX_BYTES = 50 * 1024 * 1024;
const PASTE_EXT = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/bmp": ".bmp",
};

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

ipcMain.handle("zani:save-paste-image", async (_event, data, type) => {
  if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return null;
  const bytes = Buffer.from(ArrayBuffer.isView(data) ? data.buffer : data);
  if (!bytes.length || bytes.length > PASTE_MAX_BYTES) return null;
  await fs.promises.mkdir(PASTE_DIR, { recursive: true, mode: 0o700 });
  void prunePasteDir();
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
  const ext = PASTE_EXT[type] || ".png";
  const file = path.join(PASTE_DIR, `paste-${stamp}-${process.hrtime.bigint() % 100000n}${ext}`);
  await fs.promises.writeFile(file, bytes, { mode: 0o600 });
  return file;
});

// Context-menu and middle-click paste: run the same native paste as Ctrl+V so
// text, files and images all take one route through the renderer.
ipcMain.handle("zani:paste", (event) => {
  event.sender.paste();
  return true;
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

// What the laptop is playing, taken from the default speaker's monitor.
// The microphone is never opened. Silence stays a flat line; music drives
// the Frequency carriers.
const PLAYBACK_RATE = 22050;
const PLAYBACK_BANDS = [70, 160, 400, 1000, 2500, 6000, 12000];
const playbackWanted = new Set();
let playbackChild = null;
let playbackBuf = Buffer.alloc(0);
let playbackSilent = 0;
let playbackDevice = "";
let playbackRestart = null;
let playbackStarting = false;
let playbackWatch = null;

function goertzel(samples, freq) {
  const n = samples.length;
  const k = Math.round((n * freq) / PLAYBACK_RATE);
  const coeff = 2 * Math.cos((2 * Math.PI * k) / n);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i += 1) {
    const s0 = samples[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2)) / n;
}

function playbackAmpLevel(rms) {
  if (rms < 0.005) return 0;
  const x = (rms - 0.005) / 0.035;
  return Math.min(1, Math.log1p(x * 2.8) / Math.log1p(14));
}

function playbackPeakLevel(peak) {
  if (peak < 0.012) return 0;
  const x = (peak - 0.012) / 0.1;
  return Math.min(1, Math.log1p(x * 2.2) / Math.log1p(12));
}

// A log-spaced spectrum for the Frequency visualiser. Hann-windowed Goertzel
// at fractional bins, with a tilt so treble is not drowned by bass.
const SPECTRUM_BINS = 40;
const SPECTRUM_LO = 55;
const SPECTRUM_HI = 10000;
const SPECTRUM_FREQS = Array.from(
  { length: SPECTRUM_BINS },
  (_, i) => SPECTRUM_LO * (SPECTRUM_HI / SPECTRUM_LO) ** (i / (SPECTRUM_BINS - 1)),
);
const HANN = new Float32Array(1024).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 1023));

function goertzelAt(samples, freq) {
  const n = samples.length;
  const coeff = 2 * Math.cos((2 * Math.PI * freq) / PLAYBACK_RATE);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i += 1) {
    const s0 = samples[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - coeff * s1 * s2)) / n;
}

function playbackSpectrum(samples, punch) {
  if (!punch) return new Array(SPECTRUM_BINS).fill(0);
  const windowed = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) windowed[i] = samples[i] * (HANN[i] ?? 1);
  return SPECTRUM_FREQS.map((freq) => {
    const tilt = 1 + 1.7 * Math.log10(freq / 100);
    const v = goertzelAt(windowed, freq) * 16 * Math.max(0.6, tilt);
    return Math.max(0, Math.min(1, v ** 0.62));
  });
}

function playbackFrame(samples) {
  let sum = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    sum += s * s;
    const a = s < 0 ? -s : s;
    if (a > peak) peak = a;
  }
  const rms = Math.sqrt(sum / samples.length);
  // Log-shaped headroom so loud tracks still move instead of pinning at 1.
  const level = playbackAmpLevel(rms);
  const punch = Math.max(level, playbackPeakLevel(peak));
  const bands = PLAYBACK_BANDS.map((freq) => {
    if (!punch) return 0;
    return Math.max(0, Math.min(1, goertzel(samples, freq) * (10 + punch * 8)));
  });
  // Average each slice instead of picking one sample: decimating raw audio
  // aliases into a jagged line, a boxcar low-pass keeps the contour.
  const wave = new Array(160);
  const step = samples.length / wave.length;
  const gain = punch ? 1.4 + punch * 2.4 : 0;
  for (let i = 0; i < wave.length; i += 1) {
    const from = Math.floor(i * step);
    const to = Math.min(samples.length, Math.max(from + 1, Math.floor((i + 1) * step)));
    let acc = 0;
    for (let j = from; j < to; j += 1) acc += samples[j];
    const y = (acc / (to - from)) * gain * 1.6;
    wave[i] = y < -1 ? -1 : y > 1 ? 1 : y;
  }
  // `rms` is the raw, unsaturated loudness; `level` squashes everything loud to ~1.
  return { level: punch, rms, bands, wave, spectrum: playbackSpectrum(samples, punch) };
}

/** True if some window that asked for playback frames can actually be seen. */
function playbackVisible() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!playbackWanted.has(win.webContents.id) || win.webContents.isDestroyed()) continue;
    if (win.isVisible() && !win.isMinimized()) return true;
  }
  return false;
}

function sendPlayback(frame) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!playbackWanted.has(win.webContents.id) || win.webContents.isDestroyed()) continue;
    win.webContents.send("zani:playback", frame);
  }
}

function stopPlayback() {
  playbackStarting = false;
  if (playbackRestart) {
    clearTimeout(playbackRestart);
    playbackRestart = null;
  }
  if (playbackWatch) {
    clearInterval(playbackWatch);
    playbackWatch = null;
  }
  const child = playbackChild;
  playbackChild = null;
  playbackBuf = Buffer.alloc(0);
  playbackSilent = 0;
  playbackDevice = "";
  if (!child) return;
  child.stdout.removeAllListeners();
  child.removeAllListeners();
  try {
    child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
}

function ensurePlayback() {
  if (playbackChild || playbackStarting || !playbackWanted.size) return;
  playbackStarting = true;
  execFile("pactl", ["get-default-sink"], { timeout: 2000 }, (err, stdout) => {
    playbackStarting = false;
    if (!playbackWanted.size || playbackChild) return;
    const sink = err ? "" : String(stdout || "").trim();
    if (!sink) {
      playbackRestart = setTimeout(ensurePlayback, 1500);
      return;
    }
    const device = `${sink}.monitor`;
    playbackDevice = device;
    const child = spawn(
      "parec",
      ["-d", device, "--format=s16le", "--rate=22050", "--channels=1", "--latency-msec=30"],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    playbackChild = child;
    child.stdout.on("data", (chunk) => {
      if (playbackChild !== child) return;
      playbackBuf = playbackBuf.length ? Buffer.concat([playbackBuf, chunk]) : chunk;
      const need = 1024 * 2;
      if (playbackBuf.length < need) return;
      if (playbackBuf.length > need * 6) playbackBuf = playbackBuf.subarray(playbackBuf.length - need * 2);
      // Nobody can see the waves (minimized or hidden): drain the pipe, skip the maths.
      if (!playbackVisible()) {
        playbackBuf = playbackBuf.subarray(need);
        return;
      }
      const samples = new Float32Array(1024);
      let power = 0;
      for (let i = 0; i < 1024; i += 1) {
        const v = playbackBuf.readInt16LE(i * 2) / 32768;
        samples[i] = v;
        power += v * v;
      }
      playbackBuf = playbackBuf.subarray(need);
      // Silence: after about 1.5 s of it send one frame in eight (enough for the
      // waves to settle) instead of analysing and posting 21 empty frames a second.
      if (Math.sqrt(power / 1024) < 0.0006) {
        playbackSilent += 1;
        if (playbackSilent > 32 && playbackSilent % 8 !== 0) return;
      } else {
        playbackSilent = 0;
      }
      sendPlayback(playbackFrame(samples));
    });
    child.on("exit", () => {
      if (playbackChild !== child) return;
      playbackChild = null;
      playbackBuf = Buffer.alloc(0);
      if (playbackWanted.size) playbackRestart = setTimeout(ensurePlayback, 800);
    });
    if (!playbackWatch) {
      playbackWatch = setInterval(() => {
        if (!playbackChild) return;
        execFile("pactl", ["get-default-sink"], { timeout: 2000 }, (error, out) => {
          const sink = error ? "" : String(out || "").trim();
          const next = sink ? `${sink}.monitor` : "";
          if (!next || next === playbackDevice || !playbackWanted.size) return;
          stopPlayback();
          ensurePlayback();
        });
      }, 4000);
    }
  });
}

ipcMain.handle("zani:watch-playback", (event, on) => {
  const id = event.sender.id;
  if (on) {
    if (!playbackWanted.has(id)) {
      playbackWanted.add(id);
      event.sender.once("destroyed", () => {
        playbackWanted.delete(id);
        if (!playbackWanted.size) stopPlayback();
      });
    }
    ensurePlayback();
  } else {
    playbackWanted.delete(id);
    if (!playbackWanted.size) stopPlayback();
  }
  return true;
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
