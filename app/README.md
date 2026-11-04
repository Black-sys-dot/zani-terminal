# Zani Harness desktop app

Electron shell around the existing FastAPI harness. The app starts the Python
backend on a free loopback port, waits for `/api/health`, and loads the same
`web/dist` UI in a native window.

## Development

The tooling environment sets `NODE_ENV=production`, which makes npm skip
devDependencies. Install explicitly:

```bash
cd app
NODE_ENV=development npm install --include=dev
npm start
```

In dev the app runs the backend from the repo's `.venv` and `zani.py`, and
defaults to the repo as the project. Use **File → Open Project…** or the folder
button next to the project path to switch projects.

## Build order (important)

Build the web UI first, then the sidecar, then the Electron package. Building the
sidecar in parallel with Vite can capture a mismatched `index.html`/asset pair.

```bash
cd web && npm run build
cd ../app && ../.venv/bin/python scripts/build_backend.py
cd ../app && NODE_ENV=development npm run dist:linux
```

- `web/dist` is the UI bundle.
- `app/backend/bin/zani-backend` is the standalone Python sidecar.
- `app/release/linux-unpacked` and `app/release/zani-harness-*.AppImage` are the
  desktop artifacts.

`npm run dist:linux` builds the AppImage. `--deb` needs electron-builder's Ruby
toolchain and `libcrypt.so.1` on the build host. The AppImage needs FUSE2, or run
it with `APPIMAGE_EXTRACT_AND_RUN=1`; the installed desktop entry uses the
unpacked build, so it does not need FUSE.

## Versioning and user data

Application code is versioned. User data is not.

```
~/.local/share/zani-harness/
  versions/
    v1/                 # production app code
    v2/                 # development or promoted app code
  current -> versions/v1
  user-data/            # stable Electron data: app-state.json, backend.log, caches
  dev-data/
    v2/                 # isolated data for the v2 dev entry
~/.local/bin/
  zani-harness -> .../current/zani-harness-app
  zani-harness-v2       # dev wrapper (sets ZANI_USER_DATA/ZANI_APP_CHANNEL)
~/.local/share/applications/
  zani-harness.desktop
  zani-harness-v2.desktop
```

Project data lives in each project's `.zani/`:

```
<project>/.zani/
  agents.json           # agents, schema_version
  platform.json         # global_cwd, schema_version
  logos/<agent-id>.*    # imported agent images
  backups/              # automatic pre-migration backups (last 10)
```

The install and promote scripts **never** delete or overwrite `user-data/`,
`dev-data/`, or any project's `.zani/`. Only `versions/<version>` (app code)
and the `current` pointer change.

### Commands

```bash
cd app

# Production install/update (current build -> versions/v1, switches current)
./scripts/install-desktop.sh

# Install the current build as a v2 dev entry; v1/current/user-data untouched
./scripts/install-desktop.sh --dev

# Install a specific version directory
./scripts/install-desktop.sh --dev --version v3
./scripts/install-desktop.sh --version v2

# Make v2 production, or roll back to v1
./scripts/promote.sh v2
./scripts/promote.sh v1
```

### Workflow for v2

1. Work on the v2 code.
2. Build in order: `web` → `build_backend.py` → `dist:linux`.
3. `./scripts/install-desktop.sh --dev` installs v2 under `versions/v2` and adds
   **Zani Harness (v2)** to the app menu. It uses `dev-data/v2`, so it can run
   alongside v1.
4. Test. Both versions read the same project `.zani/` data by design; use a copy
   of a project for destructive schema tests.
5. When ready: `./scripts/promote.sh v2`. This switches `current` and the
   production icon/entry to v2. User data and project data are untouched.
6. If needed: `./scripts/promote.sh v1` switches production back to v1.

### Data migrations

`agents.json` and `platform.json` carry a `schema_version`. Writes preserve
unknown top-level keys so newer versions do not lose future fields. Automatic
migrations copy `agents.json` into `.zani/backups/` before writing (last 10 kept).
A v2 migration that changes user data should call `backup_agents(project_path,
reason)` first and then write only additive/backward-compatible changes.

Existing external agent logos are imported once into `.zani/logos/` when the
backend starts; the original files are left in place.

## Agent logos

The agent logo field accepts a local image path or an `http(s)` URL. On add or
edit the image is copied into the project at `.zani/logos/<agent-id>.<ext>`, and
that project-relative path is what gets stored. The original file can be
deleted afterward.

- Changing an agent's logo replaces its managed file; a different extension
  removes the old managed file.
- Clearing the field removes the managed file.
- Removing the agent removes its managed file.
- Legacy external logo paths are imported once into `.zani/logos/` when the
  backend starts.

## Workspaces

A workspace is a named grid of 1, 2, 4, 6, or 8 agent panes.

- **New workspace** in the sidebar opens the wizard: pick the pane count, give
  each agent a quantity (total must equal the pane count), then create.
- All panes start together. Layouts are 1×1, 2×1, 2×2, 3×2, and 4×2.
- Multiple workspaces can coexist. Switching workspaces keeps their sessions
  running; the sidebar shows how many panes are running.
- **Start all** relaunches missing/ended panes, **Stop all** stops the workspace's
  sessions, and deleting a workspace stops its panes but keeps agents and logos.
- Workspace definitions live in `<project>/.zani/workspaces.json`. Terminal
  output is never persisted.
- The workspace directory follows the **This project** / **Choose…** setting.
  A custom directory is stored on the workspace.

The app pins each build to its own `web/dist`, and `index.html` is served with
`no-store`, so updating v1 to v2 never loads a stale UI from cache.

## Notes

- The packaged app hides the built-in Zani TUI agent; it is a source-install
  feature. External CLI agents (`claude`, `cursor-agent`, `codex`, …) work.
- The backend binds to `127.0.0.1` on a random port and validates WebSocket
  origins. It is not exposed to the network.
- The pre-versioned flat install and the old `~/.config/Zani Harness` user data
  are migrated automatically on first launch; the old files are left in place.
