#!/usr/bin/env python3
"""List unresolved T13 guide claims and route them through the local backlog.

From the repository root, run:
    python3 -B scripts/verification/t13_followup_routing.py
    python3 -B scripts/verification/t13_followup_routing.py --audience moderator

The report is a read-only snapshot. Issue state is unknown offline.
"""
import argparse
import json
from collections import defaultdict
from pathlib import Path
import sys


ROOT = Path(__file__).resolve().parents[2]
BACKLOG = "planning/guildboard-backlog.json"
REGISTERS = (
    "docs/evidence/GB-T13-01-02-T1-guide-claims.json",
    "docs/evidence/GB-T13-02-01-T1-guide-claims.json",
    "docs/evidence/GB-T13-02-02-T1-guide-claims.json",
)
AUDIENCES = {"contributor", "operator", "administrator", "moderator", "end-user"}


def _load_json(root, path):
    with (Path(root) / path).open(encoding="utf-8") as stream:
        return json.load(stream)


def _canonical_issues(backlog):
    if type(backlog) is not dict or type(backlog.get("items")) is not list:
        raise ValueError("backlog must contain an items array")
    by_id = defaultdict(list)
    for item in backlog["items"]:
        if type(item) is not dict or type(item.get("id")) is not str:
            raise ValueError("backlog items must be objects with string IDs")
        by_id[item["id"]].append(item)
    return by_id


def _followup(ref, source_issue, issues):
    if type(ref) is not str or not ref:
        return {"status": "absent", "stableId": ref if type(ref) is str else None,
                "nativeReference": None}
    if ref == source_issue:
        return {"status": "self-referential", "stableId": ref, "nativeReference": None}
    matches = issues.get(ref, [])
    if not matches:
        return {"status": "absent", "stableId": ref, "nativeReference": None}
    if len(matches) != 1:
        return {"status": "ambiguous", "stableId": ref, "nativeReference": None}
    github = matches[0].get("github")
    native = None
    if type(github) is dict and type(github.get("number")) is int and type(github.get("url")) is str:
        native = {"number": github["number"], "url": github["url"]}
    return {"status": "resolved", "stableId": ref, "nativeReference": native}


def build_worklist(registers, backlog, audience=None):
    """Build stable, deterministic routing rows from register and backlog data."""
    if audience is not None and audience not in AUDIENCES:
        raise ValueError(f"unknown audience {audience!r}")
    issues = _canonical_issues(backlog)
    rows = []
    for register_path, register in registers:
        if type(register) is not dict or type(register.get("guides")) is not list:
            raise ValueError(f"{register_path}: register must contain a guides array")
        for claim in register["guides"]:
            if type(claim) is not dict:
                raise ValueError(f"{register_path}: guide claim must be an object")
            if claim.get("claimStatus") != "unresolved":
                continue
            required = ("issue", "path", "claimId", "audience", "ownerRole")
            if any(type(claim.get(key)) is not str or not claim[key] for key in required):
                raise ValueError(f"{register_path}: unresolved claim lacks routing fields")
            if claim["audience"] not in AUDIENCES:
                raise ValueError(f"{register_path}: unknown claim audience {claim['audience']!r}")
            if audience is not None and claim["audience"] != audience:
                continue
            route = _followup(claim.get("followUpIssue"), claim["issue"], issues)
            rows.append({
                "followUp": route,
                "audience": claim["audience"],
                "ownerRole": claim["ownerRole"],
                "location": {
                    "register": register_path,
                    "guidePath": claim["path"],
                    "claimId": claim["claimId"],
                },
                "sourceIssue": claim["issue"],
                "currentIssueState": "unknown (offline)",
            })
    rows.sort(key=lambda row: (
        row["followUp"]["stableId"] or "",
        row["location"]["guidePath"],
        row["location"]["claimId"],
        row["sourceIssue"],
        row["location"]["register"],
    ))
    return {"items": rows}


def load_worklist(root=ROOT, audience=None):
    try:
        backlog = _load_json(root, BACKLOG)
        registers = [(path, _load_json(root, path)) for path in REGISTERS]
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"cannot read local routing inputs: {error}") from error
    return build_worklist(registers, backlog, audience)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0], allow_abbrev=False)
    parser.add_argument("--audience", choices=sorted(AUDIENCES), help="exact guide audience")
    args = parser.parse_args(argv)
    try:
        result = load_worklist(audience=args.audience)
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"Cannot report T13 guide follow-ups: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
