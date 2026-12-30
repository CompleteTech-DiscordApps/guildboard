"""Focused tests for bounded offline qualification of required T12 rows."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.verification.t12_required_outcomes import evaluate_required
from scripts.verification.t12_row_audit import encode
from test_t12_verification_evidence_contract import VerificationEvidenceContractTests

NOW = "2026-11-17T00:01:00Z"


def valid_row(requirement, row, *, result="pass", scope="test-only"):
    """Build an independently authorized row using the established real fixture."""
    VerificationEvidenceContractTests.setUpClass()
    fixture = VerificationEvidenceContractTests()
    record, key, registry, artifact, observation, inventory, trusted_time, authorities = (
        fixture.qualification_inputs(requirement=requirement, row=row, result=result, scope=scope)
    )
    return key, (key, registry, artifact, observation, inventory, authorities), trusted_time, encode(record)


class RequiredOutcomesTests(unittest.TestCase):
    def setUp(self):
        self.a = valid_row("alpha", "offline")
        self.b = valid_row("beta", "offline")

    def test_complete_matching_passes_succeed(self):
        required = [self.a[0], self.b[0]]
        result = evaluate_required(required, {self.a[0]: self.a[3], self.b[0]: self.b[3]},
                                   {self.a[0]: self.a[1], self.b[0]: self.b[1]}, NOW)
        self.assertEqual(result.outcome, "pass")
        self.assertEqual([row.outcome for row in result.rows], ["pass", "pass"])

    def test_verified_failure_is_retained_with_missing_sibling(self):
        failed = valid_row("alpha", "offline", result="fail")
        missing_key = ("beta", "offline")
        result = evaluate_required([failed[0], missing_key], {failed[0]: failed[3], missing_key: b"bad"},
                                   {failed[0]: failed[1]}, NOW)
        self.assertEqual(result.outcome, "fail")
        self.assertEqual([row.outcome for row in result.rows], ["fail", "ineligible"])
        self.assertEqual(result.rows[1].diagnostic, "MISSING_ROW_INPUT")

    def test_malformed_receipt_does_not_hide_verified_failure(self):
        failed = valid_row("alpha", "offline", result="fail")
        malformed_key = ("beta", "offline")
        result = evaluate_required([failed[0], malformed_key], {failed[0]: failed[3], malformed_key: b"{"},
                                   {failed[0]: failed[1], malformed_key: self.b[1]}, NOW)
        self.assertEqual(result.outcome, "fail")
        self.assertEqual(result.rows[1].diagnostic, "INVALID_RECEIPT")

    def test_duplicate_requirements_and_unrelated_expectations_are_rejected(self):
        duplicate = evaluate_required([self.a[0], self.a[0]], {self.a[0]: self.a[3]},
                                      {self.a[0]: self.a[1]}, NOW)
        self.assertEqual(duplicate.outcome, "blocked")
        self.assertIn("DUPLICATE_REQUIRED_KEY", {row.diagnostic for row in duplicate.rows})
        ambiguous = evaluate_required([self.a[0]], [(self.a[0], self.a[3]), (self.a[0], self.a[3])],
                                      {self.a[0]: self.a[1]}, NOW)
        self.assertEqual(ambiguous.outcome, "blocked")
        self.assertEqual(ambiguous.rows[0].diagnostic, "DUPLICATE_EXPECTATION")
        extra = ("unrelated", "offline")
        unrelated = valid_row(*extra)
        result = evaluate_required([self.a[0]], {self.a[0]: self.a[3], extra: unrelated[3]},
                                   {self.a[0]: self.a[1], extra: unrelated[1]}, NOW)
        self.assertEqual(result.outcome, "blocked")
        self.assertEqual(result.diagnostic, "EXTRA_EXPECTATION")

    def test_malformed_required_key_has_controlled_diagnostic(self):
        result = evaluate_required([(["unhashable"], "offline")], {}, {}, NOW)
        self.assertEqual(result.outcome, "blocked")
        self.assertEqual(result.diagnostic, "INVALID_EXPECTATIONS")

    def test_mixed_candidates_do_not_satisfy_complete_set(self):
        mixed = self.b[3].replace(b'"candidateSha":"1111111111111111111111111111111111111111"',
                                  b'"candidateSha":"2222222222222222222222222222222222222222"')
        result = evaluate_required([self.a[0], self.b[0]], {self.a[0]: self.a[3], self.b[0]: mixed},
                                   {self.a[0]: self.a[1], self.b[0]: self.b[1]}, NOW)
        self.assertEqual(result.outcome, "blocked")
        self.assertEqual(result.rows[0].outcome, "pass")
        self.assertNotEqual(result.rows[1].outcome, "pass")

    def test_empty_requirements_are_blocked(self):
        result = evaluate_required([], {}, {}, NOW)
        self.assertEqual(result.outcome, "blocked")
        self.assertEqual(result.rows, ())

    def test_order_independent_results_and_row_retention(self):
        required = [self.a[0], self.b[0]]
        forward = evaluate_required(required, {self.a[0]: self.a[3], self.b[0]: self.b[3]},
                                    {self.a[0]: self.a[1], self.b[0]: self.b[1]}, NOW)
        reverse = evaluate_required(list(reversed(required)), {self.b[0]: self.b[3], self.a[0]: self.a[3]},
                                    {self.b[0]: self.b[1], self.a[0]: self.a[1]}, NOW)
        self.assertEqual(forward.outcome, reverse.outcome)
        self.assertEqual({row.key: row.outcome for row in forward.rows},
                         {row.key: row.outcome for row in reverse.rows})

    def test_unavailable_inputs_are_controlled(self):
        result = evaluate_required([self.a[0]], {self.a[0]: self.a[3]}, {self.a[0]: None}, NOW)
        self.assertEqual(result.outcome, "blocked")
        self.assertEqual(result.rows[0].diagnostic, "INVALID_ROW_INPUT")


if __name__ == "__main__":
    unittest.main()


def load_tests(loader, standard_tests, pattern):
    """Exclude the imported fixture class from this file's focused test suite."""
    return loader.loadTestsFromTestCase(RequiredOutcomesTests)
