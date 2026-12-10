#!/usr/bin/env python3
"""
Zani Platform entrypoint.

`zani` / `zani web`       — Harness web app (agents + in-browser terminals)
`zani tui`                — built-in Zani MCP agent TUI harness
`zani harness …`          — list / run / doctor third-party harnesses
"""
import argparse
import asyncio
import os
import shutil
import sys

import yaml
from rich.console import Console

console = Console()


def repo_root() -> str:
    return os.path.dirname(os.path.abspath(__file__))


def load_config():
    base = repo_root()
    path = os.path.join(base, "config", "settings.yaml")
    if not os.path.exists(path):
        return {}
    return yaml.safe_load(open(path, "r"))


def _apply_env_file(path):
    if not os.path.exists(path):
        return
    try:
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, val = line.split("=", 1)
                    key = key.strip()
                    val = val.strip().strip('"').strip("'")
                    # A blank placeholder must not erase a key already loaded
                    # from the install `.env`. A real value still overrides.
                    if val == "" and os.environ.get(key):
                        continue
                    os.environ[key] = val
    except OSError:
        pass


def _install_env_paths():
    """Repo `.env` beside this file, plus the Docker mount at `/app/.env`."""
    beside = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    paths = [beside]
    app_env = "/app/.env"
    if app_env != beside:
        paths.append(app_env)
    return paths


def load_env_file(project_dir=None):
    """Install `.env` then project `.zani.env` (later entries override)."""
    if project_dir is None:
        project_dir = os.getcwd()
    project_env = os.path.join(project_dir, ".zani.env")

    for path in (*_install_env_paths(), project_env):
        _apply_env_file(path)


def ensure_project_zani_env(project_dir, api_key_env):
    """Create `.zani.env` with an empty key line when the project has none yet."""
    path = os.path.join(project_dir, ".zani.env")
    if os.path.exists(path):
        return
    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(f"{api_key_env}=\n")
        console.print(f"[dim]Created {path} — add your API key there if needed.[/dim]")
    except OSError as exc:
        console.print(f"[yellow]Could not create {path}: {exc}[/yellow]")


def resolve_model_settings(cfg):
    provider = cfg.get("model", {}).get("provider", "google").lower()
    if provider == "openrouter":
        api_key_env = cfg.get("model", {}).get("openrouter_key_env", "OPENROUTER_KEY")
        model_name = cfg.get("model", {}).get("openrouter_model", "google/gemma-4-31b-it")
    else:
        api_key_env = cfg.get("model", {}).get("api_key_env", "GOOGLE_API_KEY")
        model_name = cfg.get("model", {}).get("google_model", "gemini-3-flash-preview")
    return provider, api_key_env, model_name


def require_api_key(provider: str, api_key_env: str, project_dir: str) -> str:
    api_key = os.getenv(api_key_env)
    if api_key:
        return api_key
    project_env = os.path.join(project_dir, ".zani.env")
    looked = ", ".join(_install_env_paths())
    sys.exit(
        f"Missing API key for provider '{provider}'. "
        f"Set {api_key_env} in {project_env}, {looked}, or your shell environment."
    )


def detect_lsp_command(target_project):
    """
    Pick an LSP server for the target project, degrading gracefully.
    """
    base_dir = os.path.dirname(os.path.abspath(__file__))
    pylsp_path = os.path.join(base_dir, ".venv", "bin", "pylsp")

    command = pylsp_path if os.path.exists(pylsp_path) else "pylsp"

    try:
        files_in_root = set(os.listdir(target_project))
    except OSError:
        files_in_root = set()

    if any(f.endswith(".go") for f in files_in_root) or "go.mod" in files_in_root:
        command = "gopls"
    elif any(f.endswith(".rs") for f in files_in_root) or "Cargo.toml" in files_in_root:
        command = "rust-analyzer"
    elif any(f.endswith((".js", ".ts")) for f in files_in_root) or "package.json" in files_in_root:
        command = "typescript-language-server"
    elif any(f.endswith((".c", ".cpp")) for f in files_in_root) or "CMakeLists.txt" in files_in_root:
        command = "clangd"

    if os.path.isabs(command) and os.path.exists(command):
        return command
    if shutil.which(command):
        return command

    console.print(
        f"[yellow]LSP server '{command}' not found — continuing without LSP code "
        "intelligence (global search still works).[/yellow]"
    )
    return None


