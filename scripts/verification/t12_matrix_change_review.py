#!/usr/bin/env python3
"""Compare two JSON reports from t12_regression_matrix.py --report.

Usage: python3 scripts/verification/t12_matrix_change_review.py OLD.json NEW.json
The output is a stable JSON review summary and contains only selected matrix
identifiers and fields; report prose and arbitrary input values are not copied.
"""
import argparse
import json
import sys
from pathlib import Path


GATES = ("GB-T13.G1", "GB-T13.G2", "GB-T13.G3")
CLASSES = {"fixture", "local_integration", "hosted_ci", "real_discord", "real_godaddy", "independent_review"}
METHODS = {"automated", "manual", "owned-platform"}
STATUSES = {"pending", "blocked", "pass", "fail", "not-run"}
STABLE_CASES = {"modes", "moderation", "import-export", "recovery", "accessibility"}


class InvalidReport(ValueError):
    pass


def need(ok, message):
    if not ok:
        raise InvalidReport(message)


def string(value, where):
    need(isinstance(value, str) and bool(value), f"{where}: expected non-empty string")
    return value


def string_list(value, where, allowed=None):
    need(isinstance(value, list), f"{where}: expected list")
    need(all(isinstance(item, str) and item for item in value), f"{where}: invalid list item")
    need(len(value) == len(set(value)), f"{where}: duplicate list item")
    if allowed is not None:
        need(set(value) <= allowed, f"{where}: unsupported value")
    return tuple(sorted(value))


def unique_pairs(pairs):
    obj = {}
    for key, value in pairs:
        need(key not in obj, "duplicate JSON object key")
        obj[key] = value
    return obj


def load_report(path):
    try:
        value = json.loads(Path(path).read_text(encoding="utf-8"), object_pairs_hook=unique_pairs)
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise InvalidReport(f"cannot read JSON report: {error.__class__.__name__}") from None
    return load_report_from_value(value)


def load_report_from_value(value):
    need(isinstance(value, dict), "report: expected object")
    need(isinstance(value.get("rows"), list), "report.rows: missing list")
    need(isinstance(value.get("mvp"), list), "report.mvp: missing list")
    stable = value.get("stableFunctionality")
    need(isinstance(stable, dict), "report.stableFunctionality: missing object")
    rows = {}
    by_id = {}
    for index, row in enumerate(value["rows"]):
        where = f"report.rows[{index}]"
        need(isinstance(row, dict), f"{where}: expected object")
        identity = (string(row.get("id"), where + ".id"), string(row.get("environment"), where + ".environment"))
        need(identity not in rows, f"{where}: duplicate observation identity")
        class_name = string(row.get("class"), where + ".class")
        method = string(row.get("method"), where + ".method")
        status = string(row.get("status"), where + ".status")
        need(class_name in CLASSES, f"{where}: unsupported evidence class")
        need(method in METHODS, f"{where}: unsupported method")
        need(status in STATUSES, f"{where}: unsupported status")
        issue_id = string(row.get("issueId"), where + ".issueId")
        owner = string(row.get("owner"), where + ".owner")
        gates = string_list(row.get("gates"), where + ".gates", set(GATES))
        cases = string_list(row.get("cases"), where + ".cases")
        need(bool(gates), f"{where}: no gates")
        gate_cases = row.get("casesByGate")
        need(isinstance(gate_cases, dict), f"{where}.casesByGate: missing object")
        need(set(gate_cases) == set(gates), f"{where}.casesByGate: gates do not match")
        gate_cases = {gate: string_list(items, where + ".casesByGate." + gate)
                      for gate, items in gate_cases.items()}
        need(all(set(items) <= set(cases) | STABLE_CASES for items in gate_cases.values()),
             f"{where}.casesByGate: case outside row")
        rows[identity] = {"id": identity[0], "environment": identity[1], "class": class_name,
                          "method": method, "status": status, "issue": issue_id,
                          "owner": owner, "gates": gates, "cases": cases, "casesByGate": gate_cases}
        by_id.setdefault(identity[0], []).append(identity)

    # Validate report references against the canonical rows, then derive gate/case
    # placement from the report's per-gate row definitions.
    placements = {}
    mvp = {}
    need(value["mvp"], "report.mvp: empty list")
    for index, behavior in enumerate(value["mvp"]):
        where = f"report.mvp[{index}]"
        need(isinstance(behavior, dict), f"{where}: expected object")
        case = string(behavior.get("case"), where + ".case")
        label = string(behavior.get("behavior"), where + ".behavior")
        need(case not in mvp, f"{where}: duplicate MVP case")
        refs = behavior.get("observations")
        need(isinstance(refs, list), f"{where}.observations: missing list")
        mvp[case] = {"behavior": label, "rows": []}
        for ref in refs:
            identity, ref_cases = parse_reference(ref, where, rows)
            mvp[case]["rows"].append((identity, ref_cases))
            placements.setdefault((identity, "GB-T13.G1"), set()).update(ref_cases)
        mvp[case]["rows"].sort()

    stable_rows = {}
    for kind, refs in stable.items():
        string(kind, "report.stableFunctionality key")
        need(isinstance(refs, list), f"report.stableFunctionality.{kind}: expected list")
        stable_rows[kind] = []
        for ref in refs:
            identity, ref_cases = parse_reference(ref, "report.stableFunctionality." + kind, rows)
            stable_rows[kind].append((identity, ref_cases))
            for gate in rows[identity]["gates"]:
                if gate == "GB-T13.G3":
                    placements.setdefault((identity, gate), set()).update(ref_cases)
        stable_rows[kind].sort()

    for identity, row in rows.items():
        for gate, cases in row["casesByGate"].items():
            placements.setdefault((identity, gate), set()).update(cases)

    return {"rows": rows, "by_id": by_id, "placements": placements, "mvp": mvp,
            "stable": stable_rows}


