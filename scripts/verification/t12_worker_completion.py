"""Synchronous Linux fixture runner for GB-T12.01.01.T1.

Run only trusted, self-contained Python test literals with no descendants.
The caller owns its fixture namespace. This module creates no files, accepts
no process handles or PIDs and never returns worker-provided text.
"""

import signal
import subprocess
import sys
from collections.abc import Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from time import monotonic
from typing import Literal

from scripts.verification.t12_worker_output import WorkerOutputError, collect_worker_output


Cleanup = Literal["confirmed", "unknown"]


@dataclass(frozen=True)
class WorkerCompletion:
    """Complete means both streams passed validation through EOF.

    The return code is the observed status, including a signal used for
    cleanup. A successful reap cannot turn a missed deadline into success.
    """

    streams_complete: bool
    returncode: int | None
    cleanup: Cleanup
    error: str | None

    @property
    def ok(self) -> bool:
        return (self.streams_complete and self.returncode == 0
                and self.cleanup == "confirmed" and self.error is None)


@contextmanager
def _defer_cancellation():
    # Keep launch through handle registration and stop through reap atomic
    # with respect to catchable cancellation on the single caller thread.
    previous = signal.pthread_sigmask(signal.SIG_BLOCK, {signal.SIGINT, signal.SIGTERM})
    try:
        yield
    finally:
        signal.pthread_sigmask(signal.SIG_SETMASK, previous)


def _terminate(signum, frame):
    raise SystemExit(128 + signum)


def _exit_error(child: subprocess.Popen, deadline: float) -> str | None:
    remaining = deadline - monotonic()
    if remaining <= 0:
        return "exit_deadline"
    try:
        status = child.wait(timeout=remaining)
    except subprocess.TimeoutExpired:
        return "exit_deadline"
    # The wait may return a status after the caller's deadline.
    if monotonic() >= deadline:
        return "exit_deadline"
    if type(status) is not int or status != child.returncode:
        return "exit_unconfirmed"
    return None if status == 0 else "nonzero_exit"


def _cleanup(child: subprocess.Popen | None) -> Cleanup:
    if child is None:
        return "unknown"
    outcome: Cleanup = "confirmed"
    if child.returncode is None:
        try:
            child.kill()
        except (OSError, subprocess.SubprocessError):
            outcome = "unknown"
        try:
            # Cleanup has a bounded grace even after the work deadline. It
            # cannot extend the time allowed for successful completion.
            status = child.wait(timeout=1)
            if type(status) is not int or status != child.returncode:
                outcome = "unknown"
        except (OSError, subprocess.SubprocessError):
            outcome = "unknown"
    # The collector owns both pipes once entered. Cancellation can also
    # arrive when the launch mask is restored, before collection begins.
    for stream in (child.stdout, child.stderr):
        if not stream.closed:
            try:
                stream.close()
            except OSError:
                outcome = "unknown"
    return outcome


def run_worker(
    source: str, *, expected_records: Mapping[str, int], timeout_seconds: float = 5
) -> WorkerCompletion:
    """Run one synthetic worker on the main thread of a single-threaded fixture.

    Source must come from trusted fixture code, never from input data.
    Use the collector's default record limits. Reserve exclusive wait rights
    for this child. Propagate cancellation with a note on cleanup certainty.
    """
    if (type(source) is not str or not 0 < len(source) <= 16_384
            or "\0" in source or not source.isascii()):
        raise ValueError("source")
    if type(timeout_seconds) not in (int, float) or not 0 < timeout_seconds <= 60:
        raise ValueError("timeout_seconds")
    if (not isinstance(expected_records, Mapping) or len(expected_records) != 2
            or set(expected_records) != {"stdout", "stderr"}):
        raise ValueError("expected_records")
    counts = {name: expected_records[name] for name in ("stdout", "stderr")}
    if any(type(n) is not int or not 0 <= n <= 128 for n in counts.values()) or sum(counts.values()) > 128:
        raise ValueError("expected_records")
    # An auto-reaped child can leave no actual exit status for Popen to observe.
    if signal.getsignal(signal.SIGCHLD) != signal.SIG_DFL:
        raise ValueError("SIGCHLD")

    deadline = monotonic() + timeout_seconds
    child = None
    streams_complete = False
    error = None
    cleanup = None
    term = signal.getsignal(signal.SIGTERM)
    try:
        if term == signal.SIG_DFL:
            signal.signal(signal.SIGTERM, _terminate)
        try:
            with _defer_cancellation():
                child = subprocess.Popen(
                    [sys.executable, "-I", "-B", "-S", "-c", source],
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                    env={}, bufsize=0,
                )
            collect_worker_output(
                child, expected_records=counts, deadline=deadline, monotonic=monotonic,
            )
            streams_complete = True
            error = _exit_error(child, deadline)
        except WorkerOutputError as failure:
            error = failure.code
        except (OSError, subprocess.SubprocessError):
            error = "launch" if child is None else "worker_io"
        finally:
            with _defer_cancellation():
                cleanup = _cleanup(child)
    except (KeyboardInterrupt, SystemExit) as cancellation:
        # A signal at cleanup entry can precede the mask. Never retry a
        # completed attempt (including a failed reap) on mask restoration.
        if cleanup is None:
            with _defer_cancellation():
                cleanup = _cleanup(child)
        cancellation.add_note(f"worker cleanup {cleanup}")
        raise
    finally:
        if term == signal.SIG_DFL:
            signal.signal(signal.SIGTERM, term)

    if error == "cleanup":
        cleanup = "unknown"
    status = child.returncode if child is not None else None
    return WorkerCompletion(streams_complete, status, cleanup, error)
