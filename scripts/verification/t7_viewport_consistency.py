"""Check recorded T7 viewport measurements against the synthetic fixture."""

import argparse
import json
import math
import sys
from pathlib import Path

EVIDENCE = Path(__file__).resolve().parents[2] / "docs/research/t7-browser-evidence.json"

# Pairs and metric names from the viewport loop in tests/research/t7-browser-checks.js.
PAIRS = ((320, 640), (360, 640), (390, 844), (768, 1024),
         (1024, 768), (1280, 720), (320, 256), (568, 320))
CHECK_NAMES = {f"synthetic viewport {w}x{h} reflows controls": (w, h) for w, h in PAIRS}
METRICS = ("width", "scrollWidth", "minimumControlWidth", "minimumControlHeight")


def measurement(value):
    return (type(value) is int or (type(value) is float and math.isfinite(value))) and value >= 0


def validate_run(label, run):
    if not isinstance(run, dict):
        return [f"{label}: missing or invalid run"]

    errors = []
    rows = {}
    checks = {}
    for key, index in (("viewports", rows), ("checks", checks)):
        entries = run.get(key)
        if not isinstance(entries, list):
            errors.append(f"{label}: expected {key} list")
            continue
        for position, entry in enumerate(entries):
            location = f"{label}.{key}[{position}]"
            if not isinstance(entry, dict):
                errors.append(f"{location}: expected an object")
                continue
            if key == "viewports":
                w, h = entry.get("width"), entry.get("height")
                if not measurement(w) or not measurement(h) or (w, h) not in PAIRS:
                    errors.append(f"{location}: unexpected dimensions {w}x{h}")
                    continue
                pair = (w, h)
            else:
                name = entry.get("name")
                if not isinstance(name, str):
                    errors.append(f"{location}: missing or invalid check name")
                    continue
                if not name.startswith("synthetic viewport"):
                    continue
                if name not in CHECK_NAMES:
                    errors.append(f"{location}: unexpected viewport check {name!r}")
                    continue
                pair = CHECK_NAMES[name]
            if pair in index:
                errors.append(f"{location}: duplicate {key} entry for {pair[0]}x{pair[1]}")
            else:
                index[pair] = entry

    for w, h in PAIRS:
        location = f"{label} {w}x{h}"
        row = rows.get((w, h))
        check = checks.get((w, h))
        if row is None:
            errors.append(f"{location}: missing viewport row")
        if check is None:
            errors.append(f"{location}: missing named check")
        if row is None or check is None:
            continue
        details = check.get("details")
        if not isinstance(details, dict) or details.keys() != set(METRICS):
            errors.append(f"{location}: check details must contain the four fixture metrics")
            continue
        for key in METRICS:
            if not measurement(row.get(key)) or not measurement(details[key]):
                errors.append(f"{location}: invalid {key} measurement")
            elif row[key] != details[key]:
                errors.append(f"{location}: {key} differs between viewport row and check details")
        if all(measurement(row.get(key)) for key in METRICS):
            passes = (row["scrollWidth"] <= w + 1 and row["minimumControlWidth"] >= 44
                      and row["minimumControlHeight"] >= 44)
            expected = "pass" if passes else "fail"
            if check.get("result") != expected:
                errors.append(f"{location}: measurements require check result {expected}")
            if not passes and run.get("result") == "pass":
                errors.append(f"{location}: passing run contains a failed viewport")
    return errors


def validate(evidence):
    """Return inconsistencies without modifying any recorded observations."""
    if not isinstance(evidence, dict):
        return ["expected an evidence object with browser_result and local_browser_fallback"]
    errors = validate_run("browser_result", evidence.get("browser_result"))
    campaigns = evidence.get("campaign_verifications")
    found = False
    if isinstance(campaigns, list):
        for i, campaign in enumerate(campaigns):
            if isinstance(campaign, dict) and "local_browser_fallback" in campaign:
                found = True
                errors.extend(validate_run(f"campaign_verifications[{i}].local_browser_fallback",
                                           campaign["local_browser_fallback"]))
    if not found:
        errors.append("campaign_verifications: missing local_browser_fallback")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("evidence", type=Path, nargs="?", default=EVIDENCE)
    args = parser.parse_args()
    try:
        with args.evidence.open(encoding="utf-8") as source:
            errors = validate(json.load(source))
    except (OSError, ValueError) as exc:
        errors = [f"Cannot read evidence: {exc}"]
    if errors:
        print("\n".join(errors), file=sys.stderr)
        return 1
    print("Recorded viewport measurements are consistent in browser_result and local_browser_fallback.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