async def run_tui(brain, args):
    from core.mcp_orchestrator import ZaniMCPOrchestrator
    from core.tui import launch_tui

    target_project = os.getcwd()
    lsp_command = detect_lsp_command(target_project)
    harness_mode = bool(args.zani)

    orchestrator = ZaniMCPOrchestrator(
        target_project, lsp_command, harness_mode=harness_mode
    )
    try:
        console.print("[cyan]Initializing MCP Servers for TUI...[/cyan]")
        await orchestrator.initialize_servers()
        profile = "zani" if args.zani else "base"
        await launch_tui(brain, orchestrator, target_project, profile=profile)
    finally:
        await orchestrator.shutdown()


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="zani",
        description="Zani Platform — orchestrate BYO agent CLIs or run the built-in TUI harness.",
    )
    sub = parser.add_subparsers(dest="cmd")

    platform_p = sub.add_parser(
        "platform",
        help="Alias for `zani web`",
    )
    platform_p.add_argument("--host", default="127.0.0.1")
    platform_p.add_argument("--port", type=int, default=8787)
    platform_p.add_argument("--project", default=None, help="Project directory to serve")
    platform_p.add_argument("--open", action="store_true", help="Open browser")
    web_p = sub.add_parser(
        "web",
        help="Harness web UI — manage agents, run CLIs in the browser",
    )
    web_p.add_argument("--host", default="127.0.0.1")
    web_p.add_argument("--port", type=int, default=8787)
    web_p.add_argument("--project", default=None, help="Project directory to serve")
    web_p.add_argument("--open", action="store_true", help="Open browser")

    tui_parser = sub.add_parser("tui", help="Built-in Zani agent TUI harness")
    tui_parser.add_argument(
        "--zani",
        action="store_true",
        help="Full Zani visual profile (default: base TUI)",
    )

    harness = sub.add_parser("harness", help="Third-party CLI harnesses")
    hsub = harness.add_subparsers(dest="harness_cmd", required=True)
    hsub.add_parser("list", help="List harnesses and install status")
    hsub.add_parser("doctor", help="Check which harnesses are on PATH")
    run_p = hsub.add_parser("run", help="Run a CLI harness in the current project")
    run_p.add_argument("harness_id", help="Harness id from config/harnesses.yaml")
    run_p.add_argument("extra", nargs=argparse.REMAINDER, help="Args passed to the CLI")

    sub.add_parser(
        "install",
        help="Put `zani` on PATH (~/.local/bin) — run once after clone",
    )

    return parser


def cmd_install() -> None:
    """Symlink repo launcher + pip install editable so `zani` works from anywhere."""
    root = repo_root()
    launcher = os.path.join(root, "zani")
    if not os.path.isfile(launcher):
        console.print("[red]Missing repo launcher script (zani).[/]")
        raise SystemExit(1)

    dest = os.path.join(os.path.expanduser("~"), ".local", "bin", "zani")
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.lexists(dest):
        os.remove(dest)
    os.symlink(os.path.abspath(launcher), dest)
    console.print(f"[green]Linked[/] {dest} → {launcher}")

    venv_py = os.path.join(root, ".venv", "bin", "pip")
    if os.path.isfile(venv_py):
        import subprocess

        console.print("[dim]Installing editable package into .venv…[/]")
        subprocess.run([venv_py, "install", "-e", f"{root}[web]"], check=False)
    else:
        console.print(
            "[yellow]No .venv yet — run:[/]\n"
            f"  cd {root} && python3 -m venv .venv && .venv/bin/pip install -e ."
        )

    console.print(
        "\n[bold]Add to PATH if needed[/] (once, in ~/.bashrc or ~/.zshrc):\n"
        '  export PATH="$HOME/.local/bin:$PATH"\n'
        "\nThen from any project: [bold]zani[/]  or  [bold]zani tui[/]"
    )


def cmd_web(project_dir: str, host: str, port: int, open_browser: bool) -> None:
    try:
        import uvicorn
    except ImportError:
        raise SystemExit(
            "Web harness needs extra deps: pip install -e '.[web]' (from the zani repo)"
        )
    from core.web.app import create_app

    app = create_app(project_dir)
    url = f"http://{host}:{port}"
    console.print(f"[cyan]Zani Harness[/] → {url}  (project: {project_dir})")
    console.print("[dim]Build UI once: cd web && npm install && npm run build[/]")
    if open_browser:
        import webbrowser

        webbrowser.open(url)
    uvicorn.run(app, host=host, port=port)


def delegate_tui_to_docker(args) -> bool:
    """Use the repo Docker launcher for `zani tui` when available."""
    if os.environ.get("ZANI_HOST_TUI") == "1":
        return False
    launcher = os.path.join(repo_root(), "zani")
    if not os.path.isfile(launcher) or not shutil.which("docker"):
        return False
    argv = [launcher, "tui"]
    if getattr(args, "zani", False):
        argv.append("--zani")
    os.execv(launcher, argv)


def main(argv: list[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)

    cmd = args.cmd
    if cmd is None:
        cmd = "web"

    project_dir = os.getcwd()
    if cmd in ("platform", "web"):
        override = getattr(args, "project", None)
        if override:
            project_dir = os.path.abspath(os.path.expanduser(override))
    load_env_file(project_dir)

    if cmd == "install":
        cmd_install()
        return

    if cmd in ("platform", "web"):
        host = getattr(args, "host", "127.0.0.1")
        port = getattr(args, "port", 8787)
        open_browser = getattr(args, "open", False)
        cmd_web(project_dir, host, port, open_browser)
        return

    if cmd == "harness":
        from core.platform.cli import (
            cmd_harness_doctor,
            cmd_harness_list,
            cmd_harness_run,
        )

        if args.harness_cmd == "list":
            cmd_harness_list(project_dir)
            return
        if args.harness_cmd == "doctor":
            raise SystemExit(cmd_harness_doctor(project_dir))
        if args.harness_cmd == "run":
            extra = list(args.extra)
            if extra and extra[0] == "--":
                extra = extra[1:]
            raise SystemExit(cmd_harness_run(args.harness_id, extra, project_dir))
        parser.print_help()
        return

    if cmd == "tui":
        delegate_tui_to_docker(args)
        cfg = load_config()
        provider, api_key_env, model_name = resolve_model_settings(cfg)
        ensure_project_zani_env(project_dir, api_key_env)
        from core.zani_brain import ZaniBrain

        api_key = require_api_key(provider, api_key_env, project_dir)
        brain = ZaniBrain(api_key, model_name, provider=provider)
        asyncio.run(run_tui(brain, args))
        return

    parser.print_help()


if __name__ == "__main__":
    main()
