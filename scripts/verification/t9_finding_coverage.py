#!/usr/bin/env python3
"""Reconcile synthetic T9 findings with decoded T12 evidence dispositions."""

from collections import defaultdict
import re


TOKEN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,95}\Z")
COMMIT = re.compile(r"[a-f0-9]{40}\Z")
SEVERITIES = {"low", "moderate", "high", "critical"}


class InvalidRecord(ValueError):
    """A synthetic record is malformed or has an unsupported shape."""


def _token(value):
    return type(value) is str and TOKEN.fullmatch(value) is not None


def _closed(value, keys):
    if type(value) is not dict or value.keys() != set(keys):
        raise InvalidRecord


def _header(value, keys):
    _closed(value, keys)
    if type(value["candidateSha"]) is not str or COMMIT.fullmatch(value["candidateSha"]) is None:
        raise InvalidRecord
    if not _token(value["scope"]):
        raise InvalidRecord


def reconcile(inventory, evidence, disposition_registry, authority_registry):
    """Return opaque finding/disposition references and stable reason codes only.

    Registry records are fixture inputs. This function does not approve an
    exception or establish real security-review authority.
    """
    _header(inventory, {"candidateSha", "scope", "findings"})
    if type(inventory["findings"]) is not list:
        raise InvalidRecord
    candidate, scope = inventory["candidateSha"], inventory["scope"]

    findings = {}
    for row in inventory["findings"]:
        _closed(row, {"findingRef", "severity"})
        if (not _token(row["findingRef"]) or type(row["severity"]) is not str
                or row["severity"] not in SEVERITIES):
            raise InvalidRecord
        prior = findings.get(row["findingRef"])
        if prior is not None and prior != row["severity"]:
            raise InvalidRecord
        findings[row["findingRef"]] = row["severity"]

    if type(evidence) is not list:
        raise InvalidRecord
    if disposition_registry is not None and type(disposition_registry) is not dict:
        raise InvalidRecord
    if authority_registry is not None and type(authority_registry) is not dict:
        raise InvalidRecord
    observations = defaultdict(list)
    unrelated = []
    verified_failures = []
    for receipt in evidence:
        _header(receipt, {"candidateSha", "scope", "result", "findingDispositions"})
        if receipt["result"] not in {"pass", "fail", "blocked"} or type(receipt["findingDispositions"]) is not list:
            raise InvalidRecord
        bound = receipt["candidateSha"] == candidate and receipt["scope"] == scope
        if receipt["result"] == "fail" and bound:
            verified_failures.append({"reasonCode": "VERIFIED_FAILURE"})
        for entry in receipt["findingDispositions"]:
            _closed(entry, {"findingRef", "dispositionRef"})
            if not _token(entry["findingRef"]) or not _token(entry["dispositionRef"]):
                raise InvalidRecord
            if entry["findingRef"] not in findings:
                unrelated.append({"findingRef": entry["findingRef"],
                                  "dispositionRef": entry["dispositionRef"],
                                  "reasonCode": "UNRELATED_DISPOSITION"})
            else:
                observations[entry["findingRef"]].append(
                    (entry["dispositionRef"], bound))

    rows = []
    has_failure = bool(verified_failures)
    has_pending = False
    for finding_ref, severity in sorted(findings.items()):
        refs = observations.get(finding_ref, [])
        unique_refs = sorted({ref for ref, _ in refs})
        if len(unique_refs) > 1:
            rows.append({"findingRef": finding_ref,
                         "reasonCode": "CONFLICTING_DUPLICATE"})
            has_pending = True
            continue
        if not refs:
            code = "UNRESOLVED_CRITICAL" if severity == "critical" else (
                "UNRESOLVED_HIGH" if severity == "high" else "MISSING_DISPOSITION")
            rows.append({"findingRef": finding_ref, "reasonCode": code})
            has_failure |= severity in {"critical", "high"}
            has_pending |= severity not in {"critical", "high"}
            continue
        disposition_ref = unique_refs[0]
        row = {"findingRef": finding_ref, "dispositionRef": disposition_ref}
        if not all(bound for _, bound in refs):
            row["reasonCode"] = "BINDING_MISMATCH"
            rows.append(row)
            has_pending = True
            continue
        if disposition_registry is None or authority_registry is None:
            row["reasonCode"] = "REGISTRY_UNAVAILABLE"
            rows.append(row)
            has_pending = True
            continue
        record = disposition_registry.get(disposition_ref)
        if record is None:
            row["reasonCode"] = "DISPOSITION_NOT_FOUND"
            rows.append(row)
            has_pending = True
            continue
        _closed(record, {"candidateSha", "scope", "findingRef", "severity", "status", "authorityRef"})
        if (record["candidateSha"] != candidate or record["scope"] != scope
                or record["findingRef"] != finding_ref or record["severity"] != severity):
            row["reasonCode"] = "BINDING_MISMATCH"
            rows.append(row)
            has_pending = True
            continue
        authority_ref = record["authorityRef"]
        authority = authority_registry.get(authority_ref) if _token(authority_ref) else None
        if authority is None:
            row["reasonCode"] = "MISSING_AUTHORITY"
            rows.append(row)
            has_pending = True
            continue
        _closed(authority, {"candidateSha", "scope", "dispositionRef", "authorized"})
        if (authority["candidateSha"] != candidate or authority["scope"] != scope
                or authority["dispositionRef"] != disposition_ref):
            row["reasonCode"] = "MISSING_AUTHORITY"
            rows.append(row)
            has_pending = True
            continue
        if type(authority["authorized"]) is not bool or not authority["authorized"]:
            row["reasonCode"] = "MISSING_AUTHORITY"
            rows.append(row)
            has_pending = True
            continue
        if record["status"] != "verified_remediation":
            row["reasonCode"] = ("UNRESOLVED_CRITICAL" if severity == "critical" else
                                 "UNRESOLVED_HIGH" if severity == "high" else
                                 "UNRESOLVED_FINDING")
            has_failure |= severity in {"critical", "high"}
            has_pending |= severity not in {"critical", "high"}
            rows.append(row)
            continue
        row["reasonCode"] = "VERIFIED_REMEDIATION"
        rows.append(row)

    status = "fail" if has_failure else "pending" if has_pending else "pass"
    return {"status": status, "findings": rows,
            "unrelatedDispositions": unrelated,
            "verifiedFailures": verified_failures}
