"""Offline synthetic database pool accounting for GB-T11.02.02.T1."""

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from itertools import pairwise

from scripts.verification.t11_database_health import MAX_INTERVAL_MS, MAX_READINGS
from scripts.verification.t11_histogram_bounds import MAX_SAFE_INTEGER


MAX_POOLS = 256
MAX_OBSERVATIONS = MAX_READINGS
MAX_INVENTORY_LEASES = 100_000


@dataclass(frozen=True, slots=True)
class _Observation:
    at_ms: int
    pool: int
    generation: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Inventory(_Observation):
    """Start a generation with the leases held just before its first events."""

    leases: tuple[str, ...] | None = field(repr=False)


@dataclass(frozen=True, slots=True)
class Capacity(_Observation):
    """A pool limit in force until replaced, withdrawn (None) or restarted."""

    capacity: int | None


@dataclass(frozen=True, slots=True)
class LeaseEvent(_Observation):
    """One checkout or return in the named pool generation."""

    kind: str
    lease: str = field(repr=False)


def _number(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _name(value):
    return type(value) is str and 1 <= len(value) <= 128 and bool(value.strip())


def _group(start, end, observations):
    if type(observations) not in (tuple, list) or len(observations) > MAX_OBSERVATIONS:
        raise ValueError("invalid pool observations")

    pools = defaultdict(lambda: defaultdict(list))
    remaining = MAX_INVENTORY_LEASES
    for row in observations:
        if (type(row) not in (Inventory, Capacity, LeaseEvent)
                or not _number(row.at_ms) or not start <= row.at_ms < end
                or not _number(row.pool) or row.pool >= MAX_POOLS or not _name(row.generation)):
            raise ValueError("invalid pool observation")
        if type(row) is Inventory and row.leases is not None:
            if type(row.leases) is not tuple or len(row.leases) > remaining:
                raise ValueError("invalid inventory size")
            remaining -= len(row.leases)
            if (not all(map(_name, row.leases))
                    or len(set(row.leases)) != len(row.leases)):
                raise ValueError("invalid inventory leases")
        elif type(row) is Capacity and row.capacity is not None and not _number(row.capacity):
            raise ValueError("invalid pool capacity")
        elif type(row) is LeaseEvent:
            if (type(row.kind) is not str or row.kind not in ("checkout", "return")
                    or not _name(row.lease)):
                raise ValueError("invalid lease event")
        pools[row.pool][row.at_ms].append(row)
    return pools


def _apply_events(active, generation, batch):
    """Match returns to carry-in first, then to zero-duration checkouts."""
    checkouts = set()
    returns = Counter()
    unmatched = 0
    for row in batch:
        if type(row) is not LeaseEvent:
            continue
        if row.kind == "return":
            if row.generation != generation:
                unmatched += 1
            else:
                returns[row.lease] += 1
        elif row.generation != generation or row.lease in checkouts:
            raise ValueError("invalid or duplicate checkout")
        else:
            checkouts.add(row.lease)

    if active is None:
        # Without carry-in we cannot tell whether a return matches a lease.
        return unmatched
    for lease, count in returns.items():
        if lease in active:
            active.remove(lease)
            count -= 1
        if count and lease in checkouts:
            checkouts.remove(lease)
            count -= 1
        unmatched += count
    if not active.isdisjoint(checkouts):
        raise ValueError("lease already checked out")
    active.update(checkouts)
    return unmatched


class _ReplayState:
    """Transient state for one pool. Only counts leave the replay."""

    def __init__(self):
        self.generation = None
        self.seen = set()
        self.active = None
        self.capacity = None
        self.unresolved_at_restart = 0
        self.unmatched_returns = 0

    @property
    def busy(self):
        return None if self.active is None else len(self.active)

    def _start(self, inventory):
        if inventory.generation in self.seen:
            raise ValueError("repeated pool generation")
        if self.generation is not None:
            if self.active is None:
                self.unresolved_at_restart = None
            elif self.unresolved_at_restart is not None:
                self.unresolved_at_restart += len(self.active)
        self.generation = inventory.generation
        self.seen.add(self.generation)
        self.active = None if inventory.leases is None else set(inventory.leases)
        self.capacity = None

    def apply(self, batch):
        """Apply simultaneous changes and signal a generation boundary."""
        starts = [row for row in batch if type(row) is Inventory]
        limits = [row for row in batch if type(row) is Capacity]
        if len(starts) > 1 or len(limits) > 1:
            raise ValueError("ambiguous pool observation")
        if starts:
            self._start(starts[0])
        elif self.generation is None and batch:
            # Evidence without an opening inventory can establish capacity only.
            names = {row.generation for row in batch}
            if len(names) != 1:
                raise ValueError("ambiguous initial generation")
            self.generation = names.pop()
            self.seen.add(self.generation)

        if limits:
            if limits[0].generation != self.generation:
                raise ValueError("capacity outside current generation")
            self.capacity = limits[0].capacity
        self.unmatched_returns += _apply_events(self.active, self.generation, batch)
        return bool(starts)


def _replay(start, end, groups):
    pool = _ReplayState()
    spans = []
    missing = full = excess = over_observations = peak = 0
    groups.setdefault(start, [])
    for left, right in pairwise([*sorted(groups), end]):
        boundary = pool.apply(groups[left])
        busy, capacity = pool.busy, pool.capacity
        if busy is None:
            peak = None
        elif peak is not None:
            peak = max(peak, busy)

        available = None
        if busy is None or capacity is None:
            missing += right - left
        else:
            available = max(0, capacity - busy)
            if busy == capacity:
                full += right - left
            elif busy > capacity:
                excess += right - left
                over_observations += 1

        if (spans and not boundary and spans[-1]["busy"] == busy
                and spans[-1]["capacity"] == capacity):
            spans[-1]["end_ms"] = right
        else:
            spans.append({"start_ms": left, "end_ms": right, "capacity": capacity,
                          "busy": busy, "available": available})

    return {
        "spans": tuple(spans),
        "missing_ms": missing,
        "at_capacity_ms": full,
        "over_capacity_ms": excess,
        "over_capacity_observations": over_observations,
        "peak_busy": peak,
        "unresolved_at_restart": pool.unresolved_at_restart,
        "unresolved_at_cut": pool.busy,
        "unmatched_returns": pool.unmatched_returns,
    }


def evaluate_t11_pool_occupancy_v1(start_ms, end_ms, observations):
    """Replay a half-open window of synthetic integer milliseconds per pool.

    Supply a list or tuple of up to MAX_OBSERVATIONS rows, using pool slots
    0 through MAX_POOLS - 1. Each Inventory opens a fresh generation before
    other rows at its timestamp. Supply one at start_ms and on each restart,
    with at most MAX_INVENTORY_LEASES names in total. An empty tuple means
    idle. None or an absent opening inventory makes busy and the window peak
    unknown. Capacity must also be observed afresh after each restart.

    Input order is immaterial. Each timestamp contributes one observation
    after all changes. A simultaneous return and checkout of the same name
    reuses an existing lease or, if absent, represents a zero-duration lease.
    Full time counts exact equality only. Excess has its own count and duration.
    A return from another generation cannot release a current lease. Outstanding
    counts at restarts are separate from the count just before end_ms.

    Results contain only numeric slots and aggregate spans and counts. Missing
    evidence yields None for affected counts and contributes to missing_ms.
    Malformed, ambiguous or out-of-window rows raise ValueError.
    """
    if (not _number(start_ms) or not _number(end_ms)
            or not 0 < end_ms - start_ms <= MAX_INTERVAL_MS):
        raise ValueError("invalid reporting window")
    pools = _group(start_ms, end_ms, observations)
    return {slot: _replay(start_ms, end_ms, pools[slot]) for slot in sorted(pools)}
