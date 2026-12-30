#!/usr/bin/env python3
"""Audit an offline command capture against the pinned T12 candidate matrix.

This tool audits observations only. It does not schedule work, select hotspots,
or send commands to a service.
"""

import argparse
import json
import sys
from collections import Counter, defaultdict
from fractions import Fraction
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "docs/research/t12-validation-matrix.json"
CLASSES = ("modify", "create", "delete", "compound")
EVENT_KEYS = {
    "run", "board", "actor", "identity", "operation_class", "payload_bytes",
    "envelope_bytes", "elapsed_seconds", "delivery",
}
MAX_EVENTS = 250_000
MAX_LINE_BYTES = 4096


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def _fraction_text(value):
    return str(value)


def _validate_event(row, index):
    if not isinstance(row, dict) or set(row) != EVENT_KEYS:
        raise ValueError(f"event {index}: fields must be exactly {sorted(EVENT_KEYS)}")
    for field in ("run", "board", "actor", "identity"):
        if not isinstance(row[field], str) or not row[field] or len(row[field]) > 256:
            raise ValueError(f"event {index}: {field} must be a non-empty string of at most 256 characters")
    if row["operation_class"] not in CLASSES:
        raise ValueError(f"event {index}: unknown operation_class")
    for field in ("payload_bytes", "envelope_bytes", "elapsed_seconds"):
        if type(row[field]) is not int or row[field] < 0:
            raise ValueError(f"event {index}: {field} must be a non-negative integer")
    if row["delivery"] not in ("new", "retransmission"):
        raise ValueError(f"event {index}: delivery must be new or retransmission")


def _profile(profile):
    matrix = json.loads(MATRIX.read_text(encoding="utf-8"), object_pairs_hook=_unique_object)
    matches = [row for row in matrix["load_profiles"] if row["id"] == profile]
    if len(matches) != 1:
        raise ValueError(f"unknown profile: {profile}")
    return matrix, matches[0]


def _summary(events, profile, expected_mix, warmup_seconds):
    classes = Counter({name: 0 for name in CLASSES})
    payloads = Counter()
    retry_deviations = []
    new_payload = retransmission_payload = envelope = 0
    new_count = retransmission_count = 0
    originals = {}

    for event in events:
        scope = (event["run"], event["board"], event["actor"], event["identity"])
        in_warmup = event["elapsed_seconds"] < warmup_seconds
        if in_warmup:
            if event["delivery"] == "new":
                if scope in originals:
                    raise ValueError(f"duplicate new identity in scope: {scope}")
                originals[scope] = event
            continue
        if event["delivery"] == "new":
            if scope in originals:
                raise ValueError(f"duplicate new identity in scope: {scope}")
            originals[scope] = event
            new_count += 1
            classes[event["operation_class"]] += 1
            payloads[event["payload_bytes"]] += 1
            new_payload += event["payload_bytes"]
        else:
            original = originals.get(scope)
            if original is None:
                raise ValueError(f"retry has no preceding new command: {scope}")
            if original["operation_class"] != event["operation_class"]:
                raise ValueError(f"retry operation class changed in scope: {scope}")
            retransmission_count += 1
            retransmission_payload += event["payload_bytes"]
            if event["payload_bytes"] != original["payload_bytes"]:
                retry_deviations.append({
                    "run": event["run"], "board": event["board"], "actor": event["actor"],
                    "identity": event["identity"],
                    "original_payload_bytes": original["payload_bytes"],
                    "retry_payload_bytes": event["payload_bytes"],
                    "deviation_bytes": event["payload_bytes"] - original["payload_bytes"],
                })
        envelope += event["envelope_bytes"]

    deviations = {}
    observed_mix = {}
    for operation_class in CLASSES:
        share = Fraction(classes[operation_class] * 100, new_count) if new_count else None
        observed_mix[operation_class] = _fraction_text(share) if share is not None else None
        deviations[operation_class] = (
            _fraction_text(share - expected_mix[operation_class]) if share is not None else None
        )
    payload_deviations = [
        {"payload_bytes": size, "commands": count,
         "deviation_bytes_per_command": size - profile["operation_payload_bytes"]}
        for size, count in sorted(payloads.items())
        if size != profile["operation_payload_bytes"]
    ]
    return {
        "new_commands": new_count,
        "retransmissions": retransmission_count,
        "class_counts": {name: classes[name] for name in CLASSES},
        "observed_mix_percent": observed_mix,
        "mix_deviation_percentage_points": deviations,
        "new_payload_bytes": new_payload,
        "new_payload_size_counts": {str(size): count for size, count in sorted(payloads.items())},
        "payload_size_deviations": payload_deviations,
        "retransmission_payload_bytes": retransmission_payload,
        "retry_payload_deviations": retry_deviations,
        "envelope_bytes": envelope,
    }


