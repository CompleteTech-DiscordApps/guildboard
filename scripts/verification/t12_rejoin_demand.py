"""Deterministic, request-free demand arithmetic for synthetic T12 rejoin traces.

Each interval applies disconnects, then rejoins, then completions. A rejoin's
caller-supplied recovery path and sizes contribute demand in that interval and
in each later interval while the transfer remains active. A later disconnect
marks an unfinished transfer interrupted; completion is explicit. This is an
offered-size model, not a transfer-rate or capacity prediction.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence


def _nonnegative_int(value: object, field: str) -> int:
    if type(value) is not int or value < 0:
        raise ValueError(field)
    return value


def _identity(event: Mapping[str, object]) -> tuple[str, str, str]:
    values = tuple(event.get(field) for field in ("guild", "board", "client"))
    if any(not isinstance(value, str) or not value for value in values):
        raise ValueError("identity")
    return values  # type: ignore[return-value]


def _items(row: Mapping[str, object], field: str) -> Sequence[object]:
    value = row.get(field, [])
    if not isinstance(value, Sequence) or isinstance(value, (str, bytes)):
        raise ValueError(field)
    return value


def calculate_demand(
    intervals: int,
    board_populations: Sequence[Mapping[str, object]],
    schedule: Sequence[Mapping[str, object]],
) -> dict[str, object]:
    """Calculate per-interval offered replay/snapshot demand from a synthetic schedule.

    A schedule row has ``interval`` and optional ``disconnects``, ``rejoins``
    and ``completions`` arrays. Rejoin entries require a unique ``recovery_id``,
    ``path`` (caller choice), ``replay_bytes`` and ``snapshot_bytes``. Each
    client may have at most one active recovery. Population rows identify a
    guild+board pair and its nonnegative client count.
    """
    _nonnegative_int(intervals, "intervals")
    populations: dict[tuple[str, str], int] = {}
    for row in board_populations:
        if not isinstance(row, Mapping):
            raise ValueError("board_populations")
        key_values = (row.get("guild"), row.get("board"))
        if any(not isinstance(value, str) or not value for value in key_values):
            raise ValueError("board_populations")
        key = (key_values[0], key_values[1])  # type: ignore[arg-type]
        if key in populations:
            raise ValueError("duplicate_board_population")
        populations[key] = _nonnegative_int(row.get("clients"), "clients")

    rows: dict[int, Mapping[str, object]] = {}
    for row in schedule:
        if not isinstance(row, Mapping):
            raise ValueError("schedule")
        index = _nonnegative_int(row.get("interval"), "interval")
        if index >= intervals or index in rows:
            raise ValueError("interval")
        rows[index] = row

    active: dict[tuple[str, str, str], str] = {}
    recoveries: dict[str, dict[str, object]] = {}
    disconnected: set[tuple[str, str, str]] = set()
    observed_clients: dict[tuple[str, str], set[str]] = {}

    def observe(identity: tuple[str, str, str]) -> None:
        board = (identity[0], identity[1])
        if board not in populations:
            raise ValueError("unknown_board")
        clients = observed_clients.setdefault(board, set())
        clients.add(identity[2])
        if len(clients) > populations[board]:
            raise ValueError("population_exceeded")

    results: list[dict[str, int]] = []
    for index in range(intervals):
        row = rows.get(index, {})
        for client in _items(row, "disconnects"):
            if not isinstance(client, Mapping):
                raise ValueError("disconnects")
            identity = _identity(client)
            observe(identity)
            disconnected.add(identity)
            recovery_id = active.pop(identity, None)
            if recovery_id is not None:
                recoveries[recovery_id]["status"] = "interrupted"

        for item in _items(row, "rejoins"):
            if not isinstance(item, Mapping):
                raise ValueError("rejoins")
            identity = _identity(item)
            observe(identity)
            recovery_id, path = item.get("recovery_id"), item.get("path")
            if not isinstance(recovery_id, str) or not recovery_id or recovery_id in recoveries:
                raise ValueError("recovery_id")
            if not isinstance(path, str) or not path:
                raise ValueError("path")
            if identity in active or identity not in disconnected:
                raise ValueError("rejoin_state")
            replay = _nonnegative_int(item.get("replay_bytes"), "replay_bytes")
            snapshot = _nonnegative_int(item.get("snapshot_bytes"), "snapshot_bytes")
            recoveries[recovery_id] = {
                "guild": identity[0], "board": identity[1], "client": identity[2],
                "path": path, "replay_bytes": replay, "snapshot_bytes": snapshot,
                "started_interval": index, "status": "incomplete",
            }
            active[identity] = recovery_id
            disconnected.remove(identity)

        current = [recoveries[recovery_id] for recovery_id in active.values()]
        results.append({
            "interval": index,
            "concurrent_recoveries": len(current),
            "replay_bytes": sum(item["replay_bytes"] for item in current),
            "snapshot_bytes": sum(item["snapshot_bytes"] for item in current),
        })

        for item in _items(row, "completions"):
            if not isinstance(item, str) or item not in recoveries:
                raise ValueError("completions")
            recovery = recoveries[item]
            identity = (recovery["guild"], recovery["board"], recovery["client"])
            if recovery["status"] != "incomplete" or active.get(identity) != item:
                raise ValueError("completion_state")
            recovery["status"] = "completed"
            del active[identity]

    for identity in disconnected:
        recoveries[f"never-returned:{identity[0]}:{identity[1]}:{identity[2]}"] = {
            "guild": identity[0], "board": identity[1], "client": identity[2],
            "path": None, "replay_bytes": 0, "snapshot_bytes": 0,
            "started_interval": None, "status": "never_returned",
        }
    peak = {
        "concurrent_recoveries": max((row["concurrent_recoveries"] for row in results), default=0),
        "replay_bytes": max((row["replay_bytes"] for row in results), default=0),
        "snapshot_bytes": max((row["snapshot_bytes"] for row in results), default=0),
    }
    return {
        "board_populations": [
            {"guild": guild, "board": board, "clients": clients}
            for (guild, board), clients in sorted(populations.items())
        ],
        "intervals": results,
        "peak": peak,
        "recoveries": [dict(recovery_id=key, **value) for key, value in sorted(recoveries.items())],
        "limitations": [
            "Synthetic offered-size arithmetic only; no requests or recovery behavior are executed.",
            "Caller-selected paths and byte sizes are inputs, not measured transfer outcomes.",
            "No retry timing, supported capacity, platform, or runtime claim is made.",
        ],
    }
