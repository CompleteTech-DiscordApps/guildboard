"""Offline disk runway estimates from ordered synthetic observations."""


def _integer(value, field, minimum=0):
    if type(value) is not int or value < minimum:
        raise ValueError(f"{field} must be an integer >= {minimum}")
    return value


def _text(value, field):
    if type(value) is not str or not value:
        raise ValueError(f"{field} must be a nonempty string")
    return value


def _estimate(remaining_bytes, consumed_bytes, elapsed_ns):
    """Return an exact rational number of nanoseconds, or None without growth."""
    if consumed_bytes <= 0 or elapsed_ns <= 0:
        return None
    return {
        "numerator": remaining_bytes * elapsed_ns,
        "denominator": consumed_bytes,
    }


def estimate_disk_runway(
    observations, *, reserve_bytes, recent_horizon_ns, sustained_horizon_ns,
    max_gap_ns,
):
    """Estimate time until usable space reaches a supplied reserve.

    Observations are closed dictionaries with mount_id, timestamp_ns, used_bytes
    and usable_bytes. A pair is comparable only when its mount is unchanged,
    its combined capacity is unchanged, its timestamp increases, and the gap is
    at most max_gap_ns. Capacity changes are recorded separately and break the
    projection chain. The recent estimate uses the latest positive comparable
    interval ending within recent_horizon_ns. The sustained estimate sums only
    positive intervals in the final contiguous comparable chain within its
    horizon, divided by that chain's elapsed time. Reclamation never counts as
    consumption. Projections are exact rational nanoseconds.
    """
    reserve = _integer(reserve_bytes, "reserve_bytes")
    recent_horizon = _integer(recent_horizon_ns, "recent_horizon_ns", 1)
    sustained_horizon = _integer(sustained_horizon_ns, "sustained_horizon_ns", 1)
    max_gap = _integer(max_gap_ns, "max_gap_ns", 1)
    if type(observations) not in (list, tuple):
        raise ValueError("observations must be a list or tuple")

    rows = []
    previous_timestamp = None
    for row in observations:
        if type(row) is not dict or set(row) != {
            "mount_id", "timestamp_ns", "used_bytes", "usable_bytes"
        }:
            raise ValueError("each observation must match the closed schema")
        mount = _text(row["mount_id"], "mount_id")
        timestamp = _integer(row["timestamp_ns"], "timestamp_ns")
        used = _integer(row["used_bytes"], "used_bytes")
        usable = _integer(row["usable_bytes"], "usable_bytes")
        if previous_timestamp is not None and timestamp <= previous_timestamp:
            raise ValueError("timestamps must be strictly increasing")
        previous_timestamp = timestamp
        rows.append({"mount_id": mount, "timestamp_ns": timestamp,
                     "used_bytes": used, "usable_bytes": usable,
                     "capacity_bytes": used + usable})

    if not rows:
        return {"status": "insufficient_data", "usable_bytes": None,
                "reserve_bytes": reserve, "recent": None, "sustained": None,
                "sample_horizons_ns": {"recent": recent_horizon,
                                       "sustained": sustained_horizon},
                "capacity_changes": 0}
    current = rows[-1]
    base = {"usable_bytes": current["usable_bytes"], "reserve_bytes": reserve}
    if current["usable_bytes"] <= reserve:
        return {"status": "already_exhausted", **base, "recent": None,
                "sustained": None,
                "sample_horizons_ns": {"recent": recent_horizon,
                                       "sustained": sustained_horizon},
                "capacity_changes": sum(a["capacity_bytes"] != b["capacity_bytes"]
                                         for a, b in zip(rows, rows[1:]))}

    intervals = []
    capacity_changes = 0
    for before, after in zip(rows, rows[1:]):
        gap = after["timestamp_ns"] - before["timestamp_ns"]
        same_mount = before["mount_id"] == after["mount_id"]
        same_capacity = before["capacity_bytes"] == after["capacity_bytes"]
        if not same_capacity:
            capacity_changes += 1
        intervals.append({
            "start_ns": before["timestamp_ns"],
            "end_ns": after["timestamp_ns"],
            "used_delta_bytes": after["used_bytes"] - before["used_bytes"],
            "valid": same_mount and same_capacity and gap <= max_gap,
            "positive": same_mount and same_capacity and gap <= max_gap
                        and after["used_bytes"] > before["used_bytes"],
        })

    now = current["timestamp_ns"]
    chain = []
    for interval in reversed(intervals):
        if not interval["valid"] or now - interval["start_ns"] > max(
            recent_horizon, sustained_horizon
        ):
            break
        chain.append(interval)
    chain.reverse()
    recent_candidates = [i for i in chain if i["positive"]
                         and now - i["end_ns"] <= recent_horizon]
    recent = None
    if recent_candidates:
        interval = recent_candidates[-1]
        recent = _estimate(current["usable_bytes"] - reserve,
                           interval["used_delta_bytes"],
                           interval["end_ns"] - interval["start_ns"])

    # Only the final comparable chain can represent the current capacity.
    sustained_chain = [i for i in chain
                       if now - i["start_ns"] <= sustained_horizon]
    positives = [i for i in sustained_chain if i["positive"]]
    sustained = None
    if positives:
        sustained = _estimate(
            current["usable_bytes"] - reserve,
            sum(i["used_delta_bytes"] for i in positives),
            sustained_chain[-1]["end_ns"] - sustained_chain[0]["start_ns"],
        )
    status = "projected" if recent is not None or sustained is not None else (
        "no_observed_growth" if sustained_chain or chain
        else "insufficient_data"
    )
    return {"status": status, **base, "recent": recent, "sustained": sustained,
            "sample_horizons_ns": {"recent": recent_horizon,
                                   "sustained": sustained_horizon},
            "capacity_changes": capacity_changes}
