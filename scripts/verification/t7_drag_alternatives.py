"""Compare paired synthetic T7 drag and single-pointer observations."""

import argparse
import json
import re
import sys
from pathlib import Path

MAX_BYTES = 1_000_000
MAX_TASKS = 500
MAX_TRIALS = 2_000
CASE_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,79}\Z")
METHODS = frozenset(("drag", "single_pointer", "keyboard"))
ACTIONS = frozenset(("movement", "resizing", "navigation"))
CONTEXT_FIELDS = ("environment_id", "build_id", "starting_snapshot_id", "access_state")


def _object(value, where):
    if not isinstance(value, dict):
        raise ValueError(f"{where}: expected object")
    return value


def _nonempty_string(record, key, where):
    value = record.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{where}: invalid {key}")
    return value


def _case_id(record, where):
    value = _nonempty_string(record, "case_id", where)
    if not CASE_ID.fullmatch(value):
        raise ValueError(f"{where}: invalid case_id")
    return value


def _context(value, where):
    context = _object(value, where)
    return {key: _nonempty_string(context, key, where) for key in CONTEXT_FIELDS}


def _outcome_key(value, where):
    """Canonicalize only JSON outcomes; reject values that JSON cannot represent."""
    try:
        return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False,
                          allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{where}: invalid outcome") from exc


def observe(document):
    """Return a bounded, privacy-safe comparison report without modifying input."""
    root = _object(document, "input")
    context = _context(root.get("context"), "context")
    inventory = root.get("tasks")
    trials = root.get("trials")
    if not isinstance(inventory, list) or len(inventory) > MAX_TASKS:
        raise ValueError("tasks: expected a bounded list")
    if not isinstance(trials, list) or len(trials) > MAX_TRIALS:
        raise ValueError("trials: expected a bounded list")

    tasks = {}
    for index, raw in enumerate(inventory):
        label = f"tasks[{index}]"
        record = _object(raw, label)
        case_id = _case_id(record, label)
        if case_id in tasks:
            raise ValueError(f"{label}: duplicate case_id")
        action = _nonempty_string(record, "action", label)
        if action not in ACTIONS:
            raise ValueError(f"{label}: invalid action")
        applicable = record.get("applicable")
        if not isinstance(applicable, bool):
            raise ValueError(f"{label}: applicable must be boolean")
        exception = record.get("exception")
        reviewed_exception = False
        if exception is not None:
            exception = _object(exception, f"{label}.exception")
            reviewed_exception = exception.get("reviewed") is True
            if not reviewed_exception or not isinstance(exception.get("reference"), str) or not exception["reference"].strip():
                raise ValueError(f"{label}: exception must be reviewed and referenced")
        tasks[case_id] = {"action": action, "applicable": applicable,
                          "reviewed_exception": reviewed_exception}

    by_case = {case_id: [] for case_id in tasks}
    for index, raw in enumerate(trials):
        label = f"trials[{index}]"
        record = _object(raw, label)
        case_id = _case_id(record, label)
        if case_id not in tasks:
            raise ValueError(f"{label}: case_id is not in inventory")
        method = _nonempty_string(record, "method", label)
        if method not in METHODS:
            raise ValueError(f"{label}: invalid method")
        # Keyboard trials are outside pointer evidence. Ignore them before
        # context and duplicate validation so they cannot invalidate a pair.
        if method == "keyboard":
            continue
        trial_context = _context(record.get("context"), label + ".context")
        cancelled = record.get("cancelled", False)
        denied = record.get("denied", False)
        if not isinstance(cancelled, bool) or not isinstance(denied, bool):
            raise ValueError(f"{label}: cancelled and denied must be boolean")
        if "outcome" not in record:
            raise ValueError(f"{label}: missing outcome")
        outcome = _outcome_key(record["outcome"], label + ".outcome")
        by_case[case_id].append((method, trial_context, cancelled, denied, outcome))

    report = {"applicable": 0, "matched": [], "different": [], "missing_alternative": [],
              "invalid_trials": [], "reviewed_exceptions": [], "not_applicable": []}
    for case_id, task in tasks.items():
        if not task["applicable"]:
            report["not_applicable"].append(case_id)
            continue
        report["applicable"] += 1
        observations = by_case[case_id]
        if len(observations) != len({(item[0], item[1].get("environment_id"), item[1].get("build_id"),
                                      item[1].get("starting_snapshot_id"), item[1].get("access_state"))
                                     for item in observations}):
            report["invalid_trials"].append(case_id)
            continue
        usable = []
        invalid = False
        for method, trial_context, cancelled, denied, outcome in observations:
            if trial_context != context or cancelled or denied:
                invalid = True
                continue
            usable.append((method, outcome))
        if invalid:
            report["invalid_trials"].append(case_id)
        drags = [outcome for method, outcome in usable if method == "drag"]
        alternatives = [outcome for method, outcome in usable if method == "single_pointer"]
        if len(drags) != 1 or len(alternatives) != 1:
            if task["reviewed_exception"] and len(drags) == 1 and not alternatives:
                report["reviewed_exceptions"].append(case_id)
            elif not alternatives:
                report["missing_alternative"].append(case_id)
            else:
                if case_id not in report["invalid_trials"]:
                    report["invalid_trials"].append(case_id)
            continue
        if invalid:
            continue
        if drags[0] == alternatives[0]:
            report["matched"].append(case_id)
        else:
            report["different"].append(case_id)

    for key in ("matched", "different", "missing_alternative", "invalid_trials",
                "reviewed_exceptions", "not_applicable"):
        report[key].sort()
    return report


def load(path):
    data = path.read_bytes()
    if len(data) > MAX_BYTES:
        raise ValueError("input exceeds byte limit")
    try:
        return json.loads(data.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise ValueError("input is not valid UTF-8 JSON") from exc


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory_and_trials", type=Path,
                        help="UTF-8 JSON with context, tasks and synthetic trials")
    args = parser.parse_args(argv)
    try:
        result = observe(load(args.inventory_and_trials))
    except (OSError, ValueError) as exc:
        print(f"T7 observer error: {exc}", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
