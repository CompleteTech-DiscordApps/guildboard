"""Synthetic reconciliation tests for T9 findings and decoded T12 evidence."""

import unittest
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification.t9_finding_coverage import reconcile


CANDIDATE = "a" * 40
OTHER = "b" * 40


def inventory(findings=None):
    return {"candidateSha": CANDIDATE, "scope": "security-review",
            "findings": findings if findings is not None else [
                {"findingRef": "finding-high", "severity": "high"}]}


def receipt(entries, *, candidate=CANDIDATE, scope="security-review", result="pass"):
    return {"candidateSha": candidate, "scope": scope, "result": result,
            "findingDispositions": entries}


def disposition(*, candidate=CANDIDATE, scope="security-review", finding="finding-high",
                status="verified_remediation", authority="authority-1", severity="high"):
    return {"candidateSha": candidate, "scope": scope, "findingRef": finding,
            "severity": severity, "status": status, "authorityRef": authority}


def authority(*, candidate=CANDIDATE, scope="security-review", ref="disposition-1",
              authorized=True):
    return {"candidateSha": candidate, "scope": scope, "dispositionRef": ref,
            "authorized": authorized}


class FindingCoverageTests(unittest.TestCase):
    def complete(self, evidence=None, findings=None, dispositions=None, authorities=None):
        return reconcile(
            inventory(findings),
            evidence if evidence is not None else [receipt([
                {"findingRef": "finding-high", "dispositionRef": "disposition-1"}])],
            dispositions if dispositions is not None else {"disposition-1": disposition()},
            authorities if authorities is not None else {"authority-1": authority()},
        )

    def test_omitted_critical_finding_remains_visible(self):
        result = self.complete(findings=[
            {"findingRef": "finding-high", "severity": "high"},
            {"findingRef": "finding-critical", "severity": "critical"},
        ])
        self.assertEqual(result["status"], "fail")
        self.assertIn({"findingRef": "finding-critical", "reasonCode": "UNRESOLVED_CRITICAL"},
                      result["findings"])

    def test_disposition_reused_from_another_candidate_is_rejected(self):
        result = self.complete(evidence=[
            receipt([{"findingRef": "finding-high", "dispositionRef": "disposition-1"}]),
            receipt([{"findingRef": "finding-high", "dispositionRef": "disposition-1"}],
                    candidate=OTHER),
        ])
        self.assertEqual(result["findings"][0]["reasonCode"], "BINDING_MISMATCH")
        self.assertEqual(result["status"], "pending")

    def test_conflicting_duplicates_are_not_selected_by_order(self):
        result = self.complete(evidence=[receipt([
            {"findingRef": "finding-high", "dispositionRef": "disposition-1"},
            {"findingRef": "finding-high", "dispositionRef": "disposition-2"},
        ])], dispositions={"disposition-1": disposition(),
                            "disposition-2": disposition(authority="authority-2")},
           authorities={"authority-1": authority(), "authority-2": authority(ref="disposition-2")})
        self.assertEqual(result["findings"][0]["reasonCode"], "CONFLICTING_DUPLICATE")

    def test_complete_control_resolves_only_matching_candidate_and_scope(self):
        result = self.complete()
        self.assertEqual(result["status"], "pass")
        self.assertEqual(result["findings"][0]["reasonCode"], "VERIFIED_REMEDIATION")
        self.assertEqual(set(result["findings"][0]),
                         {"findingRef", "dispositionRef", "reasonCode"})

    def test_unavailable_registry_keeps_finding_pending_and_failure_visible(self):
        result = reconcile(inventory(), [receipt([
            {"findingRef": "finding-high", "dispositionRef": "disposition-1"}], result="fail")],
            None, None)
        self.assertEqual(result["status"], "fail")
        self.assertEqual(result["findings"][0]["reasonCode"], "REGISTRY_UNAVAILABLE")
        self.assertEqual(result["verifiedFailures"], [{"reasonCode": "VERIFIED_FAILURE"}])

    def test_missing_authority_is_distinct_from_unresolved_finding(self):
        result = self.complete(authorities={})
        self.assertEqual(result["findings"][0]["reasonCode"], "MISSING_AUTHORITY")

    def test_unrelated_disposition_is_returned_as_opaque_references(self):
        result = self.complete(evidence=[receipt([
            {"findingRef": "outside-inventory", "dispositionRef": "disposition-x"}])])
        self.assertEqual(result["unrelatedDispositions"], [{
            "findingRef": "outside-inventory", "dispositionRef": "disposition-x",
            "reasonCode": "UNRELATED_DISPOSITION"}])


if __name__ == "__main__":
    unittest.main()
