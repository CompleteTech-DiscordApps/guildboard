"""Offline, synthetic comparison of immediate and dwell-based alert changes.

Inputs are caller supplied. Ratios and thresholds are compared as exact
fractions. Unknown observations break dwell coverage and never clear an alert.
This module defines no operational thresholds or sampling cadence.
"""

from collections.abc import Mapping
from fractions import Fraction


MAX_OBSERVATIONS = 100_000


def _threshold(value):
    if isinstance(value, bool):
        raise ValueError("invalid watermark")
    if isinstance(value, int):
        result = Fraction(value, 1)
    elif isinstance(value, Fraction):
        result = value
    else:
        raise ValueError("watermarks must be integers or exact fractions")
    if result < 0 or result > 1:
        raise ValueError("watermark outside [0, 1]")
    return result


def evaluate_t11_saturation_hysteresis_v1(
        observations, high_watermark, low_watermark,
        high_dwell_ms, low_dwell_ms):
    """Compare immediate crossings with sustained transitions.

    Each observation is a mapping with ``timestamp_ms``, ``usage`` and
    ``capacity``. An explicit gap is ``{"timestamp_ms": t, "gap": True}``.
    A zero capacity is an unknown observation. Timestamps must be strictly
    increasing across both samples and gaps. Dwell is measured from the first
    qualifying valid sample using elapsed timestamp time, not sample count.

    Unknown observations reset pending dwell but preserve the current sustained
    alert state. A pending trailing dwell is returned as incomplete evidence.
    """
    high = _threshold(high_watermark)
    low = _threshold(low_watermark)
    if low >= high:
        raise ValueError("low watermark must be below high watermark")
    if (type(high_dwell_ms) is not int or high_dwell_ms < 0
            or type(low_dwell_ms) is not int or low_dwell_ms < 0):
        raise ValueError("dwell intervals must be nonnegative integers")
    if not isinstance(observations, (list, tuple)) or len(observations) > MAX_OBSERVATIONS:
        raise ValueError("invalid observation stream")

    immediate_alert = False
    sustained_alert = False
    last_timestamp = None
    pending_since = None
    pending_target = None
    immediate_transitions = []
    sustained_transitions = []
    unknown_observations = 0
    unknown_intervals = []
    valid_observations = 0

    for row in observations:
        if not isinstance(row, Mapping):
            raise ValueError("invalid observation")
        timestamp = row.get("timestamp_ms")
        if type(timestamp) is not int or timestamp < 0:
            raise ValueError("invalid timestamp")
        if last_timestamp is not None and timestamp <= last_timestamp:
            raise ValueError("timestamps must be strictly increasing")

        is_gap = row.get("gap") is True
        if is_gap:
            if set(row) != {"timestamp_ms", "gap"}:
                raise ValueError("invalid gap record")
            unknown_observations += 1
            unknown_intervals.append({"start_ms": last_timestamp,
                                      "end_ms": timestamp,
                                      "reason": "explicit_gap"})
            pending_since = None
            pending_target = None
            last_timestamp = timestamp
            continue

        if set(row) != {"timestamp_ms", "usage", "capacity"}:
            raise ValueError("invalid sample record")
        usage = row["usage"]
        capacity = row["capacity"]
        if type(usage) is not int or usage < 0 or type(capacity) is not int:
            raise ValueError("invalid usage or capacity")
        if capacity <= 0:
            unknown_observations += 1
            unknown_intervals.append({"start_ms": last_timestamp,
                                      "end_ms": timestamp,
                                      "reason": "invalid_denominator"})
            pending_since = None
            pending_target = None
            last_timestamp = timestamp
            continue

        valid_observations += 1
        # Cross multiplication keeps the boundary comparison exact.
        above_high = usage * high.denominator >= capacity * high.numerator
        below_low = usage * low.denominator <= capacity * low.numerator
        immediate_target = True if above_high else False if below_low else None
        if immediate_target is not None and immediate_target != immediate_alert:
            immediate_alert = immediate_target
            immediate_transitions.append({"timestamp_ms": timestamp,
                                          "alert": immediate_alert})

        dwell_target = (True if not sustained_alert and above_high else
                        False if sustained_alert and below_low else None)
        if dwell_target is None:
            pending_since = None
            pending_target = None
        else:
            if dwell_target != pending_target:
                pending_target = dwell_target
                pending_since = timestamp
            required = high_dwell_ms if dwell_target else low_dwell_ms
            if timestamp - pending_since >= required:
                sustained_alert = dwell_target
                sustained_transitions.append({"timestamp_ms": timestamp,
                                              "alert": sustained_alert})
                pending_since = None
                pending_target = None
        last_timestamp = timestamp

    incomplete = None
    if pending_since is not None:
        required = high_dwell_ms if pending_target else low_dwell_ms
        elapsed = last_timestamp - pending_since
        incomplete = {"target_alert": pending_target,
                      "started_ms": pending_since,
                      "last_observed_ms": last_timestamp,
                      "elapsed_ms": elapsed,
                      "required_ms": required,
                      "remaining_ms": max(0, required - elapsed)}

    return {
        "evidence": "synthetic",
        "valid_observations": valid_observations,
        "unknown_observations": unknown_observations,
        "unknown_intervals": unknown_intervals,
        "immediate_alert": immediate_alert,
        "sustained_alert": sustained_alert,
        "immediate_transition_count": len(immediate_transitions),
        "sustained_transition_count": len(sustained_transitions),
        "immediate_transitions": immediate_transitions,
        "sustained_transitions": sustained_transitions,
        "trailing_incomplete_dwell": incomplete,
    }
