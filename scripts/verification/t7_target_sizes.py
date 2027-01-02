"""Inspect recorded T7 outer control rectangles against the 44 CSS px target.

Input is a JSON object with a ``scenarios`` array. Each scenario identifies a
run and viewport, lists its required control identities, and supplies recorded
rectangle observations. Zoom is retained as metadata only; coordinates and
sizes are interpreted as CSS pixels exactly as recorded.

Exit status is 0 when all required targets meet the threshold, 1 when findings
are present, and 2 when the input cannot be read or parsed.
"""

import argparse
import json
import math
import sys
from pathlib import Path

MINIMUM_CSS_PX = 44


def finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def inspect(evidence):
    """Return separate findings without changing the supplied evidence."""
    result = {
        "undersized": [],
        "missing": [],
        "conflicting_duplicates": [],
        "invalid": [],
    }
    if not isinstance(evidence, dict) or not isinstance(evidence.get("scenarios"), list):
        raise ValueError("expected an object with a scenarios list")

    required = set()
    measurements = {}
    for si, scenario in enumerate(evidence["scenarios"]):
        where = f"scenarios[{si}]"
        if not isinstance(scenario, dict):
            result["invalid"].append({"at": where, "reason": "expected an object"})
            continue
        run, viewport = scenario.get("run"), scenario.get("viewport")
        if not isinstance(run, str) or not run or not isinstance(viewport, str) or not viewport:
            result["invalid"].append({"at": where, "reason": "run and viewport must be nonempty strings"})
            continue
        controls = scenario.get("required_controls")
        observations = scenario.get("observations")
        if not isinstance(controls, list) or not all(isinstance(c, str) and c for c in controls):
            result["invalid"].append({"at": f"{where}.required_controls", "reason": "expected control identity strings"})
            controls = []
        if not isinstance(observations, list):
            result["invalid"].append({"at": f"{where}.observations", "reason": "expected a list"})
            observations = []

        for control in controls:
            required.add((run, viewport, control))
        for oi, observation in enumerate(observations):
            at = f"{where}.observations[{oi}]"
            if not isinstance(observation, dict):
                result["invalid"].append({"at": at, "reason": "expected an object"})
                continue
            control = observation.get("control")
            if not isinstance(control, str) or not control:
                result["invalid"].append({"at": at, "reason": "control must be a nonempty string"})
                continue
            coords = tuple(observation.get(k) for k in ("x", "y", "width", "height"))
            if not all(finite_number(v) for v in coords):
                result["invalid"].append({"at": at, "reason": "x, y, width and height must be finite numbers"})
                continue
            if coords[2] < 0 or coords[3] < 0:
                result["invalid"].append({"at": at, "reason": "width and height must be nonnegative"})
                continue
            if "zoom" in observation and not finite_number(observation["zoom"]):
                result["invalid"].append({"at": at, "reason": "zoom metadata must be finite when supplied"})
                continue
            key = (run, viewport, control)
            measurements.setdefault(key, []).append(coords)

    for key in sorted(required):
        run, viewport, control = key
        values = measurements.get(key, [])
        label = {"run": run, "viewport": viewport, "control": control}
        if not values:
            result["missing"].append(label)
        elif any(value != values[0] for value in values[1:]):
            result["conflicting_duplicates"].append({**label, "measurements": [list(v) for v in values]})
        elif values[0][2] < MINIMUM_CSS_PX or values[0][3] < MINIMUM_CSS_PX:
            result["undersized"].append({**label, "width": values[0][2], "height": values[0][3],
                                         "minimum_css_px": MINIMUM_CSS_PX})

    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path, help="JSON file containing recorded scenarios")
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding="utf-8") as source:
            findings = inspect(json.load(source))
    except (OSError, ValueError) as exc:
        print(f"Cannot read evidence: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(findings, indent=2, sort_keys=True))
    return int(any(findings.values()))


if __name__ == "__main__":
    sys.exit(main())
