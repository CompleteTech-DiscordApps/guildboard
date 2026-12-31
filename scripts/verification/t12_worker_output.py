"""Bounded, fixture-only collection of newline-framed worker observations.

The caller owns the process and remains responsible for reaping it. Collection
closes both pipe handles on every exit path but never signals or waits for the
child. Protocol errors deliberately contain no child-provided bytes.
"""

from __future__ import annotations

import json
import math
import os
import re
import selectors
import time
from dataclasses import dataclass
from typing import Callable, Mapping


_TOKEN = re.compile(r"[a-z0-9_-]{1,64}\Z", re.ASCII)
_READ_SIZE = 16_384


class WorkerOutputError(RuntimeError):
    """Safe collector failure; ``code`` never contains child output."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(f"worker output: {code}")


@dataclass(frozen=True)
class Observation:
    stream: str
    kind: str
    value: str


@dataclass(frozen=True)
class WorkerOutput:
    stdout_bytes: int
    stderr_bytes: int
    observations: tuple[Observation, ...]


def collect_worker_output(
    child,
    *,
    deadline: float,
    expected_records: Mapping[str, int],
    max_record_bytes: int = 256,
    max_records: int = 128,
    monotonic: Callable[[], float] = time.monotonic,
) -> WorkerOutput:
    """Drain both child streams until EOF or ``deadline`` (an absolute clock).

    Each record is one UTF-8 JSON line with exactly ``kind`` and ``value``;
    both fields must be short ASCII tokens. Byte totals include framing bytes.
    Records are retained in stream arrival order and never contain raw text.
    Any incomplete final line is a truncated-record error.
    """
    streams = {}
    selector = None
    primary: BaseException | None = None

    def decode_line(name: str, line: bytes) -> Observation:
        def unique_pairs(pairs):
            result = {}
            for key, value in pairs:
                if key in result:
                    raise ValueError("duplicate key")
                result[key] = value
            return result

        try:
            record = json.loads(line.decode("utf-8", "strict"), object_pairs_hook=unique_pairs)
        except (UnicodeDecodeError, ValueError):
            raise WorkerOutputError("malformed_record") from None
        if (type(record) is not dict or set(record) != {"kind", "value"}
                or type(record["kind"]) is not str or type(record["value"]) is not str
                or not _TOKEN.fullmatch(record["kind"]) or not _TOKEN.fullmatch(record["value"])):
            raise WorkerOutputError("malformed_record")
        return Observation(name, record["kind"], record["value"])

    try:
        for name in ("stdout", "stderr"):
            streams[name] = getattr(child, name, None)
        if type(deadline) not in (int, float) or not math.isfinite(deadline) or deadline < 0:
            raise ValueError("deadline")
        if type(max_record_bytes) is not int or not 32 <= max_record_bytes <= 4096:
            raise ValueError("max_record_bytes")
        if type(max_records) is not int or not 1 <= max_records <= 8192:
            raise ValueError("max_records")
        if not isinstance(expected_records, Mapping) or set(expected_records) != {"stdout", "stderr"}:
            raise ValueError("expected_records")
        counts = {}
        for name in ("stdout", "stderr"):
            count = expected_records[name]
            if type(count) is not int or not 0 <= count <= max_records:
                raise ValueError("expected_records")
            counts[name] = count
        if sum(counts.values()) > max_records:
            raise ValueError("expected_records")

        if any(stream is None or not hasattr(stream, "fileno") for stream in streams.values()):
            raise ValueError("streams")

        totals = {"stdout": 0, "stderr": 0}
        buffers = {"stdout": bytearray(), "stderr": bytearray()}
        seen = {"stdout": 0, "stderr": 0}
        observations: list[Observation] = []
        selector = selectors.DefaultSelector()
        for name, stream in streams.items():
            os.set_blocking(stream.fileno(), False)
            selector.register(stream, selectors.EVENT_READ, name)

        while selector.get_map():
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise WorkerOutputError("deadline")
            for key, _ in selector.select(remaining):
                name = key.data
                try:
                    chunk = os.read(key.fd, _READ_SIZE)
                except BlockingIOError:
                    continue
                if not chunk:
                    selector.unregister(key.fileobj)
                    if buffers[name]:
                        raise WorkerOutputError("truncated_record")
                    if seen[name] < counts[name]:
                        raise WorkerOutputError("early_exit")
                    if seen[name] > counts[name]:
                        raise WorkerOutputError("unexpected_record_count")
                    continue

                totals[name] += len(chunk)
                buffers[name].extend(chunk)
                while True:
                    end = buffers[name].find(b"\n")
                    if end < 0:
                        if len(buffers[name]) > max_record_bytes:
                            raise WorkerOutputError("record_too_large")
                        break
                    if end > max_record_bytes:
                        raise WorkerOutputError("record_too_large")
                    line = bytes(buffers[name][:end])
                    del buffers[name][:end + 1]
                    seen[name] += 1
                    if seen[name] > counts[name]:
                        raise WorkerOutputError("unexpected_record_count")
                    observations.append(decode_line(name, line))
    except BaseException as error:
        primary = error
        raise
    finally:
        close_errors = []
        if selector is not None:
            try:
                selector.close()
            except BaseException as error:
                close_errors.append(error)
        for stream in streams.values():
            if stream is None or not hasattr(stream, "close"):
                continue
            try:
                stream.close()
            except BaseException as error:
                close_errors.append(error)
        if close_errors and primary is None:
            raise WorkerOutputError("cleanup") from None

    return WorkerOutput(totals["stdout"], totals["stderr"], tuple(observations))