def parse_reference(ref, where, rows):
    need(isinstance(ref, dict), f"{where}: observation reference must be object")
    pair = ref.get("row")
    need(isinstance(pair, list) and len(pair) == 2, f"{where}: invalid row reference")
    identity = (string(pair[0], where + ".row[0]"), string(pair[1], where + ".row[1]"))
    need(identity in rows, f"{where}: observation reference has no row")
    cases = string_list(ref.get("cases"), where + ".cases")
    need(set(cases) <= set(rows[identity]["cases"]) | STABLE_CASES,
         f"{where}: reference cases outside row")
    need(ref.get("method") == rows[identity]["method"], f"{where}: reference method differs from row")
    need(ref.get("status") == rows[identity]["status"], f"{where}: reference status differs from row")
    return identity, cases


def row_view(row):
    return {"id": row["id"], "environment": row["environment"], "class": row["class"],
            "owner": row["owner"], "method": row["method"], "issue": row["issue"],
            "gates": list(row["gates"]), "cases": list(row["cases"]),
            "casesByGate": {gate: list(row["casesByGate"][gate]) for gate in sorted(row["casesByGate"])},
            "status": row["status"]}


def compare(old, new):
    old_keys, new_keys = set(old["rows"]), set(new["rows"])
    added = [row_view(new["rows"][key]) for key in sorted(new_keys - old_keys)]
    removed = [row_view(old["rows"][key]) for key in sorted(old_keys - new_keys)]
    changes = []
    for identity in sorted(old_keys & new_keys):
        before, after = old["rows"][identity], new["rows"][identity]
        fields = {field: {"before": before[field], "after": after[field]}
                  for field in ("class", "owner", "method", "issue", "status") if before[field] != after[field]}
        moved_gates = {"added": sorted(set(after["gates"]) - set(before["gates"])),
                       "removed": sorted(set(before["gates"]) - set(after["gates"]))}
        moved_cases = []
        for gate in GATES:
            before_cases = old["placements"].get((identity, gate), set())
            after_cases = new["placements"].get((identity, gate), set())
            if before_cases != after_cases:
                moved_cases.append({"gate": gate, "added": sorted(after_cases - before_cases),
                                    "removed": sorted(before_cases - after_cases)})
        if fields or moved_gates["added"] or moved_gates["removed"] or moved_cases or before["cases"] != after["cases"]:
            change = {"id": identity[0], "environment": identity[1]}
            if fields:
                change["changed"] = fields
            if before["cases"] != after["cases"]:
                change["cases"] = {"before": list(before["cases"]), "after": list(after["cases"])}
            if moved_gates["added"] or moved_gates["removed"]:
                change["gates"] = moved_gates
            if moved_cases:
                change["caseMoves"] = moved_cases
            changes.append(change)

    # If a surviving row ID changed environment, report both complete sides as
    # a scoped replacement; never collapse them into an in-place edit.
    old_env = {name: {key[1] for key in keys} for name, keys in old["by_id"].items()}
    new_env = {name: {key[1] for key in keys} for name, keys in new["by_id"].items()}
    scope_changes = []
    for name in sorted(old_env.keys() & new_env.keys()):
        if old_env[name] != new_env[name]:
            scope_changes.append({"id": name, "before": [row_view(old["rows"][key]) for key in sorted(old["by_id"][name])],
                                  "after": [row_view(new["rows"][key]) for key in sorted(new["by_id"][name])]})

    affected = {"mvp": [], "stableFunctionality": []}
    for case in sorted(old["mvp"].keys() | new["mvp"].keys()):
        before, after = old["mvp"].get(case), new["mvp"].get(case)
        if before != after:
            affected["mvp"].append({"case": case,
                                    "before": compact_refs(before["rows"]) if before else [],
                                    "after": compact_refs(after["rows"]) if after else []})
    for kind in sorted(old["stable"].keys() | new["stable"].keys()):
        before, after = old["stable"].get(kind), new["stable"].get(kind)
        if before != after:
            affected["stableFunctionality"].append({"behavior": kind,
                                                     "before": compact_refs(before) if before else [],
                                                     "after": compact_refs(after) if after else []})
    return {"schema": "t12-matrix-change-review-v1", "added": added, "removed": removed,
            "changed": changes, "scopeChanges": scope_changes, "affected": affected}


def compact_refs(refs):
    return [{"id": identity[0], "environment": identity[1], "cases": list(cases)}
            for identity, cases in sorted(refs)]


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("old_report", help="older JSON report")
    parser.add_argument("new_report", help="newer JSON report")
    args = parser.parse_args(argv)
    try:
        result = compare(load_report(args.old_report), load_report(args.new_report))
    except InvalidReport as error:
        print(f"Invalid T12 matrix report: {error}", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
