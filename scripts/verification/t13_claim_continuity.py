#!/usr/bin/env python3
"""Compare successive T13 guide-claim handoffs structurally.

This offline check matches only (path, claimId). Possible path moves are
review suggestions and do not establish claim continuity or release authority.
"""
from __future__ import annotations

import argparse
from datetime import date
import json
from pathlib import Path
import re
import sys

MAX_BYTES = 512 * 1024
MAX_RECORDS = 128
MAX_STRING = 256
SHA = re.compile(r"[0-9a-f]{40}\Z")
CLAIM_ID = re.compile(r"[a-z][a-z0-9-]{0,127}\Z")
GB_ID = re.compile(r"GB-T[0-9]{1,2}(?:\.[A-Z0-9]{1,8})+\Z")
SAFE_PATH = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*\Z")
SEMVER = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?\Z")
AUDIENCES = {"contributor", "administrator", "moderator", "end-user", "operator"}
STATUSES = {"planned", "unresolved", "supported"}
EVIDENCE_LEVELS = {"static", "synthetic", "integration", "independent-review", "real-discord", "real-godaddy"}
GUIDE_REQUIRED = {"issue", "path", "claimId", "ownerRole", "audience", "revision", "claimStatus", "evidenceIds"}
GUIDE_ALLOWED = GUIDE_REQUIRED | {"followUpIssue"}
EVIDENCE_FIELDS = {"id", "issue", "revision", "date", "environment", "level", "result", "ref"}


def _safe_relative_path(value):
    return (bool(SAFE_PATH.fullmatch(value)) and
            all(part not in {".", ".."} for part in value.split("/")))


def _valid_ref(value):
    if _safe_relative_path(value):
        return True
    prefix = "https://github.com/CompleteTech-DiscordApps/guildboard/"
    if not value.startswith(prefix):
        return False
    suffix = value[len(prefix):]
    number = r"[1-9][0-9]*"
    return bool(re.fullmatch(rf"(?:issues|pull)/{number}|actions/runs/{number}|commit/[0-9a-f]{{40}}|releases/tag/v{SEMVER.pattern[:-2]}", suffix))


class HandoffError(ValueError):
    """Malformed or out-of-bounds handoff."""


def _object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise HandoffError("duplicate JSON object key")
        result[key] = value
    return result


def _text(value, label, pattern=None):
    if not isinstance(value, str) or not value or len(value) > MAX_STRING:
        raise HandoffError("invalid " + label)
    if pattern and not pattern.fullmatch(value):
        raise HandoffError("invalid " + label)


def validate_handoff(data):
    if not isinstance(data, dict) or set(data) != {"schemaVersion", "guides", "evidence"}:
        raise HandoffError("handoff must contain schemaVersion, guides and evidence only")
    if data["schemaVersion"] != "1.0.0":
        raise HandoffError("unsupported schemaVersion")
    if not isinstance(data["guides"], list) or not isinstance(data["evidence"], list):
        raise HandoffError("guides and evidence must be arrays")
    if len(data["guides"]) > MAX_RECORDS or len(data["evidence"]) > MAX_RECORDS:
        raise HandoffError("handoff exceeds 128 guide or evidence entries")
    for item in data["guides"]:
        if not isinstance(item, dict) or set(item) - GUIDE_ALLOWED or not GUIDE_REQUIRED <= set(item):
            raise HandoffError("invalid guide entry fields")
        _text(item["issue"], "guide issue", GB_ID)
        _text(item["path"], "guide path")
        if not _safe_relative_path(item["path"]):
            raise HandoffError("unsafe guide path")
        _text(item["claimId"], "claimId", CLAIM_ID)
        _text(item["ownerRole"], "ownerRole")
        if not isinstance(item["audience"], str) or item["audience"] not in AUDIENCES:
            raise HandoffError("invalid audience")
        _text(item["revision"], "guide revision", SHA)
        if not isinstance(item["claimStatus"], str) or item["claimStatus"] not in STATUSES:
            raise HandoffError("invalid claimStatus")
        ids = item["evidenceIds"]
        if not isinstance(ids, list) or len(ids) > MAX_RECORDS or any(not isinstance(x, str) or not CLAIM_ID.fullmatch(x) for x in ids):
            raise HandoffError("invalid evidenceIds")
        if item["claimStatus"] == "unresolved" and "followUpIssue" in item:
            _text(item["followUpIssue"], "followUpIssue", GB_ID)
        if item["claimStatus"] != "unresolved" and "followUpIssue" in item:
            raise HandoffError("followUpIssue is only valid for unresolved claims")
    for item in data["evidence"]:
        if not isinstance(item, dict) or set(item) != EVIDENCE_FIELDS:
            raise HandoffError("invalid evidence entry fields")
        _text(item["id"], "evidence id", CLAIM_ID)
        _text(item["issue"], "evidence issue", GB_ID)
        _text(item["revision"], "evidence revision", SHA)
        for field in ("date", "environment", "level", "ref"):
            _text(item[field], "evidence " + field)
        if not _valid_ref(item["ref"]):
            raise HandoffError("invalid evidence ref")
        if not isinstance(item["level"], str) or item["level"] not in EVIDENCE_LEVELS:
            raise HandoffError("invalid evidence level")
        try:
            if date.fromisoformat(item["date"]).isoformat() != item["date"]:
                raise ValueError
        except ValueError as exc:
            raise HandoffError("invalid evidence date") from exc
        if not isinstance(item["result"], str) or item["result"] not in {"pass", "fail", "blocked"}:
            raise HandoffError("invalid evidence result")
    return data


