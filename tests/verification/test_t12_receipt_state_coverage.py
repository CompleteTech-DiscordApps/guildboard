"""Focused offline coverage for execution state, result, and cleanup credit."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.verification import t12_receipt_state_coverage as coverage
from scripts.verification.t12_receipt_codec import CLEANUP, RESULTS, STATES


class ReceiptStateCoverageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = coverage.generate_report()

    def test_bounded_enum_product_is_structural_and_qualification_are_separate(self):
        cases = self.report["cases"]
        expected_keys = {(state, cleanup, result)
                         for state in STATES for cleanup in CLEANUP for result in RESULTS}
        actual_keys = {(case["executionState"], case["cleanup"], case["result"])
                       for case in cases}
        self.assertEqual(actual_keys, expected_keys)
        self.assertEqual(len(cases), len(expected_keys))
        self.assertTrue(all(case["structurallyAccepted"] for case in cases))

    def test_t12_expectations_distinguish_impossible_ineligible_and_qualified(self):
        by_key = {(case["executionState"], case["cleanup"], case["result"]): case
                  for case in self.report["cases"]}
        for state in STATES:
            for cleanup in CLEANUP:
                for result in RESULTS:
                    case = by_key[state, cleanup, result]
                    if state != "completed" and result == "pass":
                        expected_qualification = "ineligible"
                        expected_classification = "impossible"
                    elif state == "completed" and result == "fail":
                        expected_qualification = "fail"
                        expected_classification = "qualified"
                    elif state == "completed" and result == "pass" and cleanup == "verified":
                        expected_qualification = "pass"
                        expected_classification = "qualified"
                    else:
                        expected_qualification = "ineligible"
                        expected_classification = "ineligible"
                    self.assertEqual(case["qualification"], expected_qualification,
                                     (state, cleanup, result))
                    self.assertEqual(case["classification"], expected_classification,
                                     (state, cleanup, result))
                    self.assertEqual(case["unsupportedPositiveCredit"],
                                     result == "pass" and expected_qualification != "pass",
                                     (state, cleanup, result))

    def test_missing_independent_cleanup_evidence_stays_ineligible_and_isolated(self):
        controls = self.report["controls"]
        missing = [control for control in controls
                   if control.get("id") == "missing-independent-cleanup-evidence"]
        self.assertEqual(len(missing), 1)
        self.assertEqual(missing[0]["qualification"], "DEPENDENCY_UNAVAILABLE")
        self.assertEqual(missing[0]["classification"], "blocked")

        # The control must not mutate shared inputs used by the product cases.
        before = [(case["executionState"], case["cleanup"], case["result"],
                   case["qualification"], case["classification"])
                  for case in self.report["cases"]]
        after_report = coverage.generate_report()
        after = [(case["executionState"], case["cleanup"], case["result"],
                  case["qualification"], case["classification"])
                 for case in after_report["cases"]]
        self.assertEqual(after, before)


if __name__ == "__main__":
    unittest.main()
