"""Offline conformance controls for the proposed T12 contract.

The structural decoder is shared with offline tools; the remaining models are not release gates.
The authored observations simulate independent instrumentation.
"""

import copy
import hashlib
import json
import os
import re
import subprocess
import sys
import unittest
from dataclasses import dataclass, replace
from enum import Enum
from functools import cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import test_t13_release_contract as t13
from scripts.verification import t12_receipt_codec as codec
from scripts.verification.t12_receipt_codec import (
    CLASS_BY_ROW, CLEANUP, EXTERNAL, METADATA, RESULTS, STATES,
    check_depth, closed, count, decode_json, hex_value, instant, invalid_constant, require,
    token, unique_array, unique_object, validate_metadata, validate_receipt, validate_version,
)


FIXTURES = ROOT / "docs/specifications/fixtures"
CANDIDATE = "1" * 40
DATE = "2026-11-17T00:00:00Z"
SECURITY_INPUTS = {
    "threat-model", "authorization-negative", "dependency-license-lockfile",
    "secret-static-triage", "upload-import", "independent-security-review",
}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_object,
                      parse_constant=invalid_constant)


def assess_fixture(claim, observation, scenario):
    closed(claim, "id scenario state cleanup expected result")
    closed(observation, "run signalSource values")
    require(claim["id"] == observation["run"] and claim["scenario"] == scenario["id"])
    require(claim["state"] in STATES and claim["cleanup"] in CLEANUP)
    require(claim["result"] in RESULTS)
    require(observation["signalSource"].startswith("synthetic-"))
    require(type(claim["expected"]) is list)
    closed(observation["values"], " ".join(scenario["signals"]))
    actual = [observation["values"][signal] for signal in scenario["signals"]]
    for value in actual + claim["expected"]:
        count(value)
    require(len(claim["expected"]) == len(actual))
    if claim["expected"] != actual:
        return "fail"
    if scenario["id"] == "E07" and observation["values"]["integratedLossStop"]:
        return "fail"
    if scenario["id"] == "E08":
        if observation["values"]["verifiedFailures"]:
            return "fail"
        if any(actual):
            return "blocked"
    if claim["state"] != "completed" or claim["cleanup"] not in {"verified", "untouched"}:
        return "blocked"
    return "pass"


