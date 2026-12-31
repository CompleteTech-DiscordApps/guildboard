#!/usr/bin/env python3
"""Reconcile synthetic maintenance intake observations without summing them."""

import argparse
from copy import deepcopy
from datetime import datetime
from math import isfinite
import json
from pathlib import Path
import re
import sys


IDENTIFIER = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}\Z")
GIT_SHA = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
SHA256 = re.compile(r"[0-9a-f]{64}\Z")
RELEASE_FIELDS = {"version", "source_sha256", "artifact_sha256"}
WINDOW_FIELDS = {"start", "end"}
EVIDENCE_FIELDS = {"ref", "measure", "value"}
ENTRY_FIELDS = {"problem_key", "release", "window", "evidence"}


class InvalidInput(ValueError):
    """Input is invalid; messages intentionally contain no supplied data."""


def _identifier(value):
    return isinstance(value, str) and IDENTIFIER.fullmatch(value) is not None


def _timestamp(value):
    if not isinstance(value, str) or not value.endswith("Z"):
        return None
    try:
        return datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError:
        return None


def _release(value):
    return (type(value) is dict and value.keys() == RELEASE_FIELDS
            and _identifier(value["version"])
            and isinstance(value["source_sha256"], str) and GIT_SHA.fullmatch(value["source_sha256"])
            and isinstance(value["artifact_sha256"], str) and SHA256.fullmatch(value["artifact_sha256"]))


def _window(value):
    if type(value) is not dict or value.keys() != WINDOW_FIELDS:
        return False
    start, end = _timestamp(value["start"]), _timestamp(value["end"])
    return start is not None and end is not None and start <= end


def _evidence(value):
    return (type(value) is dict and value.keys() == EVIDENCE_FIELDS
            and _identifier(value["ref"]) and _identifier(value["measure"])
            and type(value["value"]) in (int, float) and isfinite(value["value"])
            and value["value"] >= 0)


def _complete(entry):
    return (type(entry) is dict and ENTRY_FIELDS <= entry.keys() <= ENTRY_FIELDS | {"additional_windows"}
            and _identifier(entry["problem_key"]) and _release(entry["release"])
            and _window(entry["window"]) and type(entry["evidence"]) is list
            and bool(entry["evidence"]) and all(_evidence(row) for row in entry["evidence"])
            and ("additional_windows" not in entry or
                 (type(entry["additional_windows"]) is list and
                  all(_window(window) for window in entry["additional_windows"]))))


def _partial(entry):
    """Accept only known fields on interrupted entries; retain them verbatim."""
    if type(entry) is not dict or not set(entry) <= ENTRY_FIELDS | {"additional_windows"}:
        raise InvalidInput("register entry")
    if "problem_key" in entry and not _identifier(entry["problem_key"]):
        raise InvalidInput("register entry")
    for name, check in (("release", _release), ("window", _window)):
        if name in entry and not check(entry[name]):
            raise InvalidInput("register entry")
    if "evidence" in entry:
        if type(entry["evidence"]) is not list or any(not _evidence(row) for row in entry["evidence"]):
            raise InvalidInput("register entry")
    if "additional_windows" in entry and (type(entry["additional_windows"]) is not list or
            any(not _window(window) for window in entry["additional_windows"])):
        raise InvalidInput("register entry")
    return deepcopy(entry)


def _entry_id(entry):
    return entry["problem_key"], json.dumps(entry["release"], sort_keys=True, separators=(",", ":"))


def _window_overlaps(left, right):
    return (_timestamp(left["start"]) <= _timestamp(right["end"])
            and _timestamp(right["start"]) <= _timestamp(left["end"]))


def _evidence_key(row):
    return row["ref"], row["measure"], row["value"]


def _canonical_entry(entry):
    result = deepcopy(entry)
    if "evidence" in result:
        result["evidence"] = sorted(result["evidence"], key=_evidence_key)
    if "additional_windows" in result:
        result["additional_windows"] = sorted(result["additional_windows"],
                                               key=lambda window: (window["start"], window["end"]))
    return result


def reconcile(prior, observed):
    """Return a deterministic updated register and per-row intake dispositions.

    Values attached to evidence references remain separate observations. Any
    overlapping windows or conflicting use of a reference require human review.
    """
    if type(prior) is not list or type(observed) is not list:
        raise InvalidInput("register")
    register = [_partial(entry) for entry in prior]
    dispositions = []

    # Process rows in canonical order so a reordered submission has the same
    # dispositions as the original batch.
    ordered = sorted((_partial(raw) for raw in observed),
                     key=lambda entry: json.dumps(entry, sort_keys=True, separators=(",", ":")))
    for entry in ordered:
        if not _complete(entry):
            if entry not in register:
                register.append(entry)
            dispositions.append({"problem_key": entry.get("problem_key"), "status": "incomplete"})
            continue

        identity = _entry_id(entry)
        matches = [old for old in register if _complete(old) and _entry_id(old) == identity]
        evidence_before = [row for old in matches for row in old["evidence"]]
        all_evidence = evidence_before + entry["evidence"]
        conflict = any(left["ref"] == right["ref"] and left != right
                       for left in all_evidence for right in all_evidence)
        novel = []
        for row in entry["evidence"]:
            if row not in evidence_before and row not in novel:
                novel.append(row)

        # Keep each observed window, even when it only repeats evidence. The
        # extra windows on a record retain that history without copying rows.
        windows = [(old, window) for old in matches
                   for window in [old["window"], *old.get("additional_windows", [])]]
        overlap = any(_window_overlaps(window, entry["window"])
                      and (window != entry["window"] or bool(novel)
                           or sum(w == window for _, w in windows) > 1)
                      for _, window in windows)
        if not matches:
            fresh = deepcopy(entry)
            fresh["evidence"] = novel
            register.append(_canonical_entry(fresh))
        elif novel and conflict and any(old["window"] == entry["window"] for old in matches):
            target = next(old for old in matches if old["window"] == entry["window"])
            target["evidence"].extend(deepcopy(novel))
        elif novel:
            fresh = deepcopy(entry)
            fresh["evidence"] = novel
            register.append(_canonical_entry(fresh))
        elif not any(window == entry["window"] for _, window in windows):
            matches[0].setdefault("additional_windows", []).append(deepcopy(entry["window"]))

        status = ("ambiguous-reference-conflict" if conflict else
                  "ambiguous-overlap" if overlap else
                  "newly-supported" if novel else "repeat")
        dispositions.append({"problem_key": entry["problem_key"], "status": status,
                             "release": entry.get("release")})

    register = sorted((_canonical_entry(entry) for entry in register),
                      key=lambda entry: (entry.get("problem_key", ""),
                                         json.dumps(entry.get("release", {}), sort_keys=True),
                                         json.dumps(entry, sort_keys=True)))
    dispositions.sort(key=lambda item: (item.get("problem_key") or "",
                                        json.dumps(item.get("release") or {}, sort_keys=True),
                                        item["status"]))
    return {"register": register, "dispositions": dispositions}


def _load(path):
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        raise InvalidInput("input file") from None
    if type(value) is not dict or value.keys() != {"prior", "observed"}:
        raise InvalidInput("input file")
    return reconcile(value["prior"], value["observed"])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", help="JSON file containing prior and observed arrays")
    args = parser.parse_args(argv)
    try:
        result = _load(args.input)
    except InvalidInput as exc:
        print(f"invalid intake input: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=True, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
