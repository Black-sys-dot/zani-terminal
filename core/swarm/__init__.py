"""Zani Swarm: one master and many child agents working one codebase live.

The hub (`hub.py`) holds the shared state: who is in the swarm, the task
board, rounds, decisions, the discussion log and the activity feed. The MCP
server (`mcp_server.py`) is how agents read and change that state, and the
harness (`launch.py`, `delivery.py`, `watcher.py`) does the automation around
it so agents only spend tokens on real work.
"""

from core.swarm.hub import SwarmHub, get_hub

__all__ = ["SwarmHub", "get_hub"]
