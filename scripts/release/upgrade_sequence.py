#!/usr/bin/env python3
"""Check a synthetic rolling-upgrade plan against exact compatibility rows."""

import argparse
import json
from pathlib import Path
import sys


def _fail(message):
    raise ValueError(message)


def _record(value, fields, where):
    if type(value) is not dict or set(value) != set(fields):
        _fail(f"invalid {where} fields")
    return value


def _version(value, where):
    if type(value) is not str or not value or len(value) > 128:
        _fail(f"invalid {where} version")
    return value


def validate(data):
    """Validate the closed JSON format and return normalized compatibility data."""
    _record(data, {"initial", "surfaces", "compatibility", "upgrade", "recovery", "rollback"}, "input")
    initial = data["initial"]
    if type(initial) is not dict or not initial:
        _fail("invalid initial versions")
    for component, version in initial.items():
        if type(component) is not str or not component:
            _fail("invalid component")
        _version(version, component)

    surfaces = data["surfaces"]
    if (type(surfaces) is not list or not surfaces
            or any(type(name) is not str or not name for name in surfaces)
            or len(set(surfaces)) != len(surfaces)
            or any(name not in initial for name in surfaces)):
        _fail("invalid surfaces")

    compatibility = {}
    rows = data["compatibility"]
    if type(rows) is not list:
        _fail("invalid compatibility table")
    for index, row in enumerate(rows):
        _record(row, {"consumer", "consumerVersion", "provider", "providerVersion", "compatible"}, f"compatibility row {index}")
        consumer, provider = row["consumer"], row["provider"]
        if consumer not in surfaces or provider not in surfaces or consumer == provider:
            _fail(f"invalid compatibility pair {index}")
        _version(row["consumerVersion"], "consumer")
        _version(row["providerVersion"], "provider")
        if type(row["compatible"]) is not bool:
            _fail(f"invalid compatibility result {index}")
        key = (consumer, row["consumerVersion"], provider, row["providerVersion"])
        if key in compatibility:
            _fail(f"duplicate compatibility row {index}")
        compatibility[key] = row["compatible"]

    for name in ("upgrade", "recovery", "rollback"):
        steps = data[name]
        if type(steps) is not list:
            _fail(f"invalid {name} sequence")
        for index, step in enumerate(steps):
            _record(step, {"component", "version"}, f"{name} step {index}")
            if step["component"] not in surfaces:
                _fail(f"invalid {name} component at step {index}")
            _version(step["version"], name)
    return initial, surfaces, compatibility


def _replay(initial, surfaces, compatibility, sequence):
    active = dict(initial)
    steps = []
    first_incompatible = None
    events = [(0, None)] + list(enumerate(sequence, start=1))
    for index, change in events:
        if change is not None:
            active[change["component"]] = change["version"]
        pairs = []
        for consumer in surfaces:
            for provider in surfaces:
                if consumer == provider:
                    continue
                key = (consumer, active[consumer], provider, active[provider])
                outcome = compatibility.get(key)
                status = "unknown" if outcome is None else ("compatible" if outcome else "incompatible")
                pairs.append({
                    "consumer": consumer,
                    "consumerVersion": active[consumer],
                    "provider": provider,
                    "providerVersion": active[provider],
                    "status": status,
                })
                if status == "incompatible" and first_incompatible is None:
                    first_incompatible = {
                        "step": index,
                        "component": change["component"] if change else None,
                        "version": change["version"] if change else None,
                    }
        steps.append({
            "step": index,
            "component": change["component"] if change else None,
            "version": change["version"] if change else None,
            "pairs": pairs,
        })
    final_pairs = []
    for consumer in surfaces:
        for provider in surfaces:
            if consumer != provider:
                final_pairs.append(compatibility.get((consumer, active[consumer], provider, active[provider])))
    final_status = "incompatible" if False in final_pairs else ("unknown" if None in final_pairs else "compatible")
    return {"steps": steps, "final": active, "finalStatus": final_status, "firstIncompatible": first_incompatible}


def analyze(data):
    """Return intermediate pair checks for forward and recovery sequences."""
    initial, surfaces, compatibility = validate(data)
    upgrade = _replay(initial, surfaces, compatibility, data["upgrade"])
    recovered = _replay(upgrade["final"], surfaces, compatibility, data["recovery"])
    return {
        "upgrade": upgrade,
        "recovery": recovered,
        "rollbackSupported": bool(data["rollback"]),
        "rollback": _replay(upgrade["final"], surfaces, compatibility, data["rollback"]),
    }


class SafeArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        del message
        self.exit(2, f"{self.prog}: invalid input; use --help for usage\n")


def main(argv=None):
    parser = SafeArgumentParser(description="Check synthetic rolling-upgrade and recovery compatibility.")
    parser.add_argument("input", type=Path, help="JSON plan")
    args = parser.parse_args(argv)
    try:
        raw = args.input.read_bytes()
        if len(raw) > 512 * 1024:
            _fail("input too large")
        data = json.loads(raw.decode("utf-8"))
        result = analyze(data)
    except (OSError, UnicodeError, json.JSONDecodeError, ValueError, RecursionError):
        parser.exit(2, f"{parser.prog}: invalid or unavailable input\n")
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
