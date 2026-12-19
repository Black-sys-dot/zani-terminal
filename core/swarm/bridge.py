"""Stdio bridge from a CLI's MCP client to the Zani Swarm MCP endpoint.

For CLIs that only read MCP servers from a user-wide config (Antigravity), so
the entry there cannot carry a per-agent URL. The CLI starts this bridge as a
child process, which inherits the environment the Zani harness gave that agent:

- ZANI_SWARM_MCP_URL set: every JSON-RPC message is forwarded to that agent's
  own endpoint (/swarm-mcp/<token>/mcp) and the replies are written back.
- not set (the CLI was not launched by a Zani Swarm): the bridge answers the
  handshake, offers no tools and stays out of the way.

Standard library only, so it starts fast and runs from source or the packaged
backend (`zani-backend --swarm-bridge`).
"""

from __future__ import annotations

import json
import os
import sys
import threading
import urllib.error
import urllib.request

ENV_URL = "ZANI_SWARM_MCP_URL"
INACTIVE_NOTE = (
    "Zani Swarm bridge (inactive). This server only works when this CLI was launched by the "
    "Zani Harness desktop app in Zani Swarm mode. It is not this CLI's own swarm or subagent "
    "feature. Outside a Zani Swarm it has no tools; ignore it."
)

_out = threading.Lock()


def _write(message: dict) -> None:
    data = json.dumps(message, separators=(",", ":"))
    with _out:
        sys.stdout.write(data + "\n")
        sys.stdout.flush()


def _error(msg_id, text: str) -> None:
    if msg_id is not None:
        _write({"jsonrpc": "2.0", "id": msg_id, "error": {"code": -32000, "message": text}})


def _not_found(message: dict) -> None:
    if message.get("id") is not None:
        _write({"jsonrpc": "2.0", "id": message["id"], "error": {"code": -32601, "message": "Method not found"}})


# Newer-protocol probes the swarm server does not speak; the client then falls
# back to the normal initialize handshake. Answered here to keep server logs quiet.
LOCAL_NOT_FOUND = {"server/discover"}


def _inactive(message: dict) -> None:
    msg_id = message.get("id")
    if msg_id is None:
        return
    method = message.get("method")
    if method == "initialize":
        params = message.get("params") or {}
        result = {
            "protocolVersion": params.get("protocolVersion") or "2025-03-26",
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "zani-swarm", "version": "1"},
            "instructions": INACTIVE_NOTE,
        }
    elif method == "tools/list":
        result = {"tools": []}
    elif method in ("resources/list", "prompts/list"):
        result = {method.split("/")[0]: []}
    elif method == "ping":
        result = {}
    else:
        _error(msg_id, INACTIVE_NOTE)
        return
    _write({"jsonrpc": "2.0", "id": msg_id, "result": result})


def _forward(url: str, message: dict) -> None:
    msg_id = message.get("id")
    request = urllib.request.Request(
        url,
        data=json.dumps(message).encode(),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
    )
    try:
        # Long: a `run` tool call waits for the command it runs.
        with urllib.request.urlopen(request, timeout=900) as response:
            body = response.read().decode("utf-8", "replace")
            kind = response.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        _error(msg_id, f"Zani Swarm returned HTTP {exc.code}. Is the Zani Harness still running?")
        return
    except (urllib.error.URLError, OSError) as exc:
        _error(msg_id, f"Cannot reach the Zani Swarm ({exc}). Is the Zani Harness still running?")
        return
    if not body.strip():
        return
    if "text/event-stream" in kind:
        payloads = [line[5:].strip() for line in body.splitlines() if line.startswith("data:")]
    else:
        payloads = [body]
    for payload in payloads:
        try:
            parsed = json.loads(payload)
        except ValueError:
            continue
        for item in parsed if isinstance(parsed, list) else [parsed]:
            _write(item)


def main() -> None:
    url = os.environ.get(ENV_URL, "").strip()
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            continue
        if not isinstance(message, dict):
            continue
        if message.get("method") in LOCAL_NOT_FOUND:
            _not_found(message)
            continue
        if not url:
            _inactive(message)
            continue
        # One thread per message, so a slow tool call never blocks a ping.
        threading.Thread(target=_forward, args=(url, message), daemon=True).start()


if __name__ == "__main__":
    main()
