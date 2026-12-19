"""PTY-backed CLI sessions for in-browser terminals (Linux)."""

from __future__ import annotations

import collections
import fcntl
import os
import pty
import select
import shlex
import signal
import struct
import subprocess
import termios
import threading
import time
import uuid
from dataclasses import dataclass, field

from core.platform.terminal_spawn import resolve_command

_MAX_BUFFER = 8 * 1024 * 1024
_READ_CHUNK = 32 * 1024
_MAX_COLS = 2000
_MAX_ROWS = 2000


def _claim_tty() -> None:
    """Make stdin the controlling terminal so winsize changes deliver SIGWINCH."""
    try:
        fcntl.ioctl(0, termios.TIOCSCTTY, 0)
    except OSError:
        pass


def _set_winsize(fd: int, cols: int, rows: int) -> None:
    winsize = struct.pack("HHHH", rows, cols, 0, 0)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, winsize)


def _signal_group(pid: int, sig: int) -> None:
    if pid <= 1:
        return
    try:
        os.killpg(pid, sig)
        return
    except OSError:
        pass
    try:
        os.kill(pid, sig)
    except OSError:
        pass


@dataclass
class PtySession:
    session_id: str
    agent_id: str
    agent_name: str
    command: str
    cwd: str
    pid: int
    master_fd: int
    _proc: subprocess.Popen
    _wake_r: int
    _wake_w: int
    started_at: float = field(default_factory=time.time)
    exited_at: float | None = None
    workspace_id: str = ""
    pane_index: int | None = None

    def __post_init__(self) -> None:
        self._closed = False
        self._attached = False
        self._detached_at = time.time()
        self._eof = False
        self._buffered = 0
        self._chunks: collections.deque[bytes] = collections.deque()
        self._pending = bytearray()
        self._resize: tuple[int, int] | None = None
        self._cols = 80
        self._rows = 24
        self._query_tail = b""
        self._last_cell_reply = 0.0
        # Swarm delivery reads these to type into an agent only while it is quiet.
        self.last_output_at = time.time()
        self._tail = bytearray()
        self._cond = threading.Condition()
        self._lock = threading.Lock()
        self._thread = threading.Thread(
            target=self._reader,
            name=f"pty-{self.session_id}",
            daemon=True,
        )
        self._thread.start()

    def running(self) -> bool:
        if self._closed:
            return False
        code = self._proc.poll()
        if code is None:
            return True
        if self.exited_at is None:
            self.exited_at = time.time()
        return False

    def try_attach(self) -> bool:
        with self._lock:
            if self._closed or self._attached:
                return False
            self._attached = True
            self._detached_at = None
            return True

    def detach(self) -> None:
        """Release the client slot but keep the process and buffered output."""
        with self._lock:
            self._attached = False
            self._detached_at = time.time()

    @property
    def attached(self) -> bool:
        return self._attached

    @property
    def detached_at(self) -> float | None:
        return self._detached_at

    def resize(self, cols: object, rows: object) -> None:
        try:
            cols_i = int(cols)  # type: ignore[arg-type]
            rows_i = int(rows)  # type: ignore[arg-type]
        except (TypeError, ValueError):
            return
        if cols_i <= 0 or rows_i <= 0:
            return
        cols_i = min(cols_i, _MAX_COLS)
        rows_i = min(rows_i, _MAX_ROWS)
        self._cols = cols_i
        self._rows = rows_i
        with self._lock:
            if self._closed:
                return
            self._resize = (cols_i, rows_i)
        self._poke()

    def write(self, data: bytes) -> None:
        if not data:
            return
        with self._lock:
            if self._closed:
                return
            self._pending.extend(data)
            if len(self._pending) > _MAX_BUFFER:
                del self._pending[:-_MAX_BUFFER]
        self._poke()

    def read_output(self, timeout: float = 0) -> bytes | None:
        """Return the next output chunk, b'' if none is ready, or None at EOF."""
        with self._cond:
            if not self._chunks and not self._eof and timeout:
                self._cond.wait(timeout)
            if self._chunks:
                chunk = self._chunks.popleft()
                self._buffered -= len(chunk)
                return chunk
            if self._eof:
                return None
            return b""

    def close(self) -> None:
        with self._lock:
            if self._closed:
                return
            self._closed = True
            self._attached = False
            master = self.master_fd
            wake_r = self._wake_r
            wake_w = self._wake_w
        # Wake the reader and let it leave the fd before we close it, so a
        # reused descriptor cannot be selected by the dying thread.
        self._poke()
        self._thread.join(timeout=1.0)
        for fd in (master, wake_r, wake_w):
            try:
                os.close(fd)
            except OSError:
                pass
        self._mark_eof()
        if self._proc.poll() is None:
            _signal_group(self.pid, signal.SIGTERM)
        try:
            self._proc.wait(timeout=0.8)
        except subprocess.TimeoutExpired:
            if self._proc.poll() is None:
                _signal_group(self.pid, signal.SIGKILL)
            try:
                self._proc.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                pass
        if self.exited_at is None and self._proc.poll() is not None:
            self.exited_at = time.time()

    def _needs_cell_size_reply(self, chunk: bytes) -> bool:
        """textual_image asks for CSI 16 t and gives up after 0.1s.

        xterm.js does not answer that query unless the page handles
        onRequestWindowsOptionsReport, so reply here. 16x8 is a normal cell.
        """
        data = self._query_tail + chunk
        self._query_tail = data[-8:]
        if b"\x1b[16t" not in data:
            return False
        now = time.time()
        if now - self._last_cell_reply < 0.5:
            return False
        self._last_cell_reply = now
        return True

    def _poke(self) -> None:
        try:
            os.write(self._wake_w, b"\0")
        except OSError:
            pass

    def tail_text(self, limit: int = 4096) -> str:
        """Last bytes the agent printed, decoded loosely (for prompt detection)."""
        with self._cond:
            data = bytes(self._tail[-limit:])
        return data.decode("utf-8", errors="replace")

    def _push(self, chunk: bytes) -> None:
        self.last_output_at = time.time()
        with self._cond:
            self._tail.extend(chunk)
            if len(self._tail) > 16384:
                del self._tail[:-8192]
            self._chunks.append(chunk)
            self._buffered += len(chunk)
            while self._buffered > _MAX_BUFFER and self._chunks:
                dropped = self._chunks.popleft()
                self._buffered -= len(dropped)
            self._cond.notify()

    def _mark_eof(self) -> None:
        with self._cond:
            self._eof = True
            self._cond.notify_all()

    def _flush_locked(self) -> None:
        if self._resize is not None:
            cols, rows = self._resize
            self._resize = None
            try:
                _set_winsize(self.master_fd, cols, rows)
            except OSError:
                pass
        while self._pending:
            try:
                n = os.write(self.master_fd, bytes(self._pending[:_READ_CHUNK]))
            except BlockingIOError:
                return
            except OSError:
                self._pending.clear()
                return
            if n <= 0:
                return
            del self._pending[:n]

    def _reader(self) -> None:
        while True:
            with self._lock:
                if self._closed:
                    break
                fd = self.master_fd
                wake = self._wake_r
            try:
                readable, _, _ = select.select([fd, wake], [], [], 0.2)
            except InterruptedError:
                continue
            except (OSError, ValueError):
                break
            if wake in readable:
                try:
                    os.read(wake, 65536)
                except OSError:
                    pass
            chunk: bytes | None = None
            with self._lock:
                if self._closed:
                    break
                self._flush_locked()
                if fd in readable:
                    try:
                        data = os.read(self.master_fd, _READ_CHUNK)
                    except InterruptedError:
                        data = None
                    except BlockingIOError:
                        data = None
                    except OSError:
                        break
                    if data == b"":
                        break
                    chunk = data
            if chunk:
                self._push(chunk)
                if self._needs_cell_size_reply(chunk):
                    with self._lock:
                        if not self._closed:
                            self._pending.extend(b"\x1b[6;16;8t")
                            self._flush_locked()
        if self._proc.poll() is not None and self.exited_at is None:
            self.exited_at = time.time()
        self._mark_eof()


