"""Reconcile bounded synthetic queue depth samples with local event ledgers."""

from collections import defaultdict
from bisect import bisect_right


MAX_GENERATIONS = 10_000
MAX_EVENTS = 100_000
MAX_SAMPLES = 10_000
MAX_ID_LENGTH = 128
_KINDS = {"admit", "complete", "cancel", "reject"}
_DEPARTURES = {"complete", "cancel"}


def _identifier(value):
    return type(value) is str and 0 < len(value) <= MAX_ID_LENGTH


def _integer(value, minimum=0):
    return type(value) is int and value >= minimum


def _position(row, *, sample=False):
    queue = row.get("queue")
    generation = row.get("generation")
    timestamp = row.get("timestamp")
    if not _identifier(queue) or not _identifier(generation) or not _integer(timestamp):
        raise ValueError("invalid queue position")
    if sample:
        through = row.get("through")
        depth = row.get("depth")
        if not _integer(through, -1) or not _integer(depth):
            raise ValueError("invalid queue sample")
        return queue, generation, timestamp, through, depth
    sequence = row.get("sequence")
    kind = row.get("kind")
    if not _integer(sequence) or type(kind) is not str or kind not in _KINDS:
        raise ValueError("invalid queue event")
    return queue, generation, timestamp, sequence, kind


def reconcile(generations, events, samples):
    """Return aggregate depth accounting for each explicitly declared generation.

    Event sequence numbers are local to a (queue, generation) pair, begin at
    ``first_sequence``, and define order when timestamps tie. An event gap makes
    cuts at or after that gap incomplete. A restart is represented by a new
    generation with its own explicit opening depth; outstanding work therefore
    carries forward only when the caller records it in that opening depth.
    """
    if not isinstance(generations, (list, tuple)) or len(generations) > MAX_GENERATIONS:
        raise ValueError("invalid generation inventory")
    if not isinstance(events, (list, tuple)) or len(events) > MAX_EVENTS:
        raise ValueError("invalid event inventory")
    if not isinstance(samples, (list, tuple)) or len(samples) > MAX_SAMPLES:
        raise ValueError("invalid sample inventory")

    specs = {}
    seen_queue = set()
    ordered_specs = []
    for row in generations:
        if not isinstance(row, dict):
            raise ValueError("invalid generation")
        queue, generation = row.get("queue"), row.get("generation")
        opening, capacity = row.get("opening_depth"), row.get("capacity")
        first = row.get("first_sequence", 0)
        if (not _identifier(queue) or not _identifier(generation)
                or not _integer(opening) or not _integer(capacity)
                or not _integer(first)):
            raise ValueError("invalid generation bounds")
        key = (queue, generation)
        if key in specs:
            raise ValueError("duplicate generation")
        specs[key] = (opening, capacity, first)
        ordered_specs.append(key)

    event_groups = defaultdict(list)
    for row in events:
        if not isinstance(row, dict):
            raise ValueError("invalid event")
        queue, generation, timestamp, sequence, kind = _position(row)
        key = (queue, generation)
        if key not in specs:
            raise ValueError("event has no declared generation")
        event_groups[key].append((sequence, timestamp, kind))

    sample_groups = defaultdict(list)
    for row in samples:
        if not isinstance(row, dict):
            raise ValueError("invalid sample")
        queue, generation, timestamp, through, depth = _position(row, sample=True)
        key = (queue, generation)
        if key not in specs:
            raise ValueError("sample has no declared generation")
        sample_groups[key].append((through, timestamp, depth))

    results = []
    previous_generation = set()
    for key in ordered_specs:
        queue, generation = key
        opening, capacity, first = specs[key]
        ledger = sorted(event_groups[key])
        if any(left[0] == right[0] for left, right in zip(ledger, ledger[1:])):
            raise ValueError("duplicate event sequence")
        if any(left[1] > right[1] for left, right in zip(ledger, ledger[1:])):
            raise ValueError("event timestamps contradict sequence order")

        cuts = sorted(sample_groups[key])
        if any(left[0] == right[0] for left, right in zip(cuts, cuts[1:])):
            raise ValueError("duplicate sample cut")
        event_sequences = [sequence for sequence, _timestamp, _kind in ledger]
        for through, timestamp, _depth in cuts:
            included = bisect_right(event_sequences, through)
            if included and ledger[included - 1][1] > timestamp:
                raise ValueError("sample timestamp precedes its event cut")
        if cuts and cuts[-1][0] >= first and ledger and cuts[-1][0] > ledger[-1][0]:
            # The missing suffix is reported below; do not invent its events.
            pass

        depth = opening
        max_depth = depth
        negative_depth = False
        overflow = depth > capacity
        counts = {"admissions": 0, "completions": 0, "cancellations": 0, "rejections": 0}
        missing_events = False
        sample_matches = []
        event_index = 0
        expected_sequence = first
        for through, _timestamp, observed in cuts:
            while event_index < len(ledger) and ledger[event_index][0] <= through:
                sequence, _event_time, kind = ledger[event_index]
                if sequence != expected_sequence:
                    missing_events = True
                expected_sequence = sequence + 1
                if kind == "admit":
                    counts["admissions"] += 1
                    depth += 1
                elif kind == "complete":
                    counts["completions"] += 1
                    depth -= 1
                elif kind == "cancel":
                    counts["cancellations"] += 1
                    depth -= 1
                else:
                    counts["rejections"] += 1
                if depth < 0:
                    negative_depth = True
                max_depth = max(max_depth, depth)
                overflow = overflow or depth > capacity
                event_index += 1
            if through >= first and expected_sequence <= through:
                missing_events = True
            sample_matches.append(None if missing_events else observed == depth)

        # Continue the replay through events after the last sample so the
        # aggregate final depth and extrema cover the complete available ledger.
        while event_index < len(ledger):
            sequence, _event_time, kind = ledger[event_index]
            if sequence != expected_sequence:
                missing_events = True
            expected_sequence = sequence + 1
            if kind == "admit":
                counts["admissions"] += 1
                depth += 1
            elif kind == "complete":
                counts["completions"] += 1
                depth -= 1
            elif kind == "cancel":
                counts["cancellations"] += 1
                depth -= 1
            else:
                counts["rejections"] += 1
            negative_depth = negative_depth or depth < 0
            max_depth = max(max_depth, depth)
            overflow = overflow or depth > capacity
            event_index += 1

        if not cuts and ledger and ledger[0][0] != first:
            missing_events = True
        matches = None if missing_events or not sample_matches else all(value is True for value in sample_matches)
        status = "incomplete" if missing_events else "mismatch" if matches is False else "balanced"
        results.append({
            "queue": queue,
            "generation": generation,
            "status": status,
            "counter_reset": queue in previous_generation,
            "counts": counts,
            "final_depth": depth,
            "max_depth": max_depth,
            "negative_depth": negative_depth,
            "transient_overflow": overflow,
            "missing_events": missing_events,
            "sample_matches": matches,
        })
        previous_generation.add(queue)
    return results
