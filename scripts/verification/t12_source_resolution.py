#!/usr/bin/env python3
"""Resolve source pointers in a saved T12 matrix report against a checkout."""
import argparse
import json
from pathlib import Path


TRACEABILITY = "planning/traceability.json"
PLATFORMS = "docs/research/t12-validation-matrix.json"


def _decode_pointer_part(part):
    if "~" in part and any(token not in {"~0", "~1"} for token in
                           (part[i:i + 2] for i, char in enumerate(part) if char == "~")):
        raise ValueError("invalid JSON Pointer escape")
    return part.replace("~1", "/").replace("~0", "~")


def resolve_pointer(root, reference):
    """Resolve a repository-relative JSON file reference with a JSON Pointer."""
    if not isinstance(reference, str) or "#" not in reference:
        raise ValueError("expected repository path and JSON Pointer")
    name, pointer = reference.split("#", 1)
    if not name or name.startswith("/") or ".." in Path(name).parts:
        raise ValueError("invalid repository path")
    target = (root / name).resolve()
    if not target.is_relative_to(root.resolve()):
        raise ValueError("repository path escapes checkout")
    value = json.loads(target.read_text(encoding="utf-8"))
    if pointer and not pointer.startswith("/"):
        raise ValueError("invalid JSON Pointer")
    for raw in pointer[1:].split("/") if pointer else []:
        part = _decode_pointer_part(raw)
        if isinstance(value, list):
            if not part.isdecimal() or (len(part) > 1 and part.startswith("0")):
                raise ValueError("invalid array index")
            value = value[int(part)]
        elif isinstance(value, dict):
            value = value[part]
        else:
            raise ValueError("pointer traverses a scalar")
    return value


def _stale(result, location, reference, reason):
    result.append({"location": location, "reference": reference, "reason": reason})


def _read_ref(root, result, location, reference):
    try:
        return resolve_pointer(root, reference)
    except (OSError, ValueError, KeyError, IndexError, TypeError, json.JSONDecodeError) as exc:
        _stale(result, location, reference, f"unresolved pointer: {exc}")
        return None


def _same_requirement(report_row, source_row):
    return (isinstance(source_row, dict)
            and source_row.get("feature") == report_row.get("feature")
            and source_row.get("requirement") == report_row.get("text")
            and source_row.get("workstream") == report_row.get("workstream")
            and source_row.get("release_gate") == report_row.get("gate")
            and source_row.get("tests") == report_row.get("verification")
            and source_row.get("documentation") == report_row.get("handoff"))


def _check_requirement(root, report_row, result, location):
    reference = report_row.get("source")
    if not isinstance(reference, str) or not reference.startswith(TRACEABILITY + "#/"):
        _stale(result, location, reference, "requirement source is not a traceability array pointer")
        return
    source_row = _read_ref(root, result, location, reference)
    if source_row is not None and not _same_requirement(report_row, source_row):
        _stale(result, location, reference, "selected traceability record does not match report identity or fields")


def _check_observation(root, observation, result, location):
    source = observation.get("source")
    if isinstance(source, str) and "#" not in source:
        _check_file(root, source, result, location.removesuffix("environmentSource") + "source")
    reference = observation.get("environmentSource")
    if not isinstance(reference, str):
        _stale(result, location, reference, "missing environmentSource")
        return
    if reference.startswith(PLATFORMS + "#/external_rows/"):
        selected = _read_ref(root, result, location, reference)
        row = observation.get("row")
        environment = row[1] if isinstance(row, list) and len(row) == 2 else observation.get("environment")
        if selected is not None and (not isinstance(selected, dict)
                                     or selected.get("id") != environment):
            _stale(result, location, reference, "selected platform row does not match observation environment identity")
    elif "#" in reference:
        _stale(result, location, reference, "environmentSource uses an unexpected JSON pointer")
    else:
        _check_file(root, reference, result, location)


def _check_file(root, reference, result, location):
    if (not reference or reference.startswith("/") or ".." in Path(reference).parts
            or not (root / reference).is_file()):
        _stale(result, location, reference, "repository document does not resolve to a file")


def resolve_report(report, root):
    """Return sorted stale references found in a saved report versus root."""
    root = Path(root).resolve()
    result = []
    for index, row in enumerate(report.get("requirements", [])):
        location = f"requirements[{index}].source"
        _check_requirement(root, row, result, location)
        for key in ("scopeObservationLinks", "issueLevelObservationLinks"):
            for link_index, observation in enumerate(row.get(key, [])):
                _check_observation(root, observation, result,
                                   f"requirements[{index}].{key}[{link_index}].environmentSource")
    # Other report sections contain plain specification references and observations.
    def walk(value, location="report"):
        if isinstance(value, dict):
            for key, item in value.items():
                child = f"{location}.{key}"
                if key == "source" and isinstance(item, str) and "#" not in item:
                    _check_file(root, item, result, child)
                elif key == "environmentSource" and isinstance(item, str):
                    _check_observation(root, value, result, child)
                elif key not in {"requirements", "scopeObservationLinks", "issueLevelObservationLinks"}:
                    walk(item, child)
        elif isinstance(value, list):
            for index, item in enumerate(value):
                walk(item, f"{location}[{index}]")

    walk({key: value for key, value in report.items() if key != "requirements"})
    return sorted(result, key=lambda item: (item["location"], str(item["reference"]), item["reason"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path, help="saved t12_regression_matrix --report JSON")
    parser.add_argument("--root", type=Path, default=Path.cwd(), help="newer checkout root")
    args = parser.parse_args()
    report = json.loads(args.report.read_text(encoding="utf-8"))
    stale = resolve_report(report, args.root)
    print(json.dumps(stale, indent=2))
    return 1 if stale else 0


if __name__ == "__main__":
    raise SystemExit(main())
