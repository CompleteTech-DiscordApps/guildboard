"""Synthetic persistent-storage growth worksheet for GB-T11.02.02.T1.

All sizes and growth assumptions are integer bytes. Timestamps must include a
UTC offset; rates are returned as exact numerator/denominator byte-per-day
fractions so no rounding affects the worksheet. Component growth is the net
change between the first and last reading, not a retention or forecasting
policy. Backup workspace is reported separately and is excluded from
persistent used-byte reconciliation. Unattributed movement is the change in
total used bytes minus the changes in SQL, logs, snapshots and private assets.

The 70% disk investigation level is shown only as a candidate borrowed from
GB-T11.S1. It is not an accepted alert, a provider capacity claim, or a host
recommendation. The caller's constant bytes-per-day assumption is used only
for a simple remaining-headroom estimate; no compounding or capacity growth is
assumed.
"""

from datetime import datetime, timezone


PERSISTENT_COMPONENTS = ("sql", "logs", "snapshots", "private_assets")
TRANSIENT_COMPONENTS = ("backup_workspace",)
ALL_COMPONENTS = PERSISTENT_COMPONENTS + TRANSIENT_COMPONENTS
SECONDS_PER_DAY = 86_400
T11_DISK_LEVEL_PERCENT_CANDIDATE = 70


def _bytes(value, label, *, optional=False):
    if value is None and optional:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{label} must be a nonnegative integer byte count")
    return value


def _timestamp(value):
    if not isinstance(value, str):
        raise ValueError("timestamp must be an ISO 8601 string with a UTC offset")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("timestamp must be an ISO 8601 string with a UTC offset") from exc
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("timestamp must include a UTC offset")
    return parsed.astimezone(timezone.utc)


def _rate(delta_bytes, elapsed_microseconds):
    return {
        "numerator": delta_bytes * SECONDS_PER_DAY * 1_000_000,
        "denominator": elapsed_microseconds,
        "unit": "bytes/day",
    }


