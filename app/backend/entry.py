"""Standalone FastAPI backend entry for the Zani Harness desktop app."""

from __future__ import annotations

import argparse
import os
import sys


def main() -> None:
    if "--swarm-bridge" in sys.argv[1:]:
        # Started by an agent CLI (Antigravity) as its Zani Swarm MCP server.
        from core.swarm.bridge import main as bridge_main

        bridge_main()
        return

    parser = argparse.ArgumentParser(prog="zani-backend")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--project", default=os.getcwd())
    args = parser.parse_args()

    if getattr(sys, "frozen", False):
        base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(sys.executable)))
        bundle_dist = os.path.join(base, "web", "dist")
        if os.path.isdir(bundle_dist):
            os.environ.setdefault("ZANI_WEB_DIST", bundle_dist)

    import uvicorn

    from core.web.app import create_app

    project = os.path.abspath(os.path.expanduser(args.project))
    application = create_app(project)
    uvicorn.run(
        application,
        host=args.host,
        port=args.port,
        loop="asyncio",
        http="h11",
        ws="websockets",
    )


if __name__ == "__main__":
    main()
