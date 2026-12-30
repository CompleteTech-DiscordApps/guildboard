"""Offline paired idle-trace worksheet for GB-T12.04.01.V1.

This module analyzes synthetic or locally supplied traces. It does not connect to
Discord, a proxy, or a server and cannot establish production network behavior.
"""
from __future__ import annotations

import json
import sys
from dataclasses import dataclass
from pathlib import Path


SIDES = ("direct", "discord_path")
KINDS = ("upgrade", "heartbeat", "disconnect", "resume")
MAX_OBSERVATIONS = 256
MAX_EVENTS = 256


@dataclass(frozen=True)
class Event:
    kind: str
    at_ms: int
    successful: bool = False
    authorized: bool = False
    current_state: bool = False


@dataclass(frozen=True)
class Observation:
    run_id: str
    side: str
    client: str
    build: str
    deployment: str
    events: tuple[Event, ...]
    captured_until_ms: int
    capture_complete: bool = True


def _valid_label(value):
    return type(value) is str and 0 < len(value) <= 128


def _validate(observation):
    if type(observation) is not Observation:
        return "invalid_observation"
    if (not all(_valid_label(v) for v in (observation.run_id, observation.client,
                                           observation.build, observation.deployment))
            or observation.side not in SIDES
            or type(observation.captured_until_ms) is not int
            or observation.captured_until_ms < 0
            or type(observation.capture_complete) is not bool
            or type(observation.events) is not tuple
            or len(observation.events) > MAX_EVENTS
            or any(type(event) is not Event for event in observation.events)):
        return "invalid_observation"
    prior = 0
    for event in observation.events:
        if (event.kind not in KINDS or type(event.at_ms) is not int
                or event.at_ms < prior or event.at_ms > observation.captured_until_ms
                or any(type(flag) is not bool for flag in
                       (event.successful, event.authorized, event.current_state))):
            return "invalid_event_trace"
        prior = event.at_ms
    return None


def _summarize(observation, threshold_ms):
    if (type(threshold_ms) is not int or threshold_ms <= 0
            or threshold_ms > 3_600_000):
        return {"status": "invalid_threshold"}
    problem = _validate(observation)
    if problem:
        return {"status": problem}

    successful_upgrade = next((e for e in observation.events
                               if e.kind == "upgrade" and e.successful), None)
    if successful_upgrade is None:
        return {"status": "upgrade_missing", "intervals": [],
                "disconnect_seen": any(e.kind == "disconnect" for e in observation.events),
                "resume": "not_seen"}

    intervals = []
    cursor = successful_upgrade.at_ms
    resume = "not_seen"
    disconnected = False
    for event in observation.events:
        if event.at_ms < cursor or (event.kind == "upgrade" and event is successful_upgrade):
            continue
        if event.kind == "heartbeat":
            intervals.append({"start_ms": cursor, "end_ms": event.at_ms,
                              "duration_ms": event.at_ms - cursor,
                              "heartbeat_traffic": True, "silent": False})
            cursor = event.at_ms
        elif event.kind == "disconnect":
            intervals.append({"start_ms": cursor, "end_ms": event.at_ms,
                              "duration_ms": event.at_ms - cursor,
                              "heartbeat_traffic": False, "silent": True})
            disconnected = True
            cursor = event.at_ms
        elif event.kind == "resume":
            if not disconnected:
                resume = "resume_without_disconnect"
            elif not event.authorized:
                resume = "unauthorized"
            elif not event.current_state:
                resume = "authorized_without_current_state"
            else:
                resume = "authorized_with_current_state"
            cursor = event.at_ms

    if not disconnected and observation.captured_until_ms >= cursor:
        intervals.append({"start_ms": cursor, "end_ms": observation.captured_until_ms,
                          "duration_ms": observation.captured_until_ms - cursor,
                          "heartbeat_traffic": False,
                          "silent": observation.capture_complete})
    for interval in intervals:
        interval["threshold_band"] = (
            "below_60s" if interval["duration_ms"] < threshold_ms else
            "exactly_60s" if interval["duration_ms"] == threshold_ms else "above_60s")
        interval["capture_complete"] = observation.capture_complete
    covered = {band for interval in intervals
               if interval["silent"] and interval["capture_complete"]
               for band in (interval["threshold_band"],)}
    return {"status": "ok" if observation.capture_complete else "interrupted_capture",
            "successful_upgrade": True, "heartbeat_count": sum(
                e.kind == "heartbeat" for e in observation.events),
            "disconnect_seen": disconnected, "resume": resume,
            "intervals": intervals,
            "missing_idle_trials": [band for band in
                                    ("below_60s", "exactly_60s", "above_60s")
                                    if band not in covered]}


def analyze(observations, *, threshold_ms=60_000):
    """Return paired coverage, preserving run/client/build/deployment matching."""
    if type(observations) not in (list, tuple) or len(observations) > MAX_OBSERVATIONS:
        return {"evidence_class": "fixture", "status": "invalid_input", "pairs": []}
    if type(threshold_ms) is not int or not 0 < threshold_ms <= 3_600_000:
        return {"evidence_class": "fixture", "status": "invalid_input", "pairs": []}
    if any(_validate(item) for item in observations):
        return {"evidence_class": "fixture", "status": "invalid_input", "pairs": []}
    grouped = {}
    for item in observations:
        key = (item.run_id, item.client)
        grouped.setdefault(key, {}).setdefault(item.side, []).append(item)
    pairs = []
    for (run_id, client), sides in sorted(grouped.items()):
        direct = sides.get("direct", [])
        proxy = sides.get("discord_path", [])
        entry = {"run_id": run_id, "client": client}
        if len(direct) != 1 or len(proxy) != 1:
            entry.update(status="missing_or_duplicate_side",
                         missing_sides=[s for s, values in (("direct", direct),
                                                             ("discord_path", proxy)) if not values])
            pairs.append(entry)
            continue
        left, right = direct[0], proxy[0]
        mismatches = [name for name in ("build", "deployment")
                      if getattr(left, name) != getattr(right, name)]
        if mismatches:
            entry.update(status="pair_mismatch", mismatches=mismatches)
        else:
            entry.update(status="matched", build=left.build, deployment=left.deployment,
                         observations={"direct": _summarize(left, threshold_ms),
                                       "discord_path": _summarize(right, threshold_ms)})
        pairs.append(entry)
    return {"evidence_class": "fixture", "status": "ok", "threshold_ms": threshold_ms,
            "pairs": pairs}


def _from_json(value):
    events = tuple(Event(**event) for event in value["events"])
    fields = {key: value[key] for key in ("run_id", "side", "client", "build",
                                          "deployment", "captured_until_ms")}
    return Observation(**fields, events=events,
                       capture_complete=value.get("capture_complete", True))


def main(argv=None):
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        print("usage: python3 scripts/verification/t10_idle_observations.py INPUT.json", file=sys.stderr)
        return 2
    try:
        raw = Path(args[0]).read_bytes()
        if len(raw) > 1_048_576:
            raise ValueError("input too large")
        value = json.loads(raw.decode("utf-8"))
        result = analyze([_from_json(item) for item in value["observations"]])
    except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError):
        print(json.dumps({"evidence_class": "fixture", "status": "invalid_input", "pairs": []}))
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    raise SystemExit(main())
