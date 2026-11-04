"""Rich CLI for the harness platform (base layer — no full TUI yet)."""

from __future__ import annotations

import os

from rich.console import Console
from rich.table import Table

from core.platform.orchestrator import HarnessOrchestrator

console = Console()


def run_platform_home(project_path: str | None = None) -> None:
    orch = HarnessOrchestrator(project_path)
    project = orch.project_path
    console.print()
    console.print("[bold cyan]Zani Platform[/] — harness orchestrator")
    console.print(f"[dim]project[/] {project}")
    console.print(
        "[dim]Run any installed agent CLI here, or use the built-in Zani TUI. "
        "Paperclip-style org/heartbeats/budgets come later.[/dim]"
    )
    console.print()
    _print_harness_table(orch)
    console.print()
    console.print("[dim]Commands:[/]")
    console.print("  [bold]zani harness list[/]              — show harnesses")
    console.print("  [bold]zani harness run <id>[/] [-- …]  — launch a harness")
    console.print("  [bold]zani harness doctor[/]            — PATH / install check")
    console.print("  [bold]zani tui[/]                       — built-in Zani agent TUI")
    console.print()


def cmd_harness_list(project_path: str | None = None) -> None:
    orch = HarnessOrchestrator(project_path)
    _print_harness_table(orch)


def cmd_harness_doctor(project_path: str | None = None) -> int:
    orch = HarnessOrchestrator(project_path)
    missing = [s for s in orch.list_statuses() if s.spec.kind == "cli" and s.spec.enabled and not s.installed]
    _print_harness_table(orch)
    if missing:
        console.print()
        console.print("[yellow]Install missing CLIs on the host, or disable rows in .zani/harnesses.yaml[/]")
        return 1
    console.print("\n[green]All enabled CLI harnesses are on PATH.[/]")
    return 0


def _print_harness_table(orch: HarnessOrchestrator) -> None:
    table = Table(title="Harnesses", show_header=True, header_style="bold")
    table.add_column("id", style="cyan")
    table.add_column("name")
    table.add_column("kind")
    table.add_column("status")
    table.add_column("notes", style="dim")

    default_id = orch.default_id()
    for st in orch.list_statuses():
        spec = st.spec
        if spec.kind == "builtin":
            status = "[green]built-in[/]"
        elif not spec.enabled:
            status = "[dim]disabled[/]"
        elif st.installed:
            status = f"[green]ready[/] ({st.detect_path})"
        else:
            want = spec.detect or (spec.command[0] if spec.command else "?")
            status = f"[red]missing[/] `{want}`"
        notes = spec.description[:48] + ("…" if len(spec.description) > 48 else "")
        if spec.id == default_id:
            notes = (notes + " · " if notes else "") + "default"
        table.add_row(spec.id, spec.name, spec.kind, status, notes)
    console.print(table)


def cmd_harness_run(
    harness_id: str,
    extra: list[str],
    project_path: str | None = None,
) -> int:
    orch = HarnessOrchestrator(project_path)
    spec = orch.get(harness_id)
    if not spec:
        console.print(f"[red]Unknown harness:[/] {harness_id}")
        return 1
    if spec.kind == "builtin":
        console.print(
            "[yellow]Built-in harness — use[/] [bold]zani tui[/] "
            "[yellow](add --zani for full visual harness).[/]"
        )
        return 1
    try:
        code = orch.run_cli(harness_id, extra or None)
    except (KeyError, RuntimeError, ValueError) as exc:
        console.print(f"[red]{exc}[/]")
        return 1
    return code
