"""Synthetic Cartesian coverage for T12 receipt state, cleanup and result."""

from itertools import product
import json
from pathlib import Path
import sys

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
if str(REPOSITORY_ROOT) not in sys.path:
    sys.path.insert(0, str(REPOSITORY_ROOT))

from scripts.verification.t12_receipt_codec import CLEANUP, RESULTS, STATES, validate_receipt
from scripts.verification.t12_row_audit import AuthorityRegistry, Outcome, digest, encode, qualifies

NOW = "2026-12-30T12:00:00Z"
CANDIDATE = "a" * 40
ARTIFACT = b"synthetic T12 receipt state coverage artifact\n"
KEY = ("GB-T12-S1-E01", "offline")


def _fixture(state, cleanup, result):
    """Build a fresh receipt plus its two independent observer records."""
    artifact_sha = digest(ARTIFACT)
    metadata = {
        "candidateSha": CANDIDATE, "nativeIssue": 389, "scenarioIds": ["E01"],
        "executedAt": NOW, "method": "synthetic-state-product", "environment": "offline-fixture",
        "artifactVersions": [{"artifactRef": "state-coverage", "version": "1"}],
        "verifierRef": "fixture-verifier", "scope": "receipt-state-cleanup-result",
        "limitations": "Synthetic fixture only; no runtime or release credit.",
        "artifactRef": "state-coverage", "findingDispositions": [],
    }
    approval = {
        "metadata": metadata, "runId": "coverage-run", "artifactSha256": artifact_sha,
        "resultObserver": "result-observer", "cleanupObserver": "cleanup-observer",
        "authorityRef": "qualification-grant", "resourceful": True,
        "configurationRef": "fixture-config", "supportedConfiguration": True,
        "prerequisiteRefs": ["fixture-prerequisite"], "freshUntil": "2026-12-31T00:00:00Z",
        "projection": ["coverage", "state-coverage"],
    }
    subject = [*KEY, digest(encode(approval))]
    authorities = AuthorityRegistry(
        issuers={("qualification", "qualification-grant"): "qualification-issuer",
                 ("prerequisite", "fixture-prerequisite"): "prerequisite-issuer"},
        grants={
            "qualification-grant": {"subject": subject, "authorityRef": "qualification-issuer",
                "issuedAt": "2026-12-29T00:00:00Z", "expiresAt": "2026-12-31T00:00:00Z",
                "decision": "approved"},
            "fixture-prerequisite": {"subject": ["fixture-prerequisite", *subject],
                "authorityRef": "prerequisite-issuer", "issuedAt": "2026-12-29T00:00:00Z",
                "expiresAt": "2026-12-31T00:00:00Z", "decision": "approved"},
        },
    )
    receipt = {"version": 1, "requirementId": KEY[0], "gateRow": KEY[1],
        "environmentId": "offline-fixture", "runId": "coverage-run", "executionState": state,
        "cleanup": cleanup, "artifactSha256": artifact_sha,
        "evidence": {"version": 1, **metadata, "evidenceClass": "fixture", "result": result}}
    observation = {"requirementId": KEY[0], "gateRow": KEY[1], "runId": "coverage-run",
        "observerRef": "result-observer", "candidateSha": CANDIDATE,
        "environmentId": "offline-fixture", "configurationRef": "fixture-config",
        "artifactSha256": artifact_sha, "executionState": state, "result": result}
    inventory = {"requirementId": KEY[0], "gateRow": KEY[1], "runId": "coverage-run",
        "observerRef": "cleanup-observer", "candidateSha": CANDIDATE,
        "environmentId": "offline-fixture", "configurationRef": "fixture-config",
        "artifactSha256": artifact_sha, "cleanup": cleanup, "ownedCreated": 1,
        "ownedRemaining": 0 if cleanup == "verified" else 1, "foreignSentinel": 1}
    return encode(receipt), {KEY: approval}, observation, inventory, authorities


def expected(state, cleanup, result):
    """Expectation table: incomplete success is impossible; failures stay failures."""
    if state != "completed" and result == "pass":
        return "impossible", Outcome.INELIGIBLE
    if state != "completed" or result == "blocked":
        return "ineligible", Outcome.INELIGIBLE
    if result == "fail":
        return "qualified", Outcome.VERIFIED_FAIL
    if cleanup == "verified":
        return "qualified", Outcome.VERIFIED_PASS
    return "ineligible", Outcome.INELIGIBLE


def generate_report():
    cases = []
    for state, cleanup, result in product(sorted(STATES), sorted(CLEANUP), sorted(RESULTS)):
        data, registry, observation, inventory, authorities = _fixture(state, cleanup, result)
        validate_receipt(data)
        actual = qualifies(data, KEY, registry, ARTIFACT, observation, inventory, NOW, authorities).outcome
        category, wanted = expected(state, cleanup, result)
        if actual is not wanted:
            raise AssertionError(f"{state}/{cleanup}/{result}: expected {wanted.value}, got {actual.value}")
        cases.append({"executionState": state, "cleanup": cleanup, "result": result,
            "structurallyAccepted": True, "classification": category, "expectation": wanted.value,
            "qualification": actual.value,
            "unsupportedPositiveCredit": result == "pass" and wanted is not Outcome.VERIFIED_PASS})

    data, registry, observation, _inventory, authorities = _fixture("completed", "verified", "pass")
    try:
        qualifies(data, KEY, registry, ARTIFACT, observation, None, NOW, authorities)
    except ValueError as error:
        if str(error) != "DEPENDENCY_UNAVAILABLE":
            raise
        control = "DEPENDENCY_UNAVAILABLE"
    else:
        control = "unsupported-positive-credit"
    counts = {name: sum(case["classification"] == name for case in cases)
              for name in ("impossible", "ineligible", "qualified")}
    unsupported = sum(case["unsupportedPositiveCredit"] for case in cases) + (control != "DEPENDENCY_UNAVAILABLE")
    return {"stableId": "GB-T12.S1", "evidenceLevel": "synthetic conformance only", "cases": cases,
        "controls": [{"id": "missing-independent-cleanup-evidence", "classification": "blocked",
                      "qualification": control}],
        "totals": {"structuralAccepted": sum(case["structurallyAccepted"] for case in cases),
                   **counts, "unsupportedPositiveCredit": unsupported},
        "missingIndependentCleanupEvidence": "blocked" if control == "DEPENDENCY_UNAVAILABLE" else control}


def main():
    print(json.dumps(generate_report(), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
