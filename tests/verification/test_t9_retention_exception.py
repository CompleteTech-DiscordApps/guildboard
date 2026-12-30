"""Redacted synthetic examples for paired T9 retention exceptions."""

import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts" / "verification"))
from t9_retention_exception import (
    DependencyUnavailable,
    InvalidRecord,
    UnsupportedRecordVersion,
    evaluate_pair,
)


NOW = "2026-12-29T12:00:00Z"
EXCEPTION_REF = "exception-redacted-01"


def pair():
    exception = {
        "version": 1,
        "scope": "scope-redacted-board-01",
        "severity": "moderate",
        "approverRef": "approver-redacted-01",
        "rationale": "bounded synthetic rationale",
        "controls": ["control-redacted-01", "control-redacted-02"],
        "expiresAt": "2026-12-30T12:00:00Z",
        "closureCriteria": "closure-redacted-01",
    }
    retention = {
        "version": 1,
        "exceptionRef": EXCEPTION_REF,
        "purpose": "purpose-redacted-01",
        "accessPolicyRef": "policy-redacted-01",
        "reviewAt": "2026-12-29T11:00:00Z",
        "destructionCriteria": "destruction-redacted-01",
    }
    registry = {
        "exceptions": {EXCEPTION_REF: copy.deepcopy(exception)},
        "authorities": {"approver-redacted-01": ["scope-redacted-board-01"]},
        "retention": {
            EXCEPTION_REF: {
                "subject": "subject-redacted-01",
                "action": "retain-redacted-01",
                "purpose": "purpose-redacted-01",
                "accessPolicyRef": "policy-redacted-01",
                "destructionCriteria": "destruction-redacted-01",
            }
        },
    }
    return exception, retention, registry


class RetentionExceptionTests(unittest.TestCase):
    def evaluate(self, exception, retention, registry, *, subject="subject-redacted-01",
                 action="retain-redacted-01", now=NOW):
        return evaluate_pair(exception, retention, registry, subject=subject, action=action, now=now)

    def test_valid_pair_resolves_reference_and_reports_review_timing(self):
        result = self.evaluate(*pair())
        self.assertTrue(result.valid)
        self.assertTrue(result.review_due)
        self.assertEqual(result.expires_at, "2026-12-30T12:00:00Z")

    def test_wrong_subject_or_action_is_rejected(self):
        exception, retention, registry = pair()
        with self.assertRaises(InvalidRecord):
            self.evaluate(exception, retention, registry, subject="subject-redacted-other")
        with self.assertRaises(InvalidRecord):
            self.evaluate(exception, retention, registry, action="delete-redacted-01")

    def test_wrong_approver_scope_is_rejected(self):
        exception, retention, registry = pair()
        exception["scope"] = "scope-redacted-other-01"
        registry["exceptions"][EXCEPTION_REF] = copy.deepcopy(exception)
        with self.assertRaises(InvalidRecord):
            self.evaluate(exception, retention, registry)

    def test_duplicate_controls_are_rejected(self):
        exception, retention, registry = pair()
        exception["controls"].append(exception["controls"][0])
        with self.assertRaises(InvalidRecord):
            self.evaluate(exception, retention, registry)

    def test_missing_authority_evidence_is_unavailable(self):
        exception, retention, registry = pair()
        registry["authorities"].clear()
        with self.assertRaises(DependencyUnavailable):
            self.evaluate(exception, retention, registry)

    def test_expiry_at_evaluation_instant_is_expired(self):
        exception, retention, registry = pair()
        exception["expiresAt"] = NOW
        registry["exceptions"][EXCEPTION_REF] = copy.deepcopy(exception)
        with self.assertRaises(InvalidRecord):
            self.evaluate(exception, retention, registry)

    def test_mismatched_reference_is_rejected(self):
        exception, retention, registry = pair()
        other_ref = "exception-redacted-other"
        other = copy.deepcopy(exception)
        other["scope"] = "scope-redacted-other-01"
        registry["exceptions"][other_ref] = other
        registry["retention"][other_ref] = copy.deepcopy(registry["retention"][EXCEPTION_REF])
        retention["exceptionRef"] = "exception-redacted-other"
        with self.assertRaises(InvalidRecord):
            self.evaluate(exception, retention, registry)

    def test_registry_and_trusted_time_outages_are_distinct_from_bad_records(self):
        exception, retention, _ = pair()
        with self.assertRaises(DependencyUnavailable):
            self.evaluate(exception, retention, None)
        _, _, registry = pair()
        with self.assertRaises(DependencyUnavailable):
            self.evaluate(exception, retention, registry, now=None)
        malformed = copy.deepcopy(exception)
        malformed["unexpected"] = "redacted"
        with self.assertRaises(InvalidRecord):
            self.evaluate(malformed, retention, registry)

    def test_unsupported_version_is_distinct(self):
        exception, retention, registry = pair()
        exception["version"] = 2
        with self.assertRaises(UnsupportedRecordVersion):
            self.evaluate(exception, retention, registry)

    def test_review_timing_does_not_change_expiry_or_invent_a_period(self):
        exception, retention, registry = pair()
        retention["reviewAt"] = "2026-12-29T12:00:01Z"
        result = self.evaluate(exception, retention, registry)
        self.assertFalse(result.review_due)
        self.assertEqual(result.expires_at, exception["expiresAt"])


if __name__ == "__main__":
    unittest.main()
