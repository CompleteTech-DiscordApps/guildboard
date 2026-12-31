"""Offline GB-T11.02.02.T1 diagnostics for synthetic host gauge pairs.

Use the GB-T11.S1 five-minute windows and OPERATIONAL_METRICS_V1 units.
This fixture describes changes in readings only. It applies no alert policy.
"""

from dataclasses import dataclass, field


WINDOW_MS = 5 * 60_000
MAX_SAMPLES = 10_000
MAX_SAFE_INTEGER = 2**53 - 1
_UNITS = {"cpu": "millicores", "memory": "bytes", "disk": "bytes"}


@dataclass(frozen=True, slots=True)
class CapacitySample:
    """One synthetic use and capacity pair sharing a unit, scope and UTC window.

    Supply a distinct run_id on restart. Both gauges must describe the same
    half-open interval [start_utc_ms, end_utc_ms). Use None for a missing
    gauge and complete=False for partial or unresolved coverage.
    """

    deployment: str = field(repr=False)
    profile: str = field(repr=False)
    run_id: str = field(repr=False)
    resource: str
    unit: str
    start_utc_ms: int
    end_utc_ms: int
    complete: bool
    used: int | None
    capacity: int | None

    @property
    def available(self) -> bool:
        return self.complete and self.used is not None and self.capacity not in (None, 0)


def _safe_integer(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _validated_scope(row):
    if type(row) is not CapacitySample:
        raise ValueError("invalid capacity sample")
    for name in (row.deployment, row.profile, row.run_id):
        if type(name) is not str or not 1 <= len(name) <= 128 or not name.strip():
            raise ValueError("invalid synthetic scope")
    if (type(row.resource) is not str or type(row.unit) is not str
            or row.resource not in _UNITS or row.unit != _UNITS[row.resource]):
        raise ValueError("invalid resource or incompatible unit")
    if (not _safe_integer(row.start_utc_ms) or not _safe_integer(row.end_utc_ms)
            or row.start_utc_ms % WINDOW_MS or row.end_utc_ms != row.start_utc_ms + WINDOW_MS):
        raise ValueError("expected an aligned five-minute UTC window")
    if (type(row.complete) is not bool
            or any(v is not None and not _safe_integer(v) for v in (row.used, row.capacity))):
        raise ValueError("invalid capacity evidence")
    return row.deployment, row.profile, row.resource


def _compare(before, after):
    used_delta = after.used - before.used
    capacity_delta = after.capacity - before.capacity
    if used_delta and capacity_delta:
        movement = "mixed"
    elif used_delta:
        movement = "use_only"
    elif capacity_delta:
        movement = "capacity_only"
    else:
        movement = "unchanged"

    # Both denominators are positive. Keep even a one-unit difference
    # between the two integer products visible.
    difference = after.used * before.capacity - before.used * after.capacity
    return {
        "resource": after.resource,
        "unit": after.unit,
        "used_delta": used_delta,
        "capacity_delta": capacity_delta,
        "headroom_before": before.capacity - before.used,
        "headroom_after": after.capacity - after.used,
        "utilization": "rising" if difference > 0 else "falling" if difference < 0 else "unchanged",
        "movement": movement,
    }


def analyze_capacity_changes(samples):
    """Compare adjacent synthetic windows per deployment, profile and resource.

    Supply a list or tuple in observation order. Scopes may interleave.
    Duplicate, overlapping or reversed windows invalidate the batch. Gaps,
    restarts, missing gauges, incomplete coverage and zero capacity break
    the series. The next usable reading becomes a new baseline.

    Each input counts once as a baseline, unavailable reading or pair end.
    Pairs refer to zero-based input positions and report signed changes in
    the declared unit (later minus earlier). Rise counts describe which
    gauges moved, without inferring workload causes or exposing scope IDs.
    """
    if type(samples) not in (list, tuple) or len(samples) > MAX_SAMPLES:
        raise ValueError("invalid capacity sample batch")

    previous = {}
    pairs = []
    rises = {"capacity_only": 0, "use_only": 0, "mixed": 0}
    baselines = unavailable = 0
    for index, row in enumerate(samples):
        scope = _validated_scope(row)
        # Retain even an unavailable window for ordering, never as a baseline.
        prior = previous.get(scope)
        previous[scope] = index
        before = samples[prior] if prior is not None else None
        if before is not None and row.start_utc_ms < before.end_utc_ms:
            raise ValueError("capacity windows must be ordered and nonoverlapping")
        if not row.available:
            unavailable += 1
        elif (before is None or not before.available or before.run_id != row.run_id
              or before.end_utc_ms != row.start_utc_ms):
            baselines += 1
        else:
            pair = _compare(before, row)
            pairs.append({"from_index": prior, "to_index": index, **pair})
            if pair["utilization"] == "rising":
                rises[pair["movement"]] += 1

    return {
        "pairs": pairs,
        "rise_counts": rises,
        "baseline_count": baselines,
        "unavailable_count": unavailable,
    }
