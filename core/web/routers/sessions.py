"""Terminal session endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request

from core.web.deps import get_pool, get_project
from core.web.pty_pool import PtyPool
from core.web.schemas import SessionOut, SessionStart
from core.web.services.sessions import start_session

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


@router.get("", response_model=list[SessionOut])
def list_sessions(pool: PtyPool = Depends(get_pool)):
    return [SessionOut.from_session(session) for session in pool.list_sessions()]


@router.post("", response_model=SessionOut)
def create_session(
    body: SessionStart,
    request: Request,
    project: str = Depends(get_project),
    pool: PtyPool = Depends(get_pool),
):
    try:
        session = start_session(
            project,
            pool,
            agent_id=body.agent_id,
            cwd=body.cwd,
            workspace_id=body.workspace_id,
            pane_index=body.pane_index,
            base_url=_loopback_base(request),
        )
    except KeyError as exc:
        raise HTTPException(404, str(exc).strip("'")) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    except (FileNotFoundError, PermissionError, NotADirectoryError) as exc:
        raise HTTPException(400, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(500, str(exc)) from exc
    return SessionOut.from_session(session)


def _loopback_base(request: Request) -> str:
    # Agents run on this machine; always point them at the loopback port the
    # backend is actually bound to, whatever host the UI used.
    server = request.scope.get("server") or ("127.0.0.1", request.url.port or 80)
    host, port = server[0], server[1]
    if host in ("0.0.0.0", "::", ""):
        host = "127.0.0.1"
    if ":" in str(host):
        host = f"[{host}]"
    return f"http://{host}:{port}"


@router.delete("/{session_id}")
def stop_session(session_id: str, pool: PtyPool = Depends(get_pool)):
    if pool.get(session_id) is None:
        raise HTTPException(404, "Session not found")
    pool.drop(session_id)
    return {"ok": True}
