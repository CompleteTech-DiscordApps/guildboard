import copy
import unittest

from scripts.verification.t12_observer_disagreement import compare


class ObserverDisagreementTest(unittest.TestCase):
    def setUp(self):
        self.roster = [
            {"id": "task-a", "environment": "review", "gate": "GB-T13.G1",
             "cases": ["same", "left-only", "double-fail"]},
            {"id": "task-a", "environment": "review", "gate": "GB-T13.G2",
             "cases": ["same", "second-gate"]},
            {"id": "task-a", "environment": "desktop", "gate": "GB-T13.G1",
             "cases": ["out-of-environment"]},
            {"id": "task-b", "environment": "review", "gate": "GB-T13.G1",
             "cases": ["out-of-task"]},
        ]
        self.context = dict(candidate="abc123", platform="browser", environment="review", task="task-a")

    def observation(self, case, outcome="pass", **updates):
        result = {"candidateSha": "abc123", "platform": "browser", "environment": "review",
                  "task": "task-a", "gate": "GB-T13.G1", "case": case,
                  "observer": "reviewer-a", "outcome": outcome}
        result.update(updates)
        return result

    def test_reports_outcome_disagreements_missing_sides_and_double_failure(self):
        left = [self.observation("same"), self.observation("left-only"),
                self.observation("double-fail", "fail")]
        right = [self.observation("same", "fail", observer="reviewer-b"),
                 self.observation("double-fail", "fail", observer="reviewer-b")]
        result = compare(self.roster, left, right, **self.context)
        self.assertEqual(result["outcomeDisagreements"], [
            {"gate": "GB-T13.G1", "case": "same", "left": "pass", "right": "fail"}
        ])
        self.assertEqual(result["missingFromLeft"], [
            {"gate": "GB-T13.G2", "case": "same"},
            {"gate": "GB-T13.G2", "case": "second-gate"},
        ])
        self.assertEqual(result["missingFromRight"], [
            {"gate": "GB-T13.G1", "case": "left-only"},
            {"gate": "GB-T13.G2", "case": "same"},
            {"gate": "GB-T13.G2", "case": "second-gate"},
        ])
        self.assertEqual(result["sharedFailures"], [
            {"gate": "GB-T13.G1", "case": "double-fail", "left": "fail", "right": "fail"}
        ])

    def test_repeated_case_names_across_gates_are_separate(self):
        left = [self.observation("same"), self.observation("same", gate="GB-T13.G2")]
        right = [self.observation("same", observer="reviewer-b", gate="GB-T13.G2"),
                 self.observation("same", observer="reviewer-b")]
        result = compare(self.roster, left, right, **self.context)
        self.assertEqual(result["agreement"], [
            {"gate": "GB-T13.G1", "case": "same"},
            {"gate": "GB-T13.G2", "case": "same"},
        ])

    def test_absent_reviewer_is_missing_coverage(self):
        result = compare(self.roster, [], [self.observation("same", observer="reviewer-b")], **self.context)
        self.assertEqual(result["missingFromLeft"], [
            {"gate": "GB-T13.G1", "case": "double-fail"},
            {"gate": "GB-T13.G1", "case": "left-only"},
            {"gate": "GB-T13.G1", "case": "same"},
            {"gate": "GB-T13.G2", "case": "same"},
            {"gate": "GB-T13.G2", "case": "second-gate"},
        ])
        self.assertEqual(result["missingFromRight"], [
            {"gate": "GB-T13.G1", "case": "double-fail"},
            {"gate": "GB-T13.G1", "case": "left-only"},
            {"gate": "GB-T13.G2", "case": "same"},
            {"gate": "GB-T13.G2", "case": "second-gate"},
        ])

    def test_complete_agreement_on_subset_does_not_hide_missing_cases(self):
        left = [self.observation("same")]
        right = [self.observation("same", observer="reviewer-b")]
        result = compare(self.roster, left, right, **self.context)
        self.assertEqual(result["agreement"], [{"gate": "GB-T13.G1", "case": "same"}])
        self.assertEqual(len(result["missingFromLeft"]), 4)
        self.assertEqual(len(result["missingFromRight"]), 4)

    def test_wrong_candidate_and_platform_are_excluded(self):
        left = [self.observation("same", candidateSha="other"),
                self.observation("left-only", platform="mobile")]
        right = [self.observation("same", observer="reviewer-b")]
        result = compare(self.roster, left, right, **self.context)
        self.assertEqual(result["missingFromLeft"][0], {"gate": "GB-T13.G1", "case": "double-fail"})
        self.assertEqual(len(result["missingFromLeft"]), 5)

    def test_input_permutations_have_identical_output(self):
        left = [self.observation("same"), self.observation("left-only"),
                self.observation("double-fail", "fail")]
        right = [self.observation("same", "fail", observer="reviewer-b"),
                 self.observation("double-fail", "fail", observer="reviewer-b")]
        first = compare(self.roster, left, right, **self.context)
        second = compare(list(reversed(self.roster)), list(reversed(left)), list(reversed(right)), **self.context)
        self.assertEqual(first, second)

    def test_invalid_records_duplicates_and_reused_observer_are_rejected(self):
        invalids = [
            [self.observation("same", outcome="secret payload")],
            [self.observation("same", extra="value")],
            [self.observation("same", observer=" ")],
            [self.observation("same", gate="unknown")],
        ]
        for records in invalids:
            with self.subTest(records=records), self.assertRaisesRegex(ValueError, "^invalid observation input$"):
                compare(self.roster, records, [], **self.context)
        duplicate = self.observation("same")
        with self.assertRaises(ValueError):
            compare(self.roster, [duplicate, copy.deepcopy(duplicate)], [], **self.context)
        with self.assertRaises(ValueError):
            compare(self.roster, [duplicate], [dict(duplicate)], **self.context)

    def test_invalid_roster_and_no_expected_cases_are_rejected(self):
        with self.assertRaises(ValueError):
            compare([], [], [], **self.context)
        malformed = copy.deepcopy(self.roster)
        malformed[0]["cases"] = ["same", "same"]
        with self.assertRaises(ValueError):
            compare(malformed, [], [], **self.context)


if __name__ == "__main__":
    unittest.main()