def plan_storage(observations, growth_assumption_bytes_per_day):
    """Reconcile observations and estimate headroom under a fixed growth rate.

    Each observation has timestamp, used_bytes, usable_bytes, and a components
    mapping. Every known component is a nonnegative integer or None. Missing
    component readings are retained as unknown; affected net deltas and
    unattributed movement are returned as None rather than bridged over.
    Backup workspace is reported but excluded from persistent reconciliation.
    """
    if (isinstance(growth_assumption_bytes_per_day, bool)
            or not isinstance(growth_assumption_bytes_per_day, int)
            or growth_assumption_bytes_per_day < 0):
        raise ValueError("growth assumption must be a nonnegative integer bytes/day")
    if not isinstance(observations, (list, tuple)) or len(observations) < 2:
        raise ValueError("at least two observations are required")

    rows = []
    for index, observation in enumerate(observations):
        if not isinstance(observation, dict):
            raise ValueError(f"observation {index} must be a mapping")
        stamp = _timestamp(observation.get("timestamp"))
        used = _bytes(observation.get("used_bytes"), f"observation {index} used_bytes")
        usable = _bytes(observation.get("usable_bytes"), f"observation {index} usable_bytes")
        components = observation.get("components")
        if not isinstance(components, dict) or set(components) != set(ALL_COMPONENTS):
            raise ValueError("components must contain exactly the four persistent components and backup_workspace")
        values = {
            name: _bytes(components[name], f"observation {index} {name}", optional=True)
            for name in ALL_COMPONENTS
        }
        if rows and stamp <= rows[-1]["timestamp"]:
            raise ValueError("timestamps must be strictly increasing")
        rows.append({"timestamp": stamp, "used_bytes": used, "usable_bytes": usable,
                     "components": values})

    first, latest = rows[0], rows[-1]
    duration = latest["timestamp"] - first["timestamp"]
    elapsed_microseconds = ((duration.days * 86_400 + duration.seconds) * 1_000_000
                            + duration.microseconds)
    if elapsed_microseconds <= 0:
        raise ValueError("observation span must be positive")

    component_summary = {}
    for name in ALL_COMPONENTS:
        values = [row["components"][name] for row in rows]
        if any(value is None for value in values):
            component_summary[name] = {"start_bytes": values[0], "end_bytes": values[-1],
                                       "delta_bytes": None, "growth_rate": None,
                                       "missing_samples": sum(value is None for value in values)}
        else:
            delta = values[-1] - values[0]
            component_summary[name] = {"start_bytes": values[0], "end_bytes": values[-1],
                                       "delta_bytes": delta, "growth_rate": _rate(delta, elapsed_microseconds),
                                       "missing_samples": 0}

    intervals = []
    for before, after in zip(rows, rows[1:]):
        used_delta = after["used_bytes"] - before["used_bytes"]
        usable_delta = after["usable_bytes"] - before["usable_bytes"]
        component_deltas = {
            name: (None if before["components"][name] is None or after["components"][name] is None
                   else after["components"][name] - before["components"][name])
            for name in ALL_COMPONENTS
        }
        known = [component_deltas[name] for name in PERSISTENT_COMPONENTS]
        unattributed = None if any(delta is None for delta in known) else used_delta - sum(known)
        intervals.append({"from": before["timestamp"].isoformat(),
                          "to": after["timestamp"].isoformat(),
                          "used_delta_bytes": used_delta,
                          "usable_capacity_delta_bytes": usable_delta,
                          "component_delta_bytes": component_deltas,
                          "unattributed_delta_bytes": unattributed})

    persistent_deltas = [component_summary[name]["delta_bytes"] for name in PERSISTENT_COMPONENTS]
    unattributed_total = (None if any(delta is None for delta in persistent_deltas)
                          else latest["used_bytes"] - first["used_bytes"] - sum(persistent_deltas))
    first_components = [first["components"][name] for name in PERSISTENT_COMPONENTS]
    latest_components = [latest["components"][name] for name in PERSISTENT_COMPONENTS]
    unattributed_start = (None if any(value is None for value in first_components)
                          else first["used_bytes"] - sum(first_components))
    unattributed_end = (None if any(value is None for value in latest_components)
                        else latest["used_bytes"] - sum(latest_components))
    headroom = latest["usable_bytes"] - latest["used_bytes"]
    exceeded = headroom < 0
    days_remaining = (None if growth_assumption_bytes_per_day == 0
                      else max(0, headroom) // growth_assumption_bytes_per_day)
    level_candidate = None if latest["usable_bytes"] == 0 else (
        latest["used_bytes"] * 100 >= latest["usable_bytes"] * T11_DISK_LEVEL_PERCENT_CANDIDATE
    )

    return {
        "evidence_level": "synthetic storage observation worksheet; not a host measurement",
        "observation_count": len(rows),
        "period": {"start": first["timestamp"].isoformat(),
                   "end": latest["timestamp"].isoformat(),
                   "elapsed_microseconds": elapsed_microseconds},
        "components": component_summary,
        "intervals": intervals,
        "persistent_used_delta_bytes": latest["used_bytes"] - first["used_bytes"],
        "unattributed_persistent_delta_bytes": unattributed_total,
        "unattributed_persistent_used_bytes": {"start": unattributed_start, "end": unattributed_end},
        "backup_workspace_included_in_persistent_reconciliation": False,
        "latest": {"used_bytes": latest["used_bytes"], "usable_bytes": latest["usable_bytes"],
                   "headroom_bytes": headroom, "capacity_exceeded": exceeded},
        "estimate": {"growth_assumption_bytes_per_day": growth_assumption_bytes_per_day,
                     "whole_days_to_headroom_at_assumption": days_remaining,
                     "assumption": "constant positive bytes/day; zero means no finite estimate"},
        "t11_disk_investigation_level": {
            "percent": T11_DISK_LEVEL_PERCENT_CANDIDATE,
            "evidence_label": "candidate only",
            "at_or_above_candidate": level_candidate,
        },
    }