class PtyPool:
    def __init__(self) -> None:
        self._sessions: dict[str, PtySession] = {}
        self._lock = threading.Lock()

    def start(
        self,
        *,
        agent_id: str,
        agent_name: str,
        command: str,
        cwd: str,
        workspace_id: str = "",
        pane_index: int | None = None,
        extra_env: dict[str, str] | None = None,
        command_suffix: str = "",
    ) -> PtySession:
        cwd = os.path.abspath(cwd)
        if not os.path.isdir(cwd):
            raise FileNotFoundError(f"Directory does not exist: {cwd}")
        shell_cmd = resolve_command(command)
        if not shell_cmd:
            raise OSError("Agent command is empty")
        if command_suffix:
            shell_cmd = f"{shell_cmd} {command_suffix}"

        # Run the full shell line (no exec) so compounds, pipes, and quotes work.
        # cwd is applied by Popen and again inside the shell so a login profile
        # cannot leave us somewhere else, and the path is quoted.
        line = f"cd {shlex.quote(cwd)} || exit 1; {shell_cmd}"
        shell = "/bin/sh" if os.path.isfile("/bin/sh") else "sh"
        env = os.environ.copy()
        env["TERM"] = "xterm-256color"
        env["ZANI_PROJECT"] = cwd
        env.pop("COLUMNS", None)
        env.pop("LINES", None)
        if extra_env:
            env.update(extra_env)

        master, slave = pty.openpty()
        try:
            _set_winsize(slave, 80, 24)
            proc = subprocess.Popen(
                [shell, "-lc", line],
                stdin=slave,
                stdout=slave,
                stderr=slave,
                cwd=cwd,
                env=env,
                start_new_session=True,
                close_fds=True,
                preexec_fn=_claim_tty,
            )
        except Exception:
            os.close(slave)
            os.close(master)
            raise
        os.close(slave)

        flags = fcntl.fcntl(master, fcntl.F_GETFD)
        fcntl.fcntl(master, fcntl.F_SETFD, flags | fcntl.FD_CLOEXEC)
        os.set_blocking(master, False)
        try:
            wake_r, wake_w = os.pipe()
        except OSError:
            _signal_group(proc.pid, signal.SIGKILL)
            proc.wait(timeout=1.0)
            os.close(master)
            raise
        for fd in (wake_r, wake_w):
            fd_flags = fcntl.fcntl(fd, fcntl.F_GETFD)
            fcntl.fcntl(fd, fcntl.F_SETFD, fd_flags | fcntl.FD_CLOEXEC)
            os.set_blocking(fd, False)

        session = PtySession(
            session_id=uuid.uuid4().hex[:12],
            agent_id=agent_id,
            agent_name=agent_name,
            command=command,
            cwd=cwd,
            pid=proc.pid,
            master_fd=master,
            _proc=proc,
            _wake_r=wake_r,
            _wake_w=wake_w,
            workspace_id=workspace_id,
            pane_index=pane_index,
        )
        with self._lock:
            self._sessions[session.session_id] = session
        return session

    def get(self, session_id: str) -> PtySession | None:
        with self._lock:
            return self._sessions.get(session_id)

    def list_sessions(self) -> list[PtySession]:
        """Return every tracked session without mutating lifecycle state."""
        with self._lock:
            return list(self._sessions.values())

    def reap(self, ttl: float = 600.0, exited_grace: float = 30.0) -> None:
        """Drop detached sessions that have ended or been idle past their TTL."""
        now = time.time()
        with self._lock:
            items = list(self._sessions.items())
        stale: list[str] = []
        for session_id, session in items:
            if session.attached:
                continue
            if not session.running():
                if session.exited_at is not None and now - session.exited_at > exited_grace:
                    stale.append(session_id)
                continue
            detached = session.detached_at
            if detached is not None and now - detached > ttl:
                stale.append(session_id)
        for session_id in stale:
            self.drop(session_id)

    def drop_workspace(self, workspace_id: str) -> None:
        target = (workspace_id or "").strip()
        if not target:
            return
        with self._lock:
            session_ids = [
                session_id
                for session_id, session in self._sessions.items()
                if session.workspace_id == target
            ]
        for session_id in session_ids:
            self.drop(session_id)

    def drop(self, session_id: str) -> None:
        with self._lock:
            session = self._sessions.pop(session_id, None)
        if session is not None:
            session.close()

    def close_all(self) -> None:
        with self._lock:
            session_ids = list(self._sessions)
        for session_id in session_ids:
            self.drop(session_id)
