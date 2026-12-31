"""Estimate synthetic staging demand without filesystem side effects."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Volume:
    name: str
    capacity: int
    reserve: int


@dataclass(frozen=True)
class Event:
    timestamp: int
    order: int
    kind: str
    volume: str
    allocation: str
    bytes: int = 0
    verified: bool = False


@dataclass(frozen=True)
class Snapshot:
    timestamp: int
    order: int
    used: tuple[tuple[str, int], ...]


@dataclass(frozen=True)
class Estimate:
    peak: tuple[tuple[str, int], ...]
    first_crossing: tuple[str, int, int] | None
    outstanding: tuple[tuple[str, str, int], ...]
    snapshots: tuple[Snapshot, ...]


def _name(value):
    return type(value) is str and 0 < len(value) <= 128


def estimate(volumes, events):
    """Analyze ordered events and return per-volume demand in bytes.

    A transfer creates a distinct physical copy. Promotion is a same-volume
    rename, so it does not add bytes. Failed allocations remain until verified
    cleanup. Reserve crossing means demand is strictly greater than capacity
    minus reserve.
    """
    if type(volumes) is not tuple or not volumes or type(events) is not tuple:
        raise ValueError("volumes and events must be tuples")
    specs = {}
    for volume in volumes:
        if (not isinstance(volume, Volume) or not _name(volume.name)
                or volume.name in specs or type(volume.capacity) is not int
                or type(volume.reserve) is not int or volume.capacity < 0
                or not 0 <= volume.reserve <= volume.capacity):
            raise ValueError("invalid volume")
        specs[volume.name] = volume
    if any(not isinstance(event, Event) for event in events):
        raise ValueError("invalid event")
    if list(events) != sorted(events, key=lambda event: (event.timestamp, event.order)):
        raise ValueError("events must be ordered")
    if len({(event.timestamp, event.order) for event in events}) != len(events):
        raise ValueError("event order must be unique at each timestamp")

    allocations = {}
    used = {name: 0 for name in specs}
    peak = dict(used)
    crossing = None
    snapshots = []
    for event in events:
        if (type(event.timestamp) is not int or event.timestamp < 0
                or type(event.order) is not int or event.order < 0
                or event.kind not in {"allocate", "transfer", "grow", "promote", "release"}
                or event.volume not in specs or not _name(event.allocation)
                or type(event.bytes) is not int or event.bytes < 0
                or type(event.verified) is not bool):
            raise ValueError("invalid event")
        key = (event.volume, event.allocation)
        if event.kind in {"allocate", "transfer"}:
            if key in allocations or event.bytes <= 0:
                raise ValueError("allocation must be new and positive")
            allocations[key] = event.bytes
            used[event.volume] += event.bytes
        elif event.kind == "grow":
            if key not in allocations or event.bytes <= 0:
                raise ValueError("growth needs a live allocation and positive bytes")
            allocations[key] += event.bytes
            used[event.volume] += event.bytes
        elif event.kind == "promote":
            if key not in allocations or event.bytes != 0:
                raise ValueError("promotion needs a live allocation")
        elif event.kind == "release":
            if key not in allocations or event.bytes != 0 or not event.verified:
                raise ValueError("release needs live allocation and verified cleanup")
            used[event.volume] -= allocations.pop(key)
        else:
            raise ValueError("invalid event kind")

        peak[event.volume] = max(peak[event.volume], used[event.volume])
        if crossing is None and used[event.volume] > specs[event.volume].capacity - specs[event.volume].reserve:
            crossing = (event.volume, event.timestamp, event.order)
        snapshots.append(Snapshot(event.timestamp, event.order, tuple(sorted(used.items()))))

    outstanding = tuple(sorted((volume, allocation, size)
                               for (volume, allocation), size in allocations.items()))
    return Estimate(tuple(sorted(peak.items())), crossing, outstanding, tuple(snapshots))
