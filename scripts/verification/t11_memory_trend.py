"""Offline paired resident-memory trend diagnostics for synthetic samples."""

from collections import defaultdict


def _integer(value, field, minimum=0):
    if type(value) is not int or value < minimum:
        raise ValueError(f"{field} must be an integer >= {minimum}")
    return value


def _text(value, field):
    if type(value) is not str or not value:
        raise ValueError(f"{field} must be a nonempty string")
    return value


def analyze_memory_trend(samples, *, sampling_tolerance_ns, expected_cycle_range=None):
    """Compare same-point samples in adjacent caller-marked cycles.

    Each sample is a mapping with process, cohort, cycle, point, cycle_start_ns,
    timestamp_ns, resident_bytes and allocatable_bytes. Samples are paired only
    within a process/cohort/point and adjacent cycle numbers. A pair is
    incomparable when the within-cycle sample offsets differ by more than the
    supplied tolerance. Duplicate samples in a cycle are ambiguous; absent
    cycles or points are missing. When expected_cycle_range is supplied, it is
    an inclusive (first_cycle, last_cycle) pair used to account for cycles
    missing from every point. Otherwise, the cycle universe is the union of
    cycles observed for the process/cohort. No later sample is substituted.
    """
    tolerance = _integer(sampling_tolerance_ns, "sampling_tolerance_ns")
    if expected_cycle_range is not None:
        if type(expected_cycle_range) not in (tuple, list) or len(expected_cycle_range) != 2:
            raise ValueError("expected_cycle_range must be a two-item inclusive range")
        first_cycle = _integer(expected_cycle_range[0], "expected_cycle_range start")
        last_cycle = _integer(expected_cycle_range[1], "expected_cycle_range end")
        if last_cycle < first_cycle:
            raise ValueError("expected_cycle_range end must not precede its start")
    else:
        first_cycle = last_cycle = None
    if type(samples) not in (list, tuple):
        raise ValueError("samples must be a list or tuple")

    grouped = defaultdict(lambda: defaultdict(list))
    for sample in samples:
        if type(sample) is not dict:
            raise ValueError("each sample must be a plain dictionary")
        required = {
            "process", "cohort", "cycle", "point", "cycle_start_ns",
            "timestamp_ns", "resident_bytes", "allocatable_bytes",
        }
        if set(sample) != required:
            raise ValueError("sample fields must match the closed schema")
        process = _text(sample["process"], "process")
        cohort = _text(sample["cohort"], "cohort")
        point = _text(sample["point"], "point")
        cycle = _integer(sample["cycle"], "cycle")
        if expected_cycle_range is not None and not first_cycle <= cycle <= last_cycle:
            raise ValueError("sample cycle must fall within expected_cycle_range")
        start = _integer(sample["cycle_start_ns"], "cycle_start_ns")
        timestamp = _integer(sample["timestamp_ns"], "timestamp_ns")
        resident = _integer(sample["resident_bytes"], "resident_bytes")
        allocatable = _integer(sample["allocatable_bytes"], "allocatable_bytes")
        if timestamp < start:
            raise ValueError("timestamp_ns must not precede cycle_start_ns")
        normalized = {
            "offset_ns": timestamp - start,
            "resident_bytes": resident,
            "allocatable_bytes": allocatable,
        }
        grouped[(process, cohort, point)][cycle].append(normalized)

    pairs = []
    missing = ambiguous = incomparable = 0
    cohorts = defaultdict(dict)
    for (process, cohort, point), cycles in grouped.items():
        cohorts[(process, cohort)][point] = cycles
    for (process, cohort), points in sorted(cohorts.items()):
        if expected_cycle_range is None:
            observed = {cycle for cycles in points.values() for cycle in cycles}
            if not observed:
                continue
            range_start, range_end = min(observed), max(observed)
        else:
            range_start, range_end = first_cycle, last_cycle
        for point, cycles in sorted(points.items()):
            for before_cycle in range(range_start, range_end):
                after_cycle = before_cycle + 1
                before = cycles.get(before_cycle, [])
                after = cycles.get(after_cycle, [])
                if not before or not after:
                    missing += 1
                    continue
                common = {
                    "process": process,
                    "cohort": cohort,
                    "point": point,
                    "from_cycle": before_cycle,
                    "to_cycle": after_cycle,
                }
                if len(before) != 1 or len(after) != 1:
                    ambiguous += 1
                    continue
                before, after = before[0], after[0]
                if abs(before["offset_ns"] - after["offset_ns"]) > tolerance:
                    incomparable += 1
                    continue
                pairs.append({
                    **common,
                    "resident_delta_bytes": after["resident_bytes"] - before["resident_bytes"],
                    "allocatable_delta_bytes": after["allocatable_bytes"] - before["allocatable_bytes"],
                })

    return {
        "pairs": pairs,
        "paired_count": len(pairs),
        "missing_pairs": missing,
        "ambiguous_pairs": ambiguous,
        "incomparable_pairs": incomparable,
        "worst_increase_bytes": (
            max(0, max(pair["resident_delta_bytes"] for pair in pairs)) if pairs else None
        ),
    }
