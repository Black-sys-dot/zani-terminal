#!/usr/bin/env python3
"""Build the standalone Python sidecar used by the Electron app."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
ROOT = APP.parent
OUT = APP / "backend" / "bin"
WORK = APP / "backend" / ".pyinstaller"
ENTRY = APP / "backend" / "entry.py"
SEP = ";" if os.name == "nt" else ":"


def main() -> None:
    for folder in (OUT, WORK):
        if folder.exists():
            shutil.rmtree(folder)

    args = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onedir",
        "--name",
        "zani-backend",
        "--distpath",
        str(OUT),
        "--workpath",
        str(WORK),
        "--specpath",
        str(WORK),
        "--paths",
        str(ROOT),
        "--add-data",
        f"{ROOT / 'web' / 'dist'}{SEP}web/dist",
        "--add-data",
        f"{ROOT / 'config'}{SEP}config",
        "--collect-all",
        "pydantic",
        "--collect-all",
        "pydantic_core",
        "--collect-all",
        "websockets",
        "--collect-all",
        "h11",
        "--collect-submodules",
        "core.web",
        "--hidden-import",
        "uvicorn.loops.asyncio",
        "--hidden-import",
        "uvicorn.protocols.http.h11_impl",
        "--hidden-import",
        "uvicorn.protocols.websockets.websockets_impl",
        "--hidden-import",
        "uvicorn.lifespan.on",
        "--exclude-module",
        "uvloop",
        "--exclude-module",
        "httptools",
        "--exclude-module",
        "watchfiles",
        "--exclude-module",
        "PIL",
        "--exclude-module",
        "rich",
        "--exclude-module",
        "textual",
        "--exclude-module",
        "textual_image",
        "--exclude-module",
        "google",
        "--exclude-module",
        "mcp",
        "--exclude-module",
        "pytest",
        str(ENTRY),
    ]
    print(" ".join(args))
    subprocess.run(args, check=True, cwd=ROOT)

    exe = OUT / "zani-backend" / ("zani-backend.exe" if os.name == "nt" else "zani-backend")
    if not exe.exists():
        raise SystemExit(f"missing built backend: {exe}")
    print(f"backend built: {exe}")


if __name__ == "__main__":
    main()