def audit(events, *, profile, warmup_seconds=0, capture_complete=True):
    """Return exact observed mix and payload accounting for one profile capture."""
    if type(warmup_seconds) is not int or warmup_seconds < 0:
        raise ValueError("warmup_seconds must be a non-negative integer")
    if type(capture_complete) is not bool:
        raise ValueError("capture_complete must be boolean")
    matrix, profile_row = _profile(profile)
    expected_mix = {name: Fraction(matrix["workload_mix_percent"][name]) for name in CLASSES}
    if sum(expected_mix.values(), Fraction()) != 100:
        raise ValueError("pinned workload mix must total 100 percent")

    all_events = []
    warmup_excluded = 0
    for index, event in enumerate(events):
        if index >= MAX_EVENTS:
            raise ValueError(f"event limit exceeded ({MAX_EVENTS})")
        _validate_event(event, index)
        if event["elapsed_seconds"] < warmup_seconds:
            warmup_excluded += 1
        all_events.append(event)

    per_board = defaultdict(list)
    for event in all_events:
        if event["elapsed_seconds"] >= warmup_seconds:
            per_board[event["board"]].append(event)
    boards = []
    for board in sorted(per_board):
        related = [event for event in all_events if event["board"] == board]
        boards.append({"board": board, **_summary(related, profile_row, expected_mix, warmup_seconds)})
    overall = _summary(all_events, profile_row, expected_mix, warmup_seconds)
    return {
        "version": 1,
        "matrix_issue": matrix["issue"],
        "matrix_status": matrix["status"],
        "profile": profile_row["id"],
        "expected_payload_bytes": profile_row["operation_payload_bytes"],
        "expected_operations_per_editor_second": profile_row["operations_per_editor_second"],
        "capture_status": "complete" if capture_complete else "partial",
        "warmup_seconds_excluded": warmup_seconds,
        "warmup_excluded_events": warmup_excluded,
        "boards": boards,
        "overall": overall,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", required=True, choices=("small", "baseline", "stress"))
    parser.add_argument("--warmup-seconds", type=int, default=0)
    parser.add_argument("--partial-capture", action="store_true")
    parser.add_argument("capture", type=argparse.FileType("r", encoding="utf-8"), nargs="?", default=sys.stdin)
    args = parser.parse_args(argv)
    try:
        def capture_events():
            number = 0
            while True:
                line = args.capture.readline(MAX_LINE_BYTES + 1)
                if not line:
                    break
                number += 1
                if len(line.encode("utf-8")) > MAX_LINE_BYTES:
                    raise ValueError(f"line {number}: capture event exceeds {MAX_LINE_BYTES} bytes")
                if not line.strip():
                    continue
                try:
                    yield json.loads(line, object_pairs_hook=_unique_object)
                except json.JSONDecodeError as error:
                    raise ValueError(f"line {number}: invalid JSON") from error

        result = audit(capture_events(), profile=args.profile, warmup_seconds=args.warmup_seconds,
                       capture_complete=not args.partial_capture)
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError) as error:
        print(f"t12_mix_audit: {error}", file=sys.stderr)
        return 2
    json.dump(result, sys.stdout, indent=2, sort_keys=True)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
