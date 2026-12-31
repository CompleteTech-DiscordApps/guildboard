"""Reconcile synthetic T11 recovery-age gauges with independent point evidence.

This fixture evaluator has no clock, I/O, alert, selection, or emission behavior.
Inputs are caller-owned synthetic samples and ordered verification events.
"""
from datetime import datetime, timezone
from numbers import Real


def _time(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        return None
    return parsed.astimezone(timezone.utc)


def _valid_scope(value):
    return isinstance(value, str) and bool(value) and len(value) <= 128


def reconcile_recovery_age_samples(samples, events):
    """Return one privacy-safe reconciliation result per sample.

    Sample fields: ``sample_utc``, ``deployment``, ``profile``, ``value_ms`` and
    optional ``coverage`` (defaults to ``"complete"``). Events are an ordered
    sequence of records with ``kind`` (``verified`` or ``invalidated``),
    ``event_utc``, ``deployment``, ``profile``, ``job``, ``point_id`` and, for
    verified events, ``cut_utc``. Input order breaks ties at coincident event
    times. A later verification of the same point restores its eligibility.

    Results deliberately omit deployment, profile, job, and point identifiers.
    ``status`` is ``missing_support`` if no known, live cut supports a sample;
    ``contradictory`` if a supported cut's computed age differs from the gauge;
    ``unknown_coverage`` if evidence is marked incomplete or malformed; else
    ``consistent``. Each result includes only ``status``, ``expected_age_ms``
    (or None), and a fixed ``reason``.
    """
    if not isinstance(samples, (list, tuple)) or not isinstance(events, (list, tuple)):
        return []
    parsed_events = []
    malformed_events = False
    scoped_malformed_events = []
    for ordinal, event in enumerate(events):
        if not isinstance(event, dict):
            malformed_events = True
            continue
        when = _time(event.get("event_utc"))
        deployment, profile = event.get("deployment"), event.get("profile")
        if (when is None or not _valid_scope(deployment) or
                not _valid_scope(profile)):
            malformed_events = True
            continue
        kind = event.get("kind")
        cut = _time(event.get("cut_utc")) if kind == "verified" else None
        if (not _valid_scope(event.get("job")) or not _valid_scope(event.get("point_id")) or
                kind not in ("verified", "invalidated") or
                (kind == "verified" and cut is None)):
            scoped_malformed_events.append((when, deployment, profile))
            continue
        # An impossible future cut is ineligible evidence, not uncertainty about
        # otherwise valid coverage for later samples.
        if kind == "verified" and cut > when:
            continue
        parsed_events.append((when, ordinal, event, cut))
    parsed_events.sort(key=lambda item: (item[0], item[1]))

    results = []
    for sample in samples:
        if not isinstance(sample, dict):
            results.append({"status": "unknown_coverage", "expected_age_ms": None, "reason": "invalid_sample"})
            continue
        at = _time(sample.get("sample_utc"))
        dep, profile = sample.get("deployment"), sample.get("profile")
        value = sample.get("value_ms")
        try:
            integer_value = int(value)
            valid_value = (not isinstance(value, bool) and isinstance(value, Real) and
                           integer_value >= 0 and value == integer_value)
        except (OverflowError, TypeError, ValueError):
            valid_value = False
            integer_value = None
        if (at is None or not _valid_scope(dep) or not _valid_scope(profile) or
                not valid_value):
            results.append({"status": "unknown_coverage", "expected_age_ms": None, "reason": "invalid_sample"})
            continue
        if sample.get("coverage", "complete") != "complete":
            results.append({"status": "unknown_coverage", "expected_age_ms": None, "reason": "incomplete_evidence"})
            continue
        if malformed_events or any(
                when <= at and event_dep == dep and event_profile == profile
                for when, event_dep, event_profile in scoped_malformed_events):
            results.append({"status": "unknown_coverage", "expected_age_ms": None, "reason": "malformed_evidence"})
            continue
        live = {}
        for when, ordinal, event, cut in parsed_events:
            if when > at:
                continue
            if event["deployment"] != dep or event["profile"] != profile:
                continue
            point = event["point_id"]
            if event["kind"] == "invalidated":
                live.pop(point, None)
            elif cut <= at:
                live[point] = cut
        if not live:
            results.append({"status": "missing_support", "expected_age_ms": None, "reason": "no_verified_recoverable_cut"})
            continue
        # Recovery age belongs to the newest recoverable cut, independent of
        # backup job order, verification delay, or event order among old cuts.
        newest_cut = max(live.values())
        elapsed = at - newest_cut
        age_ms = (elapsed.days * 86_400 + elapsed.seconds) * 1_000 + elapsed.microseconds // 1_000
        status = "consistent" if integer_value == age_ms else "contradictory"
        results.append({"status": status, "expected_age_ms": age_ms,
                        "reason": "value_matches_recoverable_cut" if status == "consistent" else "value_differs_from_recoverable_cut"})
    return results
