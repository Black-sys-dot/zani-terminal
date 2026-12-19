"""FastAPI app factory: agents API + xterm.js WebSocket terminals."""

from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager, suppress
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from core.platform.agents_store import migrate_external_logos
from core.web.pty_pool import PtyPool
from core.swarm.delivery import delivery_loop
from core.swarm.hub import get_hub
from core.swarm.mcp_server import SwarmMcpDispatcher, build_server
from core.swarm.watcher import SwarmWatchers
from core.web.routers import (
    agents,
    project as project_router,
    sessions,
    settings,
    swarm as swarm_router,
    terminal,
    workspaces,
)
from core.web.security import install_cors

_REAP_INTERVAL = 15.0


def _web_dist() -> Path:
    override = os.getenv("ZANI_WEB_DIST")
    if override:
        return Path(override).expanduser().resolve()
    return Path(__file__).resolve().parents[2] / "web" / "dist"


def _session_ttl() -> float:
    try:
        return max(30.0, float(os.getenv("ZANI_SESSION_TTL", "600")))
    except ValueError:
        return 600.0


async def _reap_loop(pool: PtyPool, ttl: float) -> None:
    while True:
        await asyncio.sleep(_REAP_INTERVAL)
        await asyncio.to_thread(pool.reap, ttl)


def create_app(project_path: str | None = None) -> FastAPI:
    project = os.path.abspath(project_path or os.getcwd())
    try:
        migrate_external_logos(project)
    except Exception:
        # A broken legacy logo must not prevent the harness from starting.
        logging.getLogger("zani.web").exception("Could not migrate agent logos")
    pool = PtyPool()
    hub = get_hub()
    swarm_mcp = build_server()
    swarm_mcp.streamable_http_app()  # creates the session manager the dispatcher uses
    watchers = SwarmWatchers(hub)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        reaper = asyncio.create_task(_reap_loop(pool, _session_ttl()))
        background = [
            asyncio.create_task(delivery_loop(hub, pool)),
            asyncio.create_task(watchers.supervise()),
        ]
        try:
            async with swarm_mcp.session_manager.run():
                yield
        finally:
            for task in [reaper, *background, *(entry[1] for entry in watchers.tasks.values())]:
                task.cancel()
            for task in [reaper, *background]:
                with suppress(asyncio.CancelledError, Exception):
                    await task
            pool.close_all()

    app = FastAPI(title="Zani Harness", version="0.1.0", lifespan=lifespan)
    app.state.project_path = project
    app.state.pty_pool = pool

    install_cors(app)
    app.add_middleware(SwarmMcpDispatcher, mcp=swarm_mcp)

    @app.get("/api/health")
    def health(request: Request):
        return {"ok": True, "project": request.app.state.project_path}

    app.include_router(agents.router)
    app.include_router(settings.router)
    app.include_router(sessions.router)
    app.include_router(workspaces.router)
    app.include_router(project_router.router)
    app.include_router(terminal.router)
    app.include_router(swarm_router.router)

    web_dist = _web_dist()
    if web_dist.is_dir():
        web_root = web_dist.resolve()
        assets_dir = web_dist / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/")
        def spa_index():
            index_file = web_root / "index.html"
            if not index_file.is_file():
                raise HTTPException(404, "index.html not found")
            # The UI shell must never be cached across an app update.
            return FileResponse(
                index_file,
                headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
            )

        @app.get("/{path:path}")
        def static_file(path: str):
            candidate = (web_root / path).resolve()
            try:
                candidate.relative_to(web_root)
            except ValueError:
                raise HTTPException(404) from None
            if not candidate.is_file():
                raise HTTPException(404)
            # Root assets such as logo.png are not content-hashed.
            return FileResponse(candidate, headers={"Cache-Control": "no-cache"})
    else:

        @app.get("/")
        def missing_ui():
            return JSONResponse(
                {
                    "message": (
                        "Zani Harness API is running. Build the UI: "
                        "cd web && npm install && npm run build"
                    ),
                    "docs": "/docs",
                }
            )

    return app