def parse_handoff(source):
    """Validate a parsed handoff or load and validate a JSON file path."""
    if isinstance(source, dict):
        return validate_handoff(source)
    try:
        raw = Path(source).read_bytes()
    except (OSError, TypeError) as exc:
        raise HandoffError("handoff could not be read") from exc
    if len(raw) > MAX_BYTES:
        raise HandoffError("handoff exceeds 512 KiB")
    try:
        data = json.loads(raw.decode("utf-8"), object_pairs_hook=_object)
    except (UnicodeError, json.JSONDecodeError) as exc:
        raise HandoffError("handoff is not valid UTF-8 JSON") from exc
    return validate_handoff(data)


def _index(items, key):
    result = {}
    for item in items:
        result.setdefault(key(item), []).append(item)
    return result


def _ambiguous_claim_keys(index):
    counts = {}
    for (path, claim_id), records in index.items():
        counts[claim_id] = counts.get(claim_id, 0) + len(records)
    return [{"path": path, "claimId": claim_id}
            for (path, claim_id), records in sorted(index.items())
            if len(records) > 1 or counts[claim_id] > 1]


def _evidence_issues(data, side):
    evidence = _index(data["evidence"], lambda item: item["id"])
    issues = []
    for evidence_id in sorted(eid for eid, entries in evidence.items() if len(entries) > 1):
        issues.append({"side": side, "kind": "duplicate_evidence_id", "ids": [evidence_id]})
    for guide in data["guides"]:
        key = {"path": guide["path"], "claimId": guide["claimId"]}
        if guide["claimStatus"] == "unresolved" and not guide.get("followUpIssue"):
            issues.append({"side": side, **key, "kind": "unresolved_without_follow_up", "ids": []})
        missing = sorted({eid for eid in guide["evidenceIds"] if not evidence.get(eid)})
        ambiguous = sorted({eid for eid in guide["evidenceIds"] if len(evidence.get(eid, [])) > 1})
        if missing:
            issues.append({"side": side, **key, "kind": "missing", "ids": missing})
        if ambiguous:
            issues.append({"side": side, **key, "kind": "ambiguous", "ids": ambiguous})
        stale = sorted({eid for eid in guide["evidenceIds"] if guide["claimStatus"] == "supported"
                        and len(evidence.get(eid, [])) == 1
                        and evidence[eid][0]["revision"] != guide["revision"]})
        if stale:
            issues.append({"side": side, **key, "kind": "superseded_revision", "ids": stale})
        non_passing = sorted((eid, evidence[eid][0]["result"])
                             for eid in guide["evidenceIds"]
                             if guide["claimStatus"] == "supported"
                             and len(evidence.get(eid, [])) == 1
                             and evidence[eid][0]["result"] != "pass")
        if non_passing:
            issues.append({"side": side, **key, "kind": "non_passing",
                           "ids": [eid for eid, _ in non_passing],
                           "outcomes": {eid: result for eid, result in non_passing}})
        if guide["claimStatus"] == "supported" and not guide["evidenceIds"]:
            issues.append({"side": side, **key, "kind": "supported_without_evidence", "ids": []})
    return issues


def compare_handoffs(before, after):
    """Compare two records by exact (path, claimId), reporting human-review moves."""
    before, after = parse_handoff(before), parse_handoff(after)
    old = _index(before["guides"], lambda x: (x["path"], x["claimId"]))
    new = _index(after["guides"], lambda x: (x["path"], x["claimId"]))
    old_unique = {key: value[0] for key, value in old.items() if len(value) == 1}
    new_unique = {key: value[0] for key, value in new.items() if len(value) == 1}
    disappeared = sorted(old.keys() - new.keys())
    added = sorted(new.keys() - old.keys())
    changes = []
    for key in sorted(old_unique.keys() & new_unique.keys()):
        left, right = old_unique[key], new_unique[key]
        changed = {field: {"before": left[field], "after": right[field]}
                   for field in ("ownerRole", "audience") if left[field] != right[field]}
        if changed:
            changes.append({"path": key[0], "claimId": key[1], "fields": changed})
    moves = []
    for key in disappeared:
        destinations = [candidate for candidate in added if candidate[1] == key[1]]
        if destinations:
            moves.append({"from": {"path": key[0], "claimId": key[1]},
                          "to": [{"path": dest[0], "claimId": dest[1]} for dest in destinations],
                          "humanReviewRequired": True})
    return {
        "disappeared": [{"path": p, "claimId": c} for p, c in disappeared],
        "added": [{"path": p, "claimId": c} for p, c in added],
        "ambiguousBefore": _ambiguous_claim_keys(old),
        "ambiguousAfter": _ambiguous_claim_keys(new),
        "changes": changes,
        "evidenceIssues": _evidence_issues(before, "before") + _evidence_issues(after, "after"),
        "possibleMoves": moves,
    }


# Short alias for callers that already use the noun "compare".
compare = compare_handoffs


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", nargs="?")
    parser.add_argument("after", nargs="?")
    parser.add_argument("--self", dest="self_path", help="compare one handoff with itself")
    args = parser.parse_args(argv)
    try:
        if args.self_path:
            if args.before or args.after:
                parser.error("--self cannot be combined with positional handoffs")
            before = after = parse_handoff(args.self_path)
        elif args.before and args.after:
            before, after = parse_handoff(args.before), parse_handoff(args.after)
        else:
            parser.error("provide before and after handoffs, or use --self")
        print(json.dumps(compare_handoffs(before, after), sort_keys=True, separators=(",", ":")))
    except HandoffError as exc:
        print(json.dumps({"error": str(exc)}, sort_keys=True))
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