def encode(record):
    return json.dumps(record, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Outcome(Enum):
    VERIFIED_PASS = "pass"
    VERIFIED_FAIL = "fail"
    INELIGIBLE = "ineligible"


@dataclass(frozen=True)
class Qualification:
    key: tuple
    candidate: str
    scope: str
    checked_at: str
    outcome: Outcome
    receipt_sha256: str


@dataclass(frozen=True)
class AuthorityRegistry:
    # Independently supplied policy selects an issuer for each purpose and grant.
    issuers: dict
    grants: dict


def current_grant(registry, ref, purpose, subject, current, since=None):
    if not valid_authorities(registry):
        return False
    issuer = registry.issuers.get((purpose, ref))
    grant = registry.grants.get(ref)
    if issuer is None or grant is None:
        return False
    try:
        closed(grant, "subject authorityRef issuedAt expiresAt decision")
        token(grant["authorityRef"])
        token(grant["decision"])
        require(grant["decision"] in {"approved", "withdrawn"})
        issued, expires = instant(grant["issuedAt"]), instant(grant["expiresAt"])
        return (grant["authorityRef"] == issuer and encode(grant["subject"]) == encode(subject)
                and grant["decision"] == "approved" and issued <= (since or current) <= current < expires)
    except (TypeError, ValueError):
        return False


def valid_authorities(registry):
    return (type(registry) is AuthorityRegistry and type(registry.issuers) is dict
            and type(registry.grants) is dict)


def qualifies(data, key, registry, artifact, observation, inventory, trusted_time, authorities):
    record = validate_receipt(data)
    require(type(key) is tuple and len(key) == 2)
    requirement, row = key
    token(requirement)
    token(row)
    require(row in CLASS_BY_ROW)
    require(all(item is not None for item in (
        registry, artifact, observation, inventory, trusted_time, authorities)), "DEPENDENCY_UNAVAILABLE")
    require(valid_authorities(authorities), "DEPENDENCY_UNAVAILABLE")
    require(type(registry) is dict and key in registry)
    approval = registry[key]
    closed(approval, "metadata runId artifactSha256 resultObserver cleanupObserver authorityRef resourceful "
                     "configurationRef supportedConfiguration prerequisiteRefs freshUntil projection")
    validate_metadata(approval["metadata"])
    hex_value(approval["artifactSha256"], 64)
    for field in ("runId", "resultObserver", "cleanupObserver", "authorityRef", "configurationRef"):
        token(approval[field])
    require(approval["resultObserver"] != approval["cleanupObserver"])
    require(approval["metadata"]["verifierRef"] not in
            {approval["resultObserver"], approval["cleanupObserver"]})
    require(type(approval["resourceful"]) is bool and type(approval["supportedConfiguration"]) is bool)
    require(type(approval["prerequisiteRefs"]) is list)
    for ref in approval["prerequisiteRefs"]:
        token(ref)
    unique_array(approval["prerequisiteRefs"], minimum=1)
    require(type(approval["projection"]) is list and len(approval["projection"]) == 2)
    token(approval["projection"][0])
    require(type(approval["projection"][1]) is str and t13.safe_ref(approval["projection"][1]))
    closed(observation, "requirementId gateRow runId observerRef candidateSha environmentId configurationRef artifactSha256 executionState result")
    closed(inventory, "requirementId gateRow runId observerRef candidateSha environmentId configurationRef artifactSha256 cleanup ownedCreated "
                      "ownedRemaining foreignSentinel")
    for observed in (observation, inventory):
        hex_value(observed["candidateSha"], 40)
        hex_value(observed["artifactSha256"], 64)
        for field in ("requirementId", "gateRow", "runId", "observerRef", "environmentId", "configurationRef"):
            token(observed[field])
    for observed, field, allowed in (
        (observation, "executionState", STATES), (observation, "result", RESULTS),
        (inventory, "cleanup", CLEANUP),
    ):
        token(observed[field])
        require(observed[field] in allowed)
    for value in (inventory["ownedCreated"], inventory["ownedRemaining"], inventory["foreignSentinel"]):
        count(value)
    require(type(artifact) is bytes)
    evidence = record["evidence"]
    current = instant(trusted_time)
    executed = instant(evidence["executedAt"])
    binding = {"requirementId": record["requirementId"], "gateRow": record["gateRow"],
               "runId": record["runId"], "candidateSha": evidence["candidateSha"],
               "environmentId": record["environmentId"], "configurationRef": approval["configurationRef"],
               "artifactSha256": record["artifactSha256"]}
    cleanup = "verified" if approval["resourceful"] else "untouched"
    refs = [("qualification", approval["authorityRef"]),
            *(("prerequisite", ref) for ref in approval["prerequisiteRefs"])]
    require(all(ref in authorities.grants and (purpose, ref) in authorities.issuers
                for purpose, ref in refs), "DEPENDENCY_UNAVAILABLE")
    subject = [*key, digest(encode(approval))]
    outcome = Outcome.INELIGIBLE
    if (
        (record["requirementId"], record["gateRow"]) == key
        and evidence["evidenceClass"] == CLASS_BY_ROW[row]
        and encode({key: evidence[key] for key in METADATA.split()}) == encode(approval["metadata"])
        and approval["supportedConfiguration"]
        and current < instant(approval["freshUntil"])
        and current_grant(authorities, approval["authorityRef"], "qualification", subject, current, executed)
        and all(current_grant(authorities, ref, "prerequisite", [ref, *subject], current, executed)
                for ref in approval["prerequisiteRefs"])
        and record["runId"] == approval["runId"]
        and record["artifactSha256"] == approval["artifactSha256"] == digest(artifact)
        and all(observation[key] == inventory[key] == value for key, value in binding.items())
        and observation["observerRef"] == approval["resultObserver"]
        and inventory["observerRef"] == approval["cleanupObserver"]
        and record["executionState"] == observation["executionState"] == "completed"
        and record["cleanup"] == inventory["cleanup"]
        and evidence["result"] == observation["result"]
    ):
        if evidence["result"] == "fail":
            outcome = Outcome.VERIFIED_FAIL
        elif (evidence["result"] == "pass" and inventory["cleanup"] == cleanup
              and inventory["ownedRemaining"] == 0 and inventory["foreignSentinel"] == 1
              and (approval["resourceful"] or inventory["ownedCreated"] == 0)):
            outcome = Outcome.VERIFIED_PASS
    return Qualification(key, evidence["candidateSha"], evidence["scope"], trusted_time, outcome, digest(data))


def disposition_resolved(finding, candidate, scope, current, records, artifacts, authorities):
    if type(records) is not dict:
        return False
    finding_ref, severity, receipt_sha, ref = finding
    record = records.get(ref)
    if record is None:
        return False
    closed(record, "findingRef candidateSha scope severity receiptSha256 approverRef authorityRef "
                   "evidenceRef evidenceSha256 exceptionRef exceptionPermissionRef")
    binding = {"findingRef": finding_ref, "candidateSha": candidate, "scope": scope,
               "severity": severity, "receiptSha256": receipt_sha, "dispositionRef": ref,
               "approverRef": record["approverRef"]}
    for field in ("approverRef", "authorityRef", "evidenceRef"):
        token(record[field])
    raw = artifacts.get(record["evidenceRef"])
    if not (type(raw) is bytes and digest(raw) == record["evidenceSha256"]
            and all(record[name] == binding[name] for name in binding if name != "dispositionRef")
            and record["approverRef"] == authorities.issuers.get(("disposition", record["authorityRef"]))
            and current_grant(authorities, record["authorityRef"], "disposition",
                              [ref, digest(encode(record))], current)):
        return False
    observed = decode_json(raw, 4096)
    if record["exceptionRef"] == "":
        closed(observed, "binding state remediationRef remediationSha256")
        token(observed["remediationRef"])
        remediation = artifacts.get(observed["remediationRef"])
        if (observed["binding"] != binding or observed["state"] != "closed"
                or record["exceptionPermissionRef"] != "" or type(remediation) is not bytes
                or digest(remediation) != observed["remediationSha256"]):
            return False
        verified = decode_json(remediation, 4096)
        closed(verified, "binding result checkRef authorityRef")
        token(verified["checkRef"])
        token(verified["authorityRef"])
        return (
            verified["binding"] == binding and verified["result"] == "verified-remediated"
            and authorities.issuers.get(("remediation-review", verified["authorityRef"])) != record["approverRef"]
            and current_grant(authorities, verified["authorityRef"], "remediation-review",
                              [observed["remediationRef"], digest(remediation)], current)
        )

    for name in ("exceptionRef", "exceptionPermissionRef"):
        token(record[name])
    exception_bytes = artifacts.get(record["exceptionRef"])
    if type(exception_bytes) is not bytes:
        return False
    exception = decode_json(exception_bytes, 4096)
    check_depth(exception)
    require(type(exception) is dict)
    validate_version(exception)
    closed(exception, "version scope severity approverRef rationale controls expiresAt closureCriteria")
    for field in ("scope", "severity", "approverRef", "closureCriteria"):
        token(exception[field])
    require(type(exception["rationale"]) is str and re.fullmatch(r"[ -~]{1,240}", exception["rationale"]))
    require(type(exception["controls"]) is list)
    for control in exception["controls"]:
        token(control)
    unique_array(exception["controls"], minimum=1)
    closed(observed, "binding state controls closureCriteria exceptionSha256")
    permission_ref = record["exceptionPermissionRef"]
    return (
        all(exception[name] == binding[name] for name in ("scope", "severity", "approverRef"))
        and current < instant(exception["expiresAt"])
        and observed["binding"] == binding
        and observed["state"] == "exception-verified"
        and observed["controls"] == exception["controls"]
        and observed["closureCriteria"] == exception["closureCriteria"]
        and observed["exceptionSha256"] == digest(exception_bytes)
        and authorities.issuers.get(("exception-policy", permission_ref)) != record["approverRef"]
        and current_grant(authorities, permission_ref, "exception-policy",
                          [binding, digest(exception_bytes)], current)
    )


def passing(*args):
    return qualifies(*args).outcome is Outcome.VERIFIED_PASS


@dataclass(frozen=True)
class EvidenceSources:
    registry: dict
    receipt_refs: dict
    receipts: dict
    artifacts: dict
    observations: dict
    inventories: dict
    time: str
    authorities: AuthorityRegistry


def qualified_receipt(key, sources):
    require(type(sources) is EvidenceSources and valid_authorities(sources.authorities), "DEPENDENCY_UNAVAILABLE")
    require(all(type(container) is dict for container in (
        sources.registry, sources.receipt_refs, sources.receipts, sources.artifacts,
        sources.observations, sources.inventories,
    )), "DEPENDENCY_UNAVAILABLE")
    ref = sources.receipt_refs.get(key)
    approval = sources.registry.get(key)
    if ref is None or approval is None:
        return None, None
    require(type(ref) is str and t13.safe_ref(ref))
    raw = sources.receipts.get(ref)
    if raw is None:
        return None, None
    require(type(approval) is dict and type(approval.get("metadata")) is dict)
    artifact_ref = approval["metadata"].get("artifactRef")
    token(artifact_ref)
    item = qualifies(raw, key, sources.registry, sources.artifacts.get(artifact_ref),
                     sources.observations.get(key), sources.inventories.get(key), sources.time, sources.authorities)
    return (item, validate_receipt(raw)) if approval["projection"][1] == ref else (None, None)


def findings_resolved(keys, receipts, candidate, scope, sources, findings, dispositions):
    if type(findings) is not dict:
        return False
    closed(findings, "authorityRef candidateSha scope receiptSha256s findings")
    current = instant(sources.time)
    require(type(findings["findings"]) is list)
    token(findings["authorityRef"])
    refs = {}
    for receipt_sha, record in receipts:
        for item in record["evidence"]["findingDispositions"]:
            identity = (receipt_sha, item["findingRef"])
            refs[identity] = item["dispositionRef"]
    expected = {}
    for item in findings["findings"]:
        closed(item, "findingRef severity receiptSha256 dispositionRef")
        for name in ("findingRef", "severity", "dispositionRef"):
            token(item[name])
        hex_value(item["receiptSha256"], 64)
        require(item["severity"] in {"critical", "high", "medium", "low", "informational"})
        identity = (item["receiptSha256"], item["findingRef"])
        require(identity not in expected)
        expected[identity] = item["dispositionRef"]
    return (
        findings["candidateSha"] == candidate and findings["scope"] == scope
        and findings["receiptSha256s"] == [receipt_sha for receipt_sha, _ in receipts]
        and refs == expected
        and current_grant(sources.authorities, findings["authorityRef"], "finding-inventory",
                          [sorted(keys), digest(encode(findings))], current)
        and all(disposition_resolved((item["findingRef"], item["severity"], item["receiptSha256"],
                                      item["dispositionRef"]), candidate, scope, current,
                                     dispositions, sources.artifacts, sources.authorities)
                for item in findings["findings"] if item["severity"] in {"critical", "high"})
    )


SECURITY_KEYS = {(name, "review" if name == "independent-security-review" else "hosted")
                 for name in SECURITY_INPUTS}


def matrix_outcome(required_keys, sources, candidate, scope, findings, dispositions, coverage=None,
                   security_keys=SECURITY_KEYS):
    """Re-resolve every selected row from the current independent sources."""
    if coverage is not None and not coverage.keys() <= required_keys:
        return "blocked"
    keys = required_keys | security_keys
    eligible, receipts = {}, []
    for key in sorted(keys):
        try:
            item, record = qualified_receipt(key, sources)
            if coverage is not None and key in coverage and record is not None:
                native_issue, behaviors = coverage[key]
                evidence = record["evidence"]
                coverage_artifact = decode_json(sources.artifacts[evidence["artifactRef"]], 16384)
                closed(coverage_artifact, "synthetic requirement row passedCases failedCases result")
                passed = coverage_artifact["passedCases"]
                failed = coverage_artifact["failedCases"]
                for cases in (passed, failed):
                    require(type(cases) is list)
                    for case in cases:
                        token(case)
                    unique_array(cases)
                require(not set(passed) & set(failed))
                if (evidence["nativeIssue"] != native_issue or coverage_artifact["synthetic"] is not True
                        or [coverage_artifact["requirement"], coverage_artifact["row"]] != list(key)
                        or coverage_artifact["result"] != evidence["result"]):
                    continue
                if (item.outcome is Outcome.VERIFIED_PASS and (failed or not behaviors <= set(passed))
                        or item.outcome is Outcome.VERIFIED_FAIL and not behaviors & set(failed)):
                    continue
        except ValueError:
            continue
        if item is not None and item.candidate == candidate and item.scope == scope:
            eligible[key] = item.outcome
            receipts.append((item.receipt_sha256, record))
    if Outcome.VERIFIED_FAIL in eligible.values():
        return "fail"
    if not required_keys or any(eligible.get(key) is not Outcome.VERIFIED_PASS for key in keys):
        return "blocked"
    try:
        return "pass" if findings_resolved(keys, receipts, candidate, scope, sources, findings, dispositions) else "blocked"
    except ValueError:
        return "blocked"


T13_LEVELS = {
    "fixture": "synthetic", "local_integration": "integration", "hosted_ci": "integration",
    "independent_review": "independent-review", "real_discord": "real-discord",
    "real_godaddy": "real-godaddy",
}

T13_GATE_RECORDS = {
    "GB-T13.G1": {("discord-startup", "GB-T12.MVP1", "real-discord")},
    "GB-T13.G2": {("production-smoke", "GB-T13.G2", "real-godaddy"),
                 ("production-recovery", "GB-T13.G2", "real-godaddy")},
    "GB-T13.G3": {("production-smoke", "GB-T13.G2", "real-godaddy")},
}

MVP_BEHAVIORS = {
    "activity-startup", "authenticated-guild", "moderator-role", "whiteboard",
    "simultaneous-moderators", "read-only-viewer", "backend-permissions",
    "live-sync", "save-board", "board-lock", "reconnect", "security-negatives",
}
DISCORD_ROWS = {row for row in EXTERNAL if row.startswith("discord-")}


def gate_coverage(gate, clients, selected=()):
    mvp = {
        ("integrated", "hosted"): (455, MVP_BEHAVIORS),
        **{("discord-startup", row): (455, {"activity-startup", "authenticated-guild"}) for row in clients},
    }
    production = {
        ("production-network", "vps-network"): (353, {"https", "wss", "heartbeat", "private-data-plane",
            "tls-chain", "tls-renewal", "idle-below-threshold", "idle-above-threshold", "reconnect-restart",
            "firewall-isolation", "sql-asset-isolation", "large-message", "oversize-denial"}),
        ("production-smoke", "vps-network"): (457, {"https-wss", "monitoring", "rollback", "smoke"}),
        ("production-recovery", "vps-recovery"): (457, {"isolated-restore", "rpo-rto", "continuity", "backup-recovery-objectives"}),
        ("credentials-recovery", "vps-recovery"): (378, {"credential-restore", "retired-credential-denied"}),
        ("platform-network", "vps-network"): (414, {"platform-network", "https", "wss", "idle-below-threshold", "idle-above-threshold"}),
        ("bounded-load", "vps-load"): (414, {"bounded-load", "resource-budget", "safety-stop",
            "capacity-durable-ack-latency", "process-restart-under-load", "reconnect-latency"}),
        ("deployed-build-smoke", "vps-network"): (417, {"verified-build", "smoke", "https-wss"}),
        **{("production-discord", row): (353, {"activity-startup", "mapped-proxy", "upgrade", "reconnect",
              "large-message", "oversize-denial", "resync-without-acceptance"}) for row in clients},
        **{("deployed-client-smoke", row): (417, {"verified-build", "deployed-client-journey",
              "activity-startup", "authenticated-guild", "mapped-proxy", "reconnect"}) for row in clients},
    }
    if gate == "GB-T13.G1":
        return mvp
    if gate == "GB-T13.G2":
        return production
    browser = "hosted" if ("browser-e2e", "hosted") in selected else "local"
    return {
        **mvp, **production,
        ("integrated", "hosted"): (455, MVP_BEHAVIORS | {"modes", "moderation", "import-export", "recovery"}),
        ("harness", "offline"): (393, {"owned-setup", "invalid-config", "interrupted-cleanup"}),
        ("browser-e2e", browser): (396, {"controlled-launch", "ready", "auth", "cancel", "navigation",
            "policy-feedback", "reconnect", "drafts", "accessible-controls"}),
        **{("sdk-launch", row): (396, {"actual-launch", "sdk-compatibility"}) for row in clients},
        ("isolation", "hosted"): (403, {"tenant-isolation", "content-scope"}),
        ("convergence", "hosted"): (407, {"idempotency", "concurrent-convergence"}),
        ("recovery", "vps-recovery"): (410, {"recovery-inventories", "deletion-fences"}),
        ("release-fence", "hosted"): (400, {"release-fence"}),
        ("availability", "vps-network"): (364, {"complete-utc-month", "counts-incidents-gaps",
            "representative-end-to-end-read-and-write"}),
        ("regression", "hosted"): (417, {"regression", "verified-build", "accessibility"}
            | MVP_BEHAVIORS | {"modes", "moderation", "import-export", "recovery"}),
        **{("accessibility-" + row.removeprefix("discord-web-").removeprefix("discord-"), row):
           (414, {"manual-at", "keyboard", "screen-reader", "accessible-task-coverage"}) for row in clients},
    }


def literal_gate_expectations(gate, clients, browser="local"):
    """Independent accepted-case oracle; never derive from either floor helper.

    Pin T12 release/rerun handoff and the committed regression matrix, including
    all MVP cases literally so shared implementation constants cannot erase them.
    """
    mvp = {"activity-startup", "authenticated-guild", "moderator-role", "whiteboard",
           "simultaneous-moderators", "read-only-viewer", "backend-permissions", "live-sync",
           "save-board", "board-lock", "reconnect", "security-negatives"}
    stable = {"modes", "moderation", "import-export", "recovery"}
    rows = {
        ("integrated", "hosted"): (455, mvp),
        **{("discord-startup", client): (455, {"activity-startup", "authenticated-guild"})
           for client in clients},
    }
    if gate == "GB-T13.G1":
        return rows
    production = {
        ("production-network", "vps-network"): (353, {"https", "wss", "heartbeat", "private-data-plane",
            "tls-chain", "tls-renewal", "idle-below-threshold", "idle-above-threshold", "reconnect-restart",
            "firewall-isolation", "sql-asset-isolation", "large-message", "oversize-denial"}),
        ("production-smoke", "vps-network"): (457, {"https-wss", "monitoring", "rollback", "smoke"}),
        ("production-recovery", "vps-recovery"): (457, {"isolated-restore", "rpo-rto", "continuity",
            "backup-recovery-objectives"}),
        ("credentials-recovery", "vps-recovery"): (378, {"credential-restore", "retired-credential-denied"}),
        ("platform-network", "vps-network"): (414, {"platform-network", "https", "wss",
            "idle-below-threshold", "idle-above-threshold"}),
        ("bounded-load", "vps-load"): (414, {"bounded-load", "resource-budget", "safety-stop",
            "capacity-durable-ack-latency", "process-restart-under-load", "reconnect-latency"}),
        ("deployed-build-smoke", "vps-network"): (417, {"verified-build", "smoke", "https-wss"}),
        **{("production-discord", client): (353, {"activity-startup", "mapped-proxy", "upgrade", "reconnect",
            "large-message", "oversize-denial", "resync-without-acceptance"}) for client in clients},
        **{("deployed-client-smoke", client): (417, {"verified-build", "deployed-client-journey",
            "activity-startup", "authenticated-guild", "mapped-proxy", "reconnect"}) for client in clients},
    }
    if gate == "GB-T13.G2":
        return production
    return {**rows, **production,
        ("integrated", "hosted"): (455, mvp | stable),
        ("harness", "offline"): (393, {"owned-setup", "invalid-config", "interrupted-cleanup"}),
        ("browser-e2e", browser): (396, {"controlled-launch", "ready", "auth", "cancel", "navigation",
            "policy-feedback", "reconnect", "drafts", "accessible-controls"}),
        **{("sdk-launch", client): (396, {"actual-launch", "sdk-compatibility"}) for client in clients},
        ("isolation", "hosted"): (403, {"tenant-isolation", "content-scope"}),
        ("convergence", "hosted"): (407, {"idempotency", "concurrent-convergence"}),
        ("recovery", "vps-recovery"): (410, {"recovery-inventories", "deletion-fences"}),
        ("release-fence", "hosted"): (400, {"release-fence"}),
        ("availability", "vps-network"): (364, {"complete-utc-month", "counts-incidents-gaps",
            "representative-end-to-end-read-and-write"}),
        ("regression", "hosted"): (417, {"regression", "verified-build", "accessibility"} | mvp | stable),
        **{("accessibility-" + client.removeprefix("discord-web-").removeprefix("discord-"), client):
            (414, {"manual-at", "keyboard", "screen-reader", "accessible-task-coverage"}) for client in clients},
    }


@cache
def native_plan():
    return read_json(ROOT / "planning/guildboard-backlog.json")["items"]


@cache
def native_gate_dependencies(gate):
    return frozenset(next(item["dependencies"] for item in native_plan() if item["id"] == gate))


@cache
def canonical_native_issue(number):
    return next((item["id"] for item in native_plan() if item["github"]["number"] == number), None)


def t13_projection(key, candidate, scope, sources, issue_map):
    if type(issue_map) is not dict:
        return None
    try:
        qualification, record = qualified_receipt(key, sources)
    except ValueError:
        return None
    if (qualification is None or qualification.outcome is not Outcome.VERIFIED_PASS
            or qualification.candidate != candidate or qualification.scope != scope):
        return None
    evidence = record["evidence"]
    level = T13_LEVELS.get(evidence["evidenceClass"])
    issue = issue_map.get(evidence["nativeIssue"])
    if level is None or issue is None or issue != canonical_native_issue(evidence["nativeIssue"]):
        return None
    identifier, ref = sources.registry[key]["projection"]
    entry = {"id": identifier, "issue": issue, "revision": evidence["candidateSha"],
             "date": evidence["executedAt"][:10], "environment": evidence["environment"],
             "level": level, "result": "pass", "ref": ref}
    return entry if t13.valid_record(entry) else None


def t13_handoff(bundle, sources, gate_registry, issue_map, findings, dispositions,
                approvals, native_decisions, historical):
    if (type(sources) is not EvidenceSources or type(bundle) is not t13.Bundle
            or type(gate_registry) is not dict or type(approvals) is not dict
            or type(native_decisions) is not dict):
        return "pending"
    if (verified := t13.verified_bundle(bundle)) is None:
        return "pending"
    manifest, identity = verified
    gate, candidate = manifest["gate"], identity["revision"]
    selected = gate_registry.get(gate)
    if selected is None:
        return "pending"
    try:
        closed(selected, "authorityRef candidateSha scope matrixKeys projectionKeys prerequisiteRefs clientRows clientScopeRef")
        current = instant(sources.time)
        for name in ("matrixKeys", "projectionKeys"):
            keys = selected[name]
            require(type(keys) is list and all(type(key) in {tuple, list} and len(key) == 2 for key in keys))
            for requirement, row in keys:
                token(requirement)
                token(row)
                require(row in CLASS_BY_ROW)
            unique_array([tuple(key) for key in keys], minimum=1, maximum=128)
        require(type(selected["prerequisiteRefs"]) is list)
        for ref in selected["prerequisiteRefs"]:
            token(ref)
        unique_array(selected["prerequisiteRefs"], minimum=1)
        clients = selected["clientRows"]
        require(type(clients) is list)
        for row in clients:
            token(row)
            require(row in DISCORD_ROWS)
        unique_array(clients, minimum=1)
        token(selected["clientScopeRef"])
        token(selected["scope"])
        token(selected["authorityRef"])
    except ValueError:
        return "pending"
    required = {tuple(key) for key in selected["matrixKeys"]}
    projected = [tuple(key) for key in selected["projectionKeys"]]
    scope = selected["scope"]
    minimum = gate_coverage(gate, clients, required)
    security_keys = set() if gate == "GB-T13.G2" else SECURITY_KEYS
    matrix_subject = [gate, digest(encode(selected))]
    if (selected["candidateSha"] != candidate or not projected
            or not minimum.keys() <= required
            or not {row for _, row in required if row in DISCORD_ROWS} <= set(clients)
            or not current_grant(sources.authorities, selected["clientScopeRef"], "release-client-scope",
                                 [gate, candidate, scope, sorted(clients)], current)
            or set(selected["prerequisiteRefs"]) != native_gate_dependencies(gate)
            or not set(projected) <= required
            or not current_grant(sources.authorities, selected["authorityRef"], "gate-matrix", matrix_subject, current)
            or not all(current_grant(sources.authorities, ref, "gate-prerequisite", [ref, *matrix_subject], current)
                       for ref in selected["prerequisiteRefs"])
            or matrix_outcome(required, sources, candidate, scope, findings, dispositions, minimum,
                              security_keys) != "pass"):
        return "pending"
    evidence = [t13_projection(key, candidate, scope, sources, issue_map) for key in projected]
    if (any(row is None for row in evidence) or manifest["evidence"] != evidence
            or not T13_GATE_RECORDS[gate] <= {(row["id"], row["issue"], row["level"])
                                             for key, row in zip(projected, evidence)
                                             if key in minimum and key[0] == row["id"]}
            or len({row["ref"] for row in evidence}) != len(evidence)
            or (gate != "GB-T13.G2" and t13.release_gate(identity["version"]) != gate)):
        return "pending"
    bundle_ref = identity["manifestSha256"]
    approval = approvals.get(bundle_ref)
    decision = native_decisions.get(bundle_ref)
    if (not t13.valid_approval(approval, manifest, identity)
            or not t13.valid_native_decision(decision, manifest, identity)
            or not current_grant(sources.authorities, "t13-approval", "release-approval",
                                 [bundle_ref, digest(encode(approval))], current)
            or not current_grant(sources.authorities, "t13-native", "native-decision",
                                 [bundle_ref, digest(encode(decision)), manifest["provenanceRef"]], current)):
        return "pending"
    if gate == "GB-T13.G3" and (type(historical) is not t13.State
            or not t13.valid_current(historical)
            or not t13.verified_mvp_publication(historical, manifest)
            or (t13.release_gate(historical.current["version"]) == "GB-T13.G1"
                and identity["version"] != "1.0.0")
            or not current_grant(sources.authorities, "t13-mvp", "accepted-mvp",
                                 historical.designated_mvp, current)):
        return "pending"
    return "verified"


class VerificationEvidenceContractTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = read_json(FIXTURES / "GB-T12-S1-scenarios.json")
        cls.scenarios = {row["id"]: row for row in cls.fixture["scenarios"]}
        cls.claims = {row["id"]: row for row in cls.fixture["claims"]}
        cls.observations = {row["run"]: row for row in cls.fixture["observations"]}
        cls.reviewed = {
            "candidateSha": CANDIDATE, "nativeIssue": 393, "scenarioIds": ["E01"],
            "limitations": "Synthetic only.",
            "executedAt": DATE,
            "method": "offline-unit", "environment": "synthetic-v1", "scope": "test-only",
            "artifactVersions": [{"artifactRef": "corpus", "version": "v1"}],
            "verifierRef": "synthetic-verifier", "artifactRef": "synthetic-valid",
            "findingDispositions": [],
        }

    def receipt(self):
        artifact = encode(self.observations["valid"])
        record = {
            "version": 1, "requirementId": "harness", "gateRow": "offline", "environmentId": "synthetic-v1",
            "runId": "valid", "executionState": "completed", "cleanup": "verified",
            "artifactSha256": digest(artifact),
            "evidence": {
                **copy.deepcopy(self.reviewed), "version": 1,
                "evidenceClass": "fixture", "result": "pass", "limitations": "Synthetic only.",
            },
        }
        return record, artifact

    def test_scope_and_contract_references(self):
        closed(self.fixture, "version status scenarios claims operationControls observations handoffMatrix")
        self.assertEqual((self.fixture["version"], self.fixture["status"]), (1, "synthetic-only"))
        self.assertEqual(list(self.scenarios), [f"E{index:02}" for index in range(1, 9)])
        self.assertEqual(len(self.scenarios), len(self.fixture["scenarios"]))
        self.assertEqual(len(self.claims), len(self.fixture["claims"]))
        self.assertEqual(len(self.observations), len(self.fixture["observations"]))
        self.assertEqual(self.claims.keys(), self.observations.keys())
        self.assertEqual({claim["scenario"] for claim in self.claims.values()}, self.scenarios.keys())
        for scenario in self.scenarios.values():
            closed(scenario, "id verification t0 t9 signals")
            unique_array(scenario["signals"], minimum=1)
        for domain in ("T0", "T9"):
            upstream = read_json(FIXTURES / f"GB-{domain}-S1-scenarios.json")
            upstream_ids = {item["id"] for item in upstream["scenarios"]}
            traced = set()
            for scenario in self.scenarios.values():
                unique_array(scenario[domain.lower()])
                traced.update(scenario[domain.lower()])
            self.assertEqual(traced, upstream_ids)
        expected = {
            "E01": (393, set(), set()),
            "E02": (393, {"F12", "F13"}, set()),
            "E03": (393, set(), {"resource_profile"}),
            "E04": (403, {"F01", "F02", "F03", "F14"},
                    {"membership", "tenant_scope", "auth_transaction", "policy_matrix",
                     "bounded_content", "audit_integrity", "receipt_lookup", "malformed_command", "ingress"}),
            "E05": (407, {f"F{index:02}" for index in range(4, 10)} | {"F16", "F17"},
                    {"commit_order", "commit_dependencies", "durable_retry"}),
            "E06": (400, {f"F{index:02}" for index in range(23, 37)} | {"F15"},
                    {"release_order", "asset_export_release", "receipt_release_denial"}),
            "E07": (410, {"F10", "F11"} | {f"F{index:02}" for index in range(18, 23)},
                    {"receipt_history", "delete_restore"}),
            "E08": (417, set(), {"release_gate", "host_boundary", "internal_records"}),
        }
        self.assertEqual({key: (row["verification"], set(row["t0"]), set(row["t9"]))
                          for key, row in self.scenarios.items()}, expected)
        backlog = read_json(ROOT / "planning/guildboard-backlog.json")["items"]
        by_id = {item["id"]: item["github"]["number"] for item in backlog}
        native = {item["github"]["number"]: {by_id[key] for key in item["dependencies"]} for item in backlog}
        verification = {item["github"]["number"] for item in backlog
                        if item["id"].startswith("GB-T12.") and item["id"].endswith(".V1")}
        self.assertEqual(verification, {393, 396, 400, 403, 407, 410, 414, 417})
        self.assertEqual(native[418], verification | {389, 455})
        self.assertEqual(native[470], verification | {418, 455})
        self.assertEqual(native[457], {353, 378, 414, 417})
        self.assertEqual(native[471], {446, 456})
        self.assertEqual(native[473], {446, 472})

    def test_independent_synthetic_controls(self):
        for run, claim in self.claims.items():
            with self.subTest(run=run):
                scenario = self.scenarios[claim["scenario"]]
                observed = self.observations[run]
                self.assertEqual(assess_fixture(claim, observed, scenario), claim["result"])

    def test_e05_deduplicates_only_matching_scoped_identity_and_digest(self):
        for run, commands in self.fixture["operationControls"].items():
            committed = {}
            conflicts = 0
            for command in commands:
                closed(command, "guildId boardId lineageId actorUserId operationId kind payload baseRevision expectedPolicyGeneration")
                identity = tuple(command[name] for name in (
                    "guildId", "boardId", "lineageId", "actorUserId", "operationId",
                ))
                intent = {name: command[name] for name in (
                    "kind", "payload", "lineageId", "baseRevision", "expectedPolicyGeneration",
                )}
                intent_digest = digest(encode(intent))
                if committed.setdefault(identity, intent_digest) != intent_digest:
                    conflicts += 1
            self.assertEqual(conflicts, int(run == "same-id-changed-precondition"))
            if run == "distinct-lineage":
                self.assertEqual(len(committed), 2)
                self.assertEqual(len({identity[2] for identity in committed}), 2)
                self.assertEqual(len(set(committed.values())), 2)
                continue
            if run == "same-id-changed-precondition":
                self.assertEqual(len(committed), 1)
                continue
            self.assertEqual(len(set(committed.values())), 1)
            observed = self.observations[run]["values"]
            self.assertEqual((observed["durableEffects"], observed["acceptedReceipts"]),
                             (len(committed), len(committed)))

    def test_side_effect_and_interruption_mutations_are_detected(self):
        for run, signal in [
            ("invalid", "binds"), ("unavailable", "adapterCalls"),
            ("interrupted", "ownedRemaining"), ("interrupted", "foreignSentinel"),
            ("denied", "durableEffects"), ("denied", "egressEvents"),
            ("denied", "foreignIdentifiers"), ("duplicate", "acceptedReceipts"),
            ("distinct-id-same-digest", "durableEffects"),
            ("ack-fenced", "protectedBytes"), ("handoff-before-revoke", "bytesAfterRevocation"),
            ("handoff-before-revoke", "handoffSequence"), ("restart", "missingAcknowledgedEffects"),
            ("restart", "lostAckDeliveries"),
            ("document-restore", "beyondCutReceipts"), ("document-restore", "oldLineageEffects"),
            ("disaster-recovery", "rpoExceeded"), ("disaster-recovery", "integratedLossStop"), ("matrix-valid", "unresolvedFindings"),
        ]:
            with self.subTest(run=run, signal=signal):
                claim = self.claims[run]
                observed = copy.deepcopy(self.observations[run])
                observed["values"][signal] += 1
                self.assertEqual(assess_fixture(claim, observed, self.scenarios[claim["scenario"]]),
                                 "fail")

    def qualification_inputs(self, requirement="harness", row="offline", scope="test-only",
                             result="pass", issue=393, finding_refs=None, scenarios=None, passing_cases=()):
        record, artifact = self.receipt()
        record["requirementId"], record["gateRow"] = requirement, row
        record["evidence"].update(scope=scope, evidenceClass=CLASS_BY_ROW[row], result=result,
                                  nativeIssue=issue, artifactRef=f"{requirement}-{row}")
        if scenarios is not None:
            artifact = encode({"synthetic": True, "requirement": requirement, "row": row, "result": result,
                               "passedCases": sorted(scenarios if result == "pass" else passing_cases),
                               "failedCases": sorted(scenarios) if result == "fail" else []})
            record["artifactSha256"] = digest(artifact)
            record["environmentId"] = record["evidence"]["environment"] = f"synthetic-{row}"
            record["evidence"]["scenarioIds"] = ["E08"]
        if finding_refs is not None:
            record["evidence"]["findingDispositions"] = finding_refs
        binding = {"requirementId": requirement, "gateRow": row,
                   "runId": record["runId"], "candidateSha": CANDIDATE,
                   "environmentId": record["environmentId"], "configurationRef": "approved-configuration",
                   "artifactSha256": digest(artifact)}
        current = "2026-11-17T00:01:00Z"
        key = (requirement, row)
        approval = {
            "metadata": {name: record["evidence"][name] for name in METADATA.split()},
            "runId": record["runId"], "artifactSha256": digest(artifact),
            "resultObserver": "result-oracle", "cleanupObserver": "cleanup-oracle",
            "resourceful": True, "authorityRef": f"approval-{requirement}-{row}",
            "configurationRef": binding["configurationRef"], "supportedConfiguration": True,
            "prerequisiteRefs": [f"prerequisite-{requirement}-{row}"],
            "freshUntil": "2026-11-17T00:10:00Z",
            "projection": [requirement, f"synthetic/{requirement}-{row}.json"],
        }
        authorities = AuthorityRegistry({}, {})
        self.approve_row(authorities, key, approval)
        observation = {**binding, "observerRef": "result-oracle", "result": result,
                       "executionState": "completed"}
        inventory = {**binding, "observerRef": "cleanup-oracle", "cleanup": "verified",
                     "ownedCreated": 1, "ownedRemaining": 0, "foreignSentinel": 1}
        return record, key, {key: approval}, artifact, observation, inventory, current, authorities

    @staticmethod
    def grant(authorities, purpose, ref, subject, issuer="approved-owner-policy"):
        authorities.issuers[purpose, ref] = issuer
        authorities.grants[ref] = {"subject": subject, "authorityRef": issuer, "issuedAt": DATE,
                                   "expiresAt": "2026-11-17T01:00:00Z", "decision": "approved"}

    def approve_row(self, authorities, key, approval):
        subject = [*key, digest(encode(approval))]
        self.grant(authorities, "qualification", approval["authorityRef"], subject)
        for ref in approval["prerequisiteRefs"]:
            self.grant(authorities, "prerequisite", ref, [ref, *subject])

    def sources(self, keys, *, security_keys=SECURITY_KEYS, **overrides):
        sources = EvidenceSources({}, {}, {}, {}, {}, {}, "2026-11-17T00:01:00Z",
                                  AuthorityRegistry({}, {}))
        for key in keys | security_keys:
            record, _, registry, artifact, observed, inventory, _, authorities = self.qualification_inputs(
                *key, scope="release", **{"finding_refs": [], **overrides.get(key[0], {})})
            approval = registry[key]
            ref = approval["projection"][1]
            sources.registry[key] = approval
            sources.receipt_refs[key] = ref
            sources.receipts[ref] = encode(record)
            sources.artifacts[record["evidence"]["artifactRef"]] = artifact
            sources.observations[key] = observed
            sources.inventories[key] = inventory
            sources.authorities.issuers.update(authorities.issuers)
            sources.authorities.grants.update(authorities.grants)
        return sources

    def finding_inventory(self, keys, sources, findings=(), *, security_keys=SECURITY_KEYS):
        matrix_keys = sorted(keys | security_keys)
        inventory = {"authorityRef": "complete-findings", "candidateSha": CANDIDATE, "scope": "release",
                     "receiptSha256s": [qualified_receipt(key, sources)[0].receipt_sha256 for key in matrix_keys],
                     "findings": list(findings)}
        self.grant(sources.authorities, "finding-inventory", inventory["authorityRef"],
                   [matrix_keys, digest(encode(inventory))], "independent-security-inventory")
        return inventory

    def test_exact_environment_and_provenance_are_required(self):
        record, *inputs = self.qualification_inputs()
        self.assertTrue(passing(encode(record), *inputs))
        for field, value in [
            ("candidateSha", "2" * 40), ("nativeIssue", 400), ("scope", "different-scope"),
            ("executedAt", "2025-11-17T00:00:00Z"), ("verifierRef", "replacement"),
            ("scenarioIds", ["E02"]), ("result", "blocked"), ("artifactRef", "different-trace"),
        ]:
            with self.subTest(field=field):
                mutated = copy.deepcopy(record)
                mutated["evidence"][field] = value
                self.assertIs(qualifies(encode(mutated), *inputs).outcome, Outcome.INELIGIBLE)
        changed_environment = copy.deepcopy(record)
        changed_environment["environmentId"] = changed_environment["evidence"]["environment"] = "other-build"
        self.assertFalse(passing(encode(changed_environment), *inputs))
        self.assertFalse(passing(encode({**record, "runId": "other-run"}), *inputs))
        self.assertFalse(passing(encode({**record, "gateRow": "discord-win"}), *inputs))
        _, row, registry, artifact, observation, inventory, current, authorities = self.qualification_inputs()
        self.assertFalse(passing(encode(record), row, registry, artifact + b" ", observation, inventory, current, authorities))
        with self.assertRaisesRegex(ValueError, "DEPENDENCY_UNAVAILABLE"):
            passing(encode(record), row, registry, None, observation, inventory, current, authorities)
        sparse_registry = copy.deepcopy(registry)
        sparse_registry[row]["metadata"] = {"environment": record["environmentId"]}
        with self.assertRaisesRegex(ValueError, "INVALID_RECORD"):
            passing(encode(record), row, sparse_registry, artifact, observation, inventory, current, authorities)

    def test_missing_independent_issuer_keeps_qualification_unavailable(self):
        record, key, registry, artifact, observation, inventory, current, authorities = self.qualification_inputs()
        authorities.issuers.pop(("qualification", registry[key]["authorityRef"]))
        with self.assertRaisesRegex(ValueError, "^DEPENDENCY_UNAVAILABLE$"):
            qualifies(encode(record), key, registry, artifact, observation, inventory, current, authorities)

    def test_target_cleanup_and_observations_are_independently_bound(self):
        record, row, registry, artifact, observation, inventory, current, authorities = self.qualification_inputs()
        for field, values in [
            ("executionState", STATES - {"completed"}),
            ("cleanup", CLEANUP - {"verified"}),
        ]:
            for value in values:
                with self.subTest(field=field, value=value):
                    changed = {**record, field: value}
                    self.assertFalse(passing(encode(changed), row, registry, artifact, observation, inventory, current, authorities))
        untouched = {**record, "cleanup": "untouched"}
        self.assertFalse(passing(encode(untouched), row, registry, artifact, observation,
                                   {**inventory, "cleanup": "untouched"}, current, authorities))
        for field, value in [("runId", "other-run"), ("observerRef", "result-oracle"),
                             ("artifactSha256", "2" * 64), ("ownedRemaining", 1), ("foreignSentinel", 0)]:
            self.assertFalse(passing(encode(record), row, registry, artifact, observation,
                                       {**inventory, field: value}, current, authorities))
        for field, value in [("runId", "other-run"), ("observerRef", "cleanup-oracle"), ("result", "fail"),
                             ("executionState", "interrupted")]:
            self.assertFalse(passing(encode(record), row, registry, artifact,
                                       {**observation, field: value}, inventory, current, authorities))
        self.assertFalse(passing(encode(record), row, registry, artifact, observation, inventory,
                                   authorities.grants[registry[row]["authorityRef"]]["expiresAt"], authorities))
        registry[row]["resourceful"] = False
        self.approve_row(authorities, row, registry[row])
        self.assertFalse(passing(encode(untouched), row, registry, artifact, observation,
                                   {**inventory, "cleanup": "untouched"}, current, authorities))
        self.assertTrue(passing(encode(untouched), row, registry, artifact, observation,
                                  {**inventory, "cleanup": "untouched", "ownedCreated": 0}, current, authorities))
        authorities.grants[registry[row]["authorityRef"]]["decision"] = "withdrawn"
        self.assertFalse(passing(encode(untouched), row, registry, artifact, observation,
                                   {**inventory, "cleanup": "untouched", "ownedCreated": 0}, current, authorities))

    def test_release_gate_distinguishes_verified_failure_and_substitution(self):
        network, smoke = ("network", "vps-network"), ("smoke", "vps-network")
        keys = {network, smoke}
        sources = self.sources(keys)
        findings = self.finding_inventory(keys, sources)

        def outcome(current=sources):
            return matrix_outcome(keys, current, CANDIDATE, "release", findings, {})

        self.assertEqual(outcome(), "pass")
        self.assertEqual(outcome(replace(sources, receipt_refs={
            **sources.receipt_refs, smoke: sources.receipt_refs[network],
        })), "blocked")
        self.assertEqual(outcome(self.sources(keys, smoke={"result": "fail"})), "fail")
        for key in keys | SECURITY_KEYS:
            for field in ("receipts", "artifacts", "observations", "inventories"):
                changed = copy.deepcopy(sources)
                source = getattr(changed, field)
                lookup = {"receipts": sources.receipt_refs[key],
                          "artifacts": sources.registry[key]["metadata"]["artifactRef"]}
                source.pop(lookup.get(field, key))
                self.assertEqual(outcome(changed), "blocked")

    def test_release_disposition_requires_inventory_and_exact_evidence(self):
        key = ("harness", "offline")
        keys, scope = {key}, "release"
        finding_ref = {"findingRef": "f1", "dispositionRef": "d1"}
        sources = self.sources(keys, harness={"finding_refs": [finding_ref]})
        receipt_sha = qualified_receipt(key, sources)[0].receipt_sha256
        finding = {**finding_ref, "severity": "high", "receiptSha256": receipt_sha}
        findings = self.finding_inventory(keys, sources, [finding])
        exception = {"version": 1, "scope": scope, "severity": "high", "approverRef": "approver",
                     "rationale": "Reviewed temporary coverage.", "controls": ["mitigation"],
                     "expiresAt": "2026-11-17T01:00:00Z", "closureCriteria": "remediation-check"}
        binding = {**finding, "candidateSha": CANDIDATE, "scope": scope, "approverRef": "approver"}

        def outcome(closed=False, mutation=None, inventory=findings):
            current = copy.deepcopy(sources)
            remediation = encode({"binding": binding, "result": "verified-remediated",
                                  "checkRef": "independent-remediation-check", "authorityRef": "remediation-review"})
            self.grant(current.authorities, "remediation-review", "remediation-review",
                       ["remediation", digest(remediation)], "independent-reviewer")
            observed = {"binding": binding, "state": "closed", "remediationRef": "remediation",
                        "remediationSha256": digest(remediation)} if closed else {
                "binding": binding, "state": "exception-verified", "controls": exception["controls"],
                "closureCriteria": exception["closureCriteria"], "exceptionSha256": digest(encode(exception)),
            }
            disposition = {key: value for key, value in binding.items() if key != "dispositionRef"}
            disposition.update(authorityRef="approval", evidenceRef="observed",
                               evidenceSha256=digest(encode(observed)), exceptionRef="" if closed else "exception",
                               exceptionPermissionRef="" if closed else "exception-permission")
            self.grant(current.authorities, "disposition", "approval", ["d1", digest(encode(disposition))], "approver")
            self.grant(current.authorities, "exception-policy", "exception-permission",
                       [binding, digest(encode(exception))], "repository-policy")
            current.artifacts.update(observed=encode(observed), exception=encode(exception), remediation=remediation)
            if mutation:
                mutation(current, disposition)
            return matrix_outcome(keys, current, CANDIDATE, scope, inventory, {"d1": disposition})

        self.assertEqual(outcome(), "pass")
        self.assertEqual(outcome(closed=True), "pass")
        for missing in (None, [], {}):
            self.assertEqual(matrix_outcome(keys, sources, CANDIDATE, scope, findings, missing), "blocked")
        self.assertEqual(outcome(inventory=None), "blocked")
        self.assertEqual(outcome(inventory={**findings, "findings": []}), "blocked")
        empty = self.finding_inventory(keys, sources, [])
        self.assertEqual(outcome(inventory=empty), "blocked")
        findings = self.finding_inventory(keys, sources, [finding])
        for change in (
            lambda _, record: record.update(findingRef="f2"),
            lambda _, record: record.update(receiptSha256="a" * 64),
            lambda current, _: current.authorities.grants["approval"].update(decision="withdrawn"),
            lambda current, _: current.authorities.grants["approval"].update(authorityRef="wrong-issuer"),
            lambda current, _: current.authorities.grants["approval"].update(expiresAt=current.time),
            lambda current, _: current.authorities.grants.pop("exception-permission"),
            lambda current, _: current.authorities.grants["exception-permission"].update(decision="withdrawn"),
            lambda current, _: current.artifacts.pop("observed"),
            lambda current, _: current.artifacts.update(observed=b"substituted"),
            lambda current, _: current.artifacts.pop("exception"),
            lambda current, _: current.artifacts.update(exception=encode({**exception, "expiresAt": current.time})),
        ):
            self.assertEqual(outcome(mutation=change), "blocked")
        for change in (lambda current, _: current.artifacts.pop("remediation"),
                       lambda current, _: current.artifacts.update(remediation=b"substituted"),
                       lambda current, _: current.authorities.grants["remediation-review"].update(decision="withdrawn")):
            self.assertEqual(outcome(closed=True, mutation=change), "blocked")

    def test_wrong_types_in_registry_and_independent_observations_are_controlled(self):
        record, key, registry, artifact, observation, inventory, current, authorities = self.qualification_inputs()
        for field, original in registry[key]["metadata"].items():
            for replacement in (None, {}, True):
                with self.subTest(field=field, replacement=replacement):
                    registry[key]["metadata"][field] = replacement
                    with self.assertRaisesRegex(ValueError, "^INVALID_RECORD$"):
                        qualifies(encode(record), key, registry, artifact, observation, inventory,
                                  current, authorities)
            registry[key]["metadata"][field] = original
        for observation_field in ("observerRef", "executionState", "result", "artifactSha256"):
            with self.assertRaisesRegex(ValueError, "^INVALID_RECORD$"):
                qualifies(encode(record), key, registry, artifact, {**observation, observation_field: []},
                          inventory, current, authorities)

    def test_t13_projection_reresolves_current_sources(self):
        key = ("t12-probe", "vps-network")
        sources = self.sources({key})
        issue_map = self.issue_map()
        ref = sources.receipt_refs[key]

        def project(current=sources):
            return t13_projection(key, CANDIDATE, "release", current, issue_map)

        entry = project()
        self.assertEqual(entry, {
            "id": "t12-probe", "issue": issue_map[393], "revision": CANDIDATE,
            "date": "2026-11-17", "environment": "synthetic-v1", "level": "real-godaddy",
            "result": "pass", "ref": ref,
        })
        self.assertIsNone(t13_projection(key, CANDIDATE, "release", sources, {393: "393"}))
        self.assertIsNone(t13_projection(key, CANDIDATE, "release", sources, {393: "GB-T12.G1"}))
        self.assertIsNone(t13_projection(key, CANDIDATE, "release", sources, None))
        self.assertIsNone(project(replace(sources, receipt_refs={key: []})))
        approval = sources.registry[key]
        authority, prerequisite = approval["authorityRef"], approval["prerequisiteRefs"][0]
        for mutate in (
            lambda current: current.authorities.grants[authority].update(decision="withdrawn"),
            lambda current: current.authorities.grants[authority].update(authorityRef="different-issuer"),
            lambda current: current.authorities.issuers.pop(("qualification", authority)),
            lambda current: current.authorities.grants.pop(prerequisite),
            lambda current: current.authorities.grants[prerequisite].update(decision="withdrawn"),
            lambda current: current.authorities.grants[prerequisite].update(expiresAt=current.time),
            lambda current: current.artifacts.update({approval["metadata"]["artifactRef"]: b"substituted"}),
            lambda current: current.observations[key].update(result="fail"),
            lambda current: current.observations[key].update(configurationRef="other-configuration"),
            lambda current: current.inventories[key].update(ownedRemaining=1),
            lambda current: current.registry[key].update(supportedConfiguration=False),
        ):
            changed = copy.deepcopy(sources)
            mutate(changed)
            if changed.registry[key] != approval:
                self.approve_row(changed.authorities, key, changed.registry[key])
            self.assertIsNone(project(changed))
        self.assertIsNone(project(replace(sources, time=approval["freshUntil"])))
        record = validate_receipt(sources.receipts[ref])
        for update in ({"method": "replacement"}, {"evidenceClass": "local_integration"}):
            substituted = {**record, "evidence": {**record["evidence"], **update}}
            self.assertIsNone(project(replace(sources, receipts={ref: encode(substituted)})))
        self.assertIsNone(project(replace(sources, receipts={ref: encode({**record, "gateRow": "vps-load"})})))
        merged = ("post-merge", "merged")
        self.assertIsNone(t13_projection(merged, CANDIDATE, "release", self.sources({merged}), issue_map))

    @staticmethod
    def issue_map():
        backlog = read_json(ROOT / "planning/guildboard-backlog.json")["items"]
        return {item["github"]["number"]: item["id"] for item in backlog}

    def test_gate_floors_reject_missing_or_misattributed_observations(self):
        for gate, omitted, scenario in (
            ("GB-T13.G1", ("integrated", "hosted"), "board-lock"),
            ("GB-T13.G2", ("production-discord", "discord-win"), "mapped-proxy"),
            ("GB-T13.G2", ("production-discord", "discord-win"), "activity-startup"),
            ("GB-T13.G2", ("production-network", "vps-network"), "large-message"),
            ("GB-T13.G2", ("production-smoke", "vps-network"), "rollback"),
            ("GB-T13.G2", ("production-discord", "discord-win"), "oversize-denial"),
            ("GB-T13.G2", ("credentials-recovery", "vps-recovery"), "retired-credential-denied"),
            ("GB-T13.G2", ("production-network", "vps-network"), "private-data-plane"),
            ("GB-T13.G2", ("production-network", "vps-network"), "tls-renewal"),
            ("GB-T13.G2", ("production-network", "vps-network"), "idle-above-threshold"),
            ("GB-T13.G2", ("platform-network", "vps-network"), "idle-below-threshold"),
            ("GB-T13.G2", ("bounded-load", "vps-load"), "resource-budget"),
            ("GB-T13.G2", ("deployed-client-smoke", "discord-win"), "deployed-client-journey"),
        ):
            with self.subTest(gate=gate, omitted=omitted, scenario=scenario):
                required = gate_coverage(gate, ["discord-win", "discord-mac"])
                keys = set(required)
                overrides = {key[0]: {"issue": issue, "scenarios": cases}
                             for key, (issue, cases) in required.items()}
                security_keys = set() if gate == "GB-T13.G2" else SECURITY_KEYS
                valid = self.sources(keys, security_keys=security_keys, **overrides)
                def outcome(selection, current):
                    findings = self.finding_inventory(selection, current, security_keys=security_keys)
                    return matrix_outcome(selection, current, CANDIDATE, "release", findings, {}, required,
                                          security_keys)
                self.assertEqual(outcome(keys, valid), "pass")
                self.assertEqual(outcome(keys - {omitted}, valid), "blocked")
                for changed in ({"issue": 393}, {"scenarios": required[omitted][1] - {scenario}}):
                    substituted = {**overrides, omitted[0]: {**overrides[omitted[0]], **changed}}
                    self.assertEqual(outcome(keys, self.sources(keys, security_keys=security_keys,
                                                               **substituted)), "blocked")
                for observed, expected in ((scenario, "fail"), ("outside-required-behavior", "blocked")):
                    passed = required[omitted][1] - {observed} if expected == "blocked" else set()
                    failed = {**overrides, omitted[0]: {**overrides[omitted[0]],
                                                       "scenarios": {observed}, "result": "fail",
                                                       "passing_cases": passed}}
                    self.assertEqual(outcome(keys, self.sources(keys, security_keys=security_keys,
                                                               **failed)), expected)

    def literal_handoff(self, gate, clients, browser):
        expected = literal_gate_expectations(gate, clients, browser)
        keys = set(expected)
        security = set() if gate == "GB-T13.G2" else SECURITY_KEYS
        sources = self.sources(keys, security_keys=security, **{
            key[0]: {"issue": issue, "scenarios": cases} for key, (issue, cases) in expected.items()})
        projection = ([("discord-startup", clients[0])] if gate == "GB-T13.G1" else
                      [("production-smoke", "vps-network"), ("production-recovery", "vps-recovery")])
        matrix = {"authorityRef": "literal-matrix", "candidateSha": CANDIDATE, "scope": "release",
                  "matrixKeys": sorted(keys), "projectionKeys": projection, "clientRows": clients,
                  "clientScopeRef": "literal-clients", "prerequisiteRefs": sorted(native_gate_dependencies(gate))}
        subject = [gate, digest(encode(matrix))]
        self.grant(sources.authorities, "gate-matrix", "literal-matrix", subject)
        self.grant(sources.authorities, "release-client-scope", "literal-clients",
                   [gate, CANDIDATE, "release", sorted(clients)], "platform-support-owner")
        for ref in matrix["prerequisiteRefs"]:
            self.grant(sources.authorities, "gate-prerequisite", ref, [ref, *subject], f"owner-{ref}")
        model = t13.ReleaseContractScenarios()
        model.setUp()
        self.grant(sources.authorities, "accepted-mvp", "t13-mvp", model.prior.designated_mvp)
        patch = {"gate": gate, "revision": CANDIDATE}
        if gate == "GB-T13.G3":
            patch["version"] = "1.0.0"
        original, _, approval = model.stage(scenario={"candidatePatch": patch})
        issue_map = self.issue_map()
        evidence = [t13_projection(key, CANDIDATE, "release", sources, issue_map) for key in projection]
        manifest = {**json.loads(original.manifest), "evidence": evidence}
        bundle = replace(original, manifest=encode(manifest))
        _, identity = t13.verified_bundle(bundle)
        approval = {**approval, "identity": identity}
        decision = {"identity": identity, "gate": gate, "decision": "accepted", "authority": t13.NATIVE_AUTHORITY,
                    "decisionRef": "native/literal.json", "evidenceRefs": [entry["ref"] for entry in evidence],
                    "mvpPublication": manifest["mvpPublication"] if gate == "GB-T13.G3" else None}
        ref = identity["manifestSha256"]
        self.grant(sources.authorities, "release-approval", "t13-approval", [ref, digest(encode(approval))])
        self.grant(sources.authorities, "native-decision", "t13-native",
                   [ref, digest(encode(decision)), manifest["provenanceRef"]])

        def assess(current):
            inventory = self.finding_inventory(keys, current, security_keys=security)
            minimum = gate_coverage(gate, clients, keys)
            outcome = matrix_outcome(keys, current, CANDIDATE, "release", inventory, {}, minimum, security)
            handoff = t13_handoff(bundle, current, {gate: matrix}, issue_map, inventory, {},
                                  {ref: approval}, {ref: decision}, model.prior)
            return outcome, handoff
        return expected, sources, assess

    def replace_synthetic_case_row(self, sources, key, issue, **cases):
        current = copy.deepcopy(sources)
        replacement = self.sources({key}, security_keys=set(), **{key[0]: {"issue": issue, **cases}})
        for field in ("registry", "receipt_refs", "receipts", "artifacts", "observations", "inventories"):
            getattr(current, field).update(getattr(replacement, field))
        current.authorities.issuers.update(replacement.authorities.issuers)
        current.authorities.grants.update(replacement.authorities.grants)
        return current

    def test_literal_mandatory_cases_block_omission_and_fail_independent_observations(self):
        # Both browser boundaries and every registered client (including Firefox
        # and previews) are approved only inside this synthetic support fixture.
        for gate, clients, browser in (
            ("GB-T13.G1", ["discord-win"], "local"),
            ("GB-T13.G2", sorted(DISCORD_ROWS), "local"),
            ("GB-T13.G3", sorted(DISCORD_ROWS), "local"),
            ("GB-T13.G3", sorted(DISCORD_ROWS), "hosted"),
        ):
            expected, sources, assess = self.literal_handoff(gate, clients, browser)
            self.assertEqual(gate_coverage(gate, clients, expected), expected)
            self.assertEqual(assess(sources), ("pass", "verified"))
            for key, (issue, cases) in expected.items():
                for case in sorted(cases):
                    with self.subTest(gate=gate, browser=browser, row=key, case=case):
                        missing = self.replace_synthetic_case_row(sources, key, issue, scenarios=cases - {case})
                        self.assertEqual(assess(missing), ("blocked", "pending"))
                        failed = self.replace_synthetic_case_row(sources, key, issue,
                            scenarios={case}, result="fail", passing_cases=())
                        # Required failure remains visible while other cases are outstanding.
                        self.assertEqual(assess(failed), ("fail", "pending"))
                        unrelated = self.replace_synthetic_case_row(sources, key, issue,
                            scenarios={"unrelated-case"}, result="fail", passing_cases=cases - {case})
                        self.assertEqual(assess(unrelated), ("blocked", "pending"))
                        substituted = self.replace_synthetic_case_row(sources, key, issue,
                            scenarios=(cases - {case}) | {"unrelated-case"})
                        self.assertEqual(assess(substituted), ("blocked", "pending"))

    def test_g2_handoff_qualifies_production_and_recovery_without_release_security_rows(self):
        gate = "GB-T13.G2"
        scope = "release"
        clients = ["discord-win"]
        minimum = gate_coverage(gate, clients)
        keys = set(minimum)
        projection = [("production-smoke", "vps-network"), ("production-recovery", "vps-recovery")]
        overrides = {key[0]: {"issue": issue, "scenarios": cases} for key, (issue, cases) in minimum.items()}
        sources = self.sources(keys, security_keys=set(), **overrides)
        self.assertTrue(SECURITY_KEYS.isdisjoint(sources.registry))
        findings = self.finding_inventory(keys, sources, security_keys=set())
        matrix = {"authorityRef": "g2-matrix", "candidateSha": CANDIDATE, "scope": scope,
                  "matrixKeys": sorted(keys), "projectionKeys": projection, "clientRows": clients,
                  "clientScopeRef": "g2-client-scope", "prerequisiteRefs": sorted(native_gate_dependencies(gate))}
        matrix_subject = [gate, digest(encode(matrix))]
        self.grant(sources.authorities, "gate-matrix", "g2-matrix", matrix_subject)
        self.grant(sources.authorities, "release-client-scope", "g2-client-scope",
                   [gate, CANDIDATE, scope, clients], "platform-support-owner")
        for ref in matrix["prerequisiteRefs"]:
            self.grant(sources.authorities, "gate-prerequisite", ref, [ref, *matrix_subject], f"owner-{ref}")
        issue_map = self.issue_map()
        evidence = [t13_projection(key, CANDIDATE, scope, sources, issue_map) for key in projection]
        model = t13.ReleaseContractScenarios()
        model.setUp()
        original, _, approval = model.stage(scenario={"candidatePatch": {"gate": gate, "revision": CANDIDATE}})
        manifest = {**json.loads(original.manifest), "evidence": evidence}
        bundle = replace(original, manifest=encode(manifest))
        _, identity = t13.verified_bundle(bundle)
        approval = {**approval, "identity": identity}
        decision = {"identity": identity, "gate": gate, "decision": "accepted",
                    "authority": t13.NATIVE_AUTHORITY, "decisionRef": "native/production.json",
                    "evidenceRefs": [entry["ref"] for entry in evidence], "mvpPublication": None}
        ref = identity["manifestSha256"]
        self.grant(sources.authorities, "release-approval", "t13-approval", [ref, digest(encode(approval))])
        self.grant(sources.authorities, "native-decision", "t13-native",
                   [ref, digest(encode(decision)), manifest["provenanceRef"]])
        self.assertEqual(t13_handoff(bundle, sources, {gate: matrix}, issue_map, findings, {},
                                     {ref: approval}, {ref: decision}, None), "verified")
        self.assertEqual(matrix_outcome(keys, sources, CANDIDATE, scope, findings, {}, minimum), "blocked")

    def test_t13_handoff_requires_qualified_matrix_gate_evidence_and_authority(self):
        issue_map = self.issue_map()
        model = t13.ReleaseContractScenarios()
        model.setUp()
        smoke = ("production-smoke", "vps-network")
        gate = "GB-T13.G3"
        clients = ["discord-win"]
        minimum = gate_coverage(gate, clients)
        matrix = self.fixture["handoffMatrix"]
        configured = {tuple(entry["key"]): entry["issue"] for entry in matrix
                      if entry["key"][1] not in DISCORD_ROWS or entry["key"][1] in clients}
        keys = configured.keys() | minimum.keys()
        overrides = {key[0]: {"issue": issue, "scenarios": {key[0]}} for key, issue in configured.items()}
        overrides.update({key[0]: {"issue": issue, "scenarios": cases}
                          for key, (issue, cases) in minimum.items()})
        sources = self.sources(keys, **overrides)
        findings = self.finding_inventory(keys, sources)
        policy = {gate: {"authorityRef": "applicable-matrix", "candidateSha": CANDIDATE, "scope": "release",
                         "matrixKeys": sorted(keys), "projectionKeys": [smoke],
                         "clientRows": clients, "clientScopeRef": "supported-clients",
                         "prerequisiteRefs": sorted(native_gate_dependencies(gate))}}

        def grant_policy(authorities, selection):
            subject = [gate, digest(encode(selection[gate]))]
            self.grant(authorities, "gate-matrix", "applicable-matrix", subject)
            self.grant(authorities, "release-client-scope", "supported-clients",
                       [gate, CANDIDATE, "release", sorted(selection[gate]["clientRows"])], "platform-support-owner")
            for ref in selection[gate]["prerequisiteRefs"]:
                self.grant(authorities, "gate-prerequisite", ref, [ref, *subject], f"owner-{ref}")

        grant_policy(sources.authorities, policy)
        self.grant(sources.authorities, "accepted-mvp", "t13-mvp", model.prior.designated_mvp)
        original, _, approval = model.stage(scenario={"candidatePatch": {
            "revision": CANDIDATE, "gate": gate, "version": "1.0.0",
        }})

        def stage(entries, authority=sources.authorities):
            manifest = {**json.loads(original.manifest), "evidence": entries}
            bundle = replace(original, manifest=encode(manifest))
            _, identity = t13.verified_bundle(bundle)
            approval_record = {**approval, "identity": identity}
            decision = {"identity": identity, "gate": gate, "decision": "accepted",
                        "authority": t13.NATIVE_AUTHORITY, "decisionRef": "native/stable.json",
                        "evidenceRefs": [entry["ref"] for entry in entries],
                        "mvpPublication": manifest["mvpPublication"]}
            ref = identity["manifestSha256"]
            self.grant(authority, "release-approval", "t13-approval", [ref, digest(encode(approval_record))])
            self.grant(authority, "native-decision", "t13-native",
                       [ref, digest(encode(decision)), manifest["provenanceRef"]])
            return bundle, {ref: approval_record}, {ref: decision}

        entry = t13_projection(smoke, CANDIDATE, "release", sources, issue_map)
        bundle, approvals, decisions = stage([entry])
        orig_approval = sources.authorities.grants["t13-approval"].copy()
        orig_native = sources.authorities.grants["t13-native"].copy()

        def handoff(candidate=bundle, current=sources, registry=policy, approved=approvals,
                    native=decisions, historical=model.prior):
            return t13_handoff(candidate, current, registry, issue_map, findings, {}, approved, native, historical)

        self.assertEqual(handoff(), "verified")
        self.assertEqual(handoff(approved={}), "pending")
        self.assertEqual(handoff(native={}), "pending")
        self.assertEqual(handoff(historical=None), "pending")
        self.assertEqual(handoff(registry={}), "pending")
        self.assertEqual(handoff(current=[entry]), "pending")
        for container in ("receipt_refs", "receipts", "artifacts", "registry", "observations", "inventories"):
            self.assertEqual(handoff(current=replace(sources, **{container: None})), "pending")
        self.assertEqual(handoff(current=replace(sources, authorities=replace(sources.authorities, grants=None))),
                         "pending")
        self.assertEqual(handoff(current=replace(sources, receipt_refs={**sources.receipt_refs, smoke: []})),
                         "pending")
        expanded_clients = copy.deepcopy(policy)
        expanded_clients[gate]["clientRows"].append("discord-web-firefox")
        expanded_sources = copy.deepcopy(sources)
        grant_policy(expanded_sources.authorities, expanded_clients)
        self.assertEqual(handoff(current=expanded_sources, registry=expanded_clients), "pending")
        for extra, projection in (
            (("sdk-launch", "discord-web-firefox"), smoke),
            (("production-smoke", "vps-load"), ("production-smoke", "vps-load")),
        ):
            with self.subTest(extra=extra, projection=projection):
                extra_keys = keys | {extra}
                current = self.sources(extra_keys, **overrides)
                selected = copy.deepcopy(policy)
                selected[gate].update(matrixKeys=sorted(extra_keys), projectionKeys=[projection])
                grant_policy(current.authorities, selected)
                self.grant(current.authorities, "accepted-mvp", "t13-mvp", model.prior.designated_mvp)
                full_inventory = self.finding_inventory(extra_keys, current)
                self.assertEqual(matrix_outcome(extra_keys, current, CANDIDATE, "release",
                                                full_inventory, {}, minimum), "pass")
                selected_entry = t13_projection(projection, CANDIDATE, "release", current, issue_map)
                self.assertEqual((selected_entry["id"], selected_entry["issue"], selected_entry["level"]),
                                 (entry["id"], entry["issue"], entry["level"]))
                candidate, approved, native = stage([selected_entry], current.authorities)
                self.assertEqual(t13_handoff(candidate, current, selected, issue_map, full_inventory, {},
                                             approved, native, model.prior), "pending")
        for ref in ("t13-approval", "t13-native", "t13-mvp", "applicable-matrix", "GB-T13.G1",
                    "GB-T13.G2", "GB-T13.D1", "GB-T0.G1", "complete-findings", "supported-clients"):
            current = copy.deepcopy(sources)
            current.authorities.grants[ref]["decision"] = "withdrawn"
            self.assertEqual(handoff(current=current), "pending")
            current.authorities.grants[ref]["expiresAt"] = []
            self.assertEqual(handoff(current=current), "pending")
        for field, removed in (("matrixKeys", ("recovery", "vps-recovery")),
                               ("matrixKeys", ("harness", "offline")),
                               ("matrixKeys", ("browser-e2e", "local")),
                               ("matrixKeys", ("sdk-launch", "discord-win")),
                               ("matrixKeys", ("isolation", "hosted")),
                               ("matrixKeys", ("convergence", "hosted")),
                               ("prerequisiteRefs", "GB-T13.G2")):
            partial = copy.deepcopy(policy)
            partial[gate][field].remove(removed)
            current = copy.deepcopy(sources)
            grant_policy(current.authorities, partial)
            partial_findings = self.finding_inventory(set(partial[gate]["matrixKeys"]), current)
            self.assertEqual(t13_handoff(bundle, current, partial, issue_map, partial_findings, {},
                                         approvals, decisions, model.prior), "pending")
        alternatives = copy.deepcopy(policy)
        integration = ("integrated", "hosted")
        alternatives[gate]["projectionKeys"] = [integration]
        alternate = t13_projection(integration, CANDIDATE, "release", sources, issue_map)
        altered, approved, native = stage([alternate])
        other_sources = copy.deepcopy(sources)
        grant_policy(other_sources.authorities, alternatives)
        self.assertEqual(handoff(candidate=altered, approved=approved, native=native, current=other_sources,
                                 registry=alternatives), "pending")
        for new_entries in ([], [{**entry, "id": "network"}], [{**entry, "level": "integration"}]):
            malformed, approved, native = stage(new_entries)
            self.assertEqual(handoff(candidate=malformed, approved=approved, native=native), "pending")
        sources.authorities.grants.update({"t13-approval": orig_approval, "t13-native": orig_native})
        current = copy.deepcopy(sources)
        current.receipts.pop(current.receipt_refs["integrated", "hosted"])
        self.assertEqual(handoff(current=current), "pending")
        current = copy.deepcopy(sources)
        current.artifacts.pop(current.registry[smoke]["metadata"]["artifactRef"])
        self.assertEqual(handoff(current=current), "pending")
        changed = {ref: {**decision, "decisionRef": "native/replacement.json"} for ref, decision in decisions.items()}
        self.assertEqual(handoff(native=changed), "pending")
        for changed in (None, replace(bundle, notes=b"substitution"), replace(bundle, files={}),
                        replace(bundle, manifest=b"{}"), replace(bundle, index=b"substitution")):
            self.assertEqual(handoff(candidate=changed), "pending")

        prior = model.prior
        version = prior.designated_mvp["identity"]["version"]
        published = prior.versions[version]
        for changed in (
            replace(prior, designated_mvp=None),
            replace(prior, designated_mvp={**prior.designated_mvp, "releaseRef": "other"}),
            replace(prior, committed_authorizations={}),
            *(replace(prior, versions={version: item}) for item in (
                replace(published, receipt={}),
                replace(published, tag_revision="2" * 40),
                replace(published, bundle=replace(published.bundle, notes=b"substituted")),
            )),
        ):
            self.assertEqual(handoff(historical=changed), "pending")

    def test_strict_envelope_rejects_malformed_records(self):
        record, _ = self.receipt()
        bad_evidence = (
            {"nativeIssue": True}, {"nativeIssue": 1.0}, {"scenarioIds": [[], []]},
            {"scenarioIds": ["E01", "E01"]}, {"limitations": "a" * 241},
            {"executedAt": "2026-02-30T00:00:00Z"}, {"artifactVersions": []},
            {"artifactRef": "../escape"}, {"findingDispositions": [{}]},
        )
        malformed = [
            b'{"version":1,"version":1}', b"\xff", b" " * 16_385,
            b'{"version":NaN}', b'{"version":Infinity}', b'{"version":-Infinity}',
            b'{"version":1e10}', b'{"version":true}', b'{"version":0}', b'{"version":"2"}',
            b'{"version":2,"duplicate":{"a":1,"a":2}}', b'[' * 8 + b'0' + b']' * 8,
            b'{"version":2,"scalar":1.2}', b'{"version":2,"scalar":true}',
            b'{"version":2,"scalar":2147483648}', b'{"version":2147483648}',
            br'{"version":2,"scalar":"\ud800"}', encode({"version": 2, "items": [0] * 33}),
            encode({**record, "gateRow": "unknown"}), encode({**record, "environmentId": "other"}),
            *(encode({**record, "evidence": {**record["evidence"], "scenarioIds": [value]}})
              for value in ("E99", "a/b", 1)),
            encode({**record, "unexpected": "value"}),
            encode({**record, "executionState": []}),
            *(encode({**record, "evidence": {**record["evidence"], **update}})
              for update in bad_evidence),
        ]
        for raw in malformed:
            with self.subTest(raw=raw[:120]), self.assertRaisesRegex(ValueError, "INVALID_RECORD"):
                validate_receipt(raw)
        for raw in (encode({**record, "version": 2}), b'{"version":2,"futureField":7}',
                    encode({**record, "evidence": {"version": 2, "futureField": "token"}})):
            with self.assertRaisesRegex(ValueError, "^UNSUPPORTED_RECORD_VERSION$"):
                validate_receipt(raw)

    def test_codec_global_bounds_and_precedence(self):
        record, _ = self.receipt()
        def valid(raw):
            self.assertIsInstance(codec.validate_receipt(raw), dict)
        def invalid(raw):
            with self.assertRaisesRegex(ValueError, "^INVALID_RECORD$"):
                codec.validate_receipt(raw)
        def unsupported(raw):
            with self.assertRaisesRegex(ValueError, "^UNSUPPORTED_RECORD_VERSION$"):
                codec.validate_receipt(raw)

        raw = encode(record)
        valid(raw + b" " * (16384 - len(raw)))
        invalid(raw + b" " * (16385 - len(raw)))
        valid(encode({**record, "evidence": {**record["evidence"], "limitations": "x" * 240}}))
        invalid(encode({**record, "evidence": {**record["evidence"], "limitations": "x" * 241}}))
        unsupported(encode({"version": 2, "a": [[[[0]]]]}))  # scalar at depth six
        invalid(encode({"version": 2, "a": [[[[[0]]]]]}))
        unsupported(encode({"version": 2, "a": [0] * 32}))
        invalid(encode({"version": 2, "a": [0] * 33}))
        for value in (-2147483648, 2147483647):
            unsupported(encode({"version": 2, "a": value}))
        for value in (-2147483649, 2147483648):
            invalid(encode({"version": 2, "a": value}))
        unsupported(encode({"version": 2, "a": "x" * 240}))
        invalid(encode({"version": 2, "a": "x" * 241}))
        unsupported(encode({"version": 2, "a" * 96: 0}))
        invalid(encode({"version": 2, "a" * 97: 0}))
        invalid(br'{"version":2,"a":1,"\u0061":2}')
        invalid(b'{"version":2,"a":"\xc0\xaf"}')
        invalid(b'{"version":2,"a":' + b'[' * 5000 + b'0' + b']' * 5000 + b'}')
        unsupported(encode({**record, "version": 2, "evidence": {"version": 0}}))
        invalid(encode({**record, "version": 2, "evidence": {"version": False}}))

    def test_codec_v1_boundaries_and_closed_fields(self):
        record, _ = self.receipt()
        evidence = record["evidence"]
        def data(**updates):
            return encode({**record, "evidence": {**evidence, **updates}})
        artifacts = [{"artifactRef": f"ref{i}", "version": "v"} for i in range(33)]
        findings = [{"findingRef": f"finding{i}", "dispositionRef": "ok"} for i in range(33)]
        for raw in (data(artifactVersions=artifacts[:32]), data(findingDispositions=findings[:32]),
                    data(nativeIssue=2147483647), data(executedAt="2024-02-29T23:59:59Z"),
                    data(method="a" * 96)):
            self.assertIsInstance(codec.validate_receipt(raw), dict)
        for raw in (data(artifactVersions=artifacts), data(findingDispositions=findings),
                    data(artifactVersions=artifacts[:1] * 2), data(findingDispositions=findings[:1] * 2),
                    data(nativeIssue=0), data(nativeIssue=2147483648), data(method="a" * 97),
                    data(executedAt="2023-02-29T23:59:59Z"), data(executedAt="2024-02-29T23:59:59+00:00"),
                    data(artifactVersions=[{**artifacts[0], "extra": "x"}]),
                    data(findingDispositions=[{**findings[0], "extra": "x"}])):
            with self.subTest(raw=raw[:150]), self.assertRaisesRegex(ValueError, "^INVALID_RECORD$"):
                codec.validate_receipt(raw)

    def test_codec_import_is_the_conformance_decoder(self):
        self.assertIs(validate_receipt, codec.validate_receipt)

    def test_direct_entry_without_pythonpath(self):
        env = os.environ.copy()
        env.pop("PYTHONPATH", None)
        result = subprocess.run(
            [sys.executable, str(Path(__file__).resolve()),
             "VerificationEvidenceContractTests.test_strict_envelope_rejects_malformed_records"],
            cwd=ROOT, env=env, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("Ran 1 test", result.stderr)

    def test_receipt_timestamp_separator_and_utc_suffix(self):
        record, _ = self.receipt()
        for timestamp in ("2026-11-17t00:00:00Z", "2016-12-31t23:59:60Z"):
            with self.subTest(timestamp=timestamp):
                record["evidence"]["executedAt"] = timestamp
                decoded = validate_receipt(encode(record))
                self.assertEqual(decoded["evidence"]["executedAt"], timestamp)
        for timestamp in ("2026-11-17T00:00:00z", "2026-11-17t00:00:00z"):
            with self.subTest(timestamp=timestamp), self.assertRaisesRegex(ValueError, "^INVALID_RECORD$"):
                record["evidence"]["executedAt"] = timestamp
                validate_receipt(encode(record))

    def test_receipt_leap_seconds_and_ordering(self):
        record, _ = self.receipt()
        for timestamp in ("1972-06-30T23:59:60Z", "2016-12-31T23:59:60Z"):
            with self.subTest(timestamp=timestamp):
                record["evidence"]["executedAt"] = timestamp
                self.assertEqual(validate_receipt(encode(record))["evidence"]["executedAt"], timestamp)
        for timestamp in ("2016-12-30T23:59:60Z", "2017-12-31T23:59:60Z",
                          "2016-12-31T12:59:60Z", "2016-12-31T23:58:60Z",
                          "2016-12-31T23:59:61Z"):
            with self.subTest(timestamp=timestamp), self.assertRaisesRegex(ValueError, "^INVALID_RECORD$"):
                record["evidence"]["executedAt"] = timestamp
                validate_receipt(encode(record))
        self.assertLess(instant("2016-12-31T23:59:59Z"), instant("2016-12-31T23:59:60Z"))
        self.assertLess(instant("2016-12-31T23:59:60Z"), instant("2017-01-01T00:00:00Z"))

    def test_external_registry_and_budgets_remain_proposed(self):
        matrix = read_json(ROOT / "docs/research/t12-validation-matrix.json")
        rows = matrix["external_rows"]
        self.assertEqual({row["id"] for row in rows}, EXTERNAL)
        self.assertEqual(len(rows), 10)
        self.assertTrue(all(row["status"] == "not-run" and "trace-hash-date" in row["required_evidence"]
                            for row in rows))
        self.assertEqual(matrix["accessibility_candidate"]["status"], "not-run")
        self.assertEqual([(row["id"], row["p95_ms"], row["p99_ms"])
                          for row in matrix["budget_candidates"]],
                         [("commit-ack", 250, 750), ("peer-visible", 500, 1000),
                          ("cold-launch", 5000, 7500), ("reconnect", 3000, 5000),
                          ("render", 32, 50)])


if __name__ == "__main__":
    unittest.main()
