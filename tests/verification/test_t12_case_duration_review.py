"""Synthetic timing checks for the audited T12 case shard manifest."""

import copy
import json
import unittest
from itertools import combinations_with_replacement, product

from scripts.verification import t12_case_shards as shards
from scripts.verification import t12_regression_matrix as regression
from scripts.verification.t12_case_duration_review import review_case_durations
from scripts.verification.t12_shard_assignment import build_manifest


GATE = "GB-T13.G1"
RUN = {"candidateSha": "a" * 40, "runId": "timing-run"}


def key(case, environment="offline", gate=GATE):
    return {"row": "row", "environment": environment, "gate": gate, "case": case}


def interval(start, end):
    return {"startMs": start, "endMs": end}


def observation(case, start, end):
    return {**case, **interval(start, end)}


def worker(name, observations, start=1000, end=11000):
    return {**RUN, "workerId": name, "windowStartMs": start, "windowEndMs": end,
            "observations": observations}


class CaseDurationReviewTest(unittest.TestCase):
    def setUp(self):
        self.offline = key("shared")
        self.hosted = key("shared", "hosted")
        self.other_gate = key("shared", gate="GB-T13.G2")
        self.report = {"rows": [
            {"id": "row", "environment": "offline", "gates": [GATE, "GB-T13.G2"],
             "casesByGate": {GATE: ["shared", "inner", "late", "zero"],
                             "GB-T13.G2": ["shared"]}},
            {"id": "row", "environment": "hosted", "gates": [GATE],
             "casesByGate": {GATE: ["shared"]}},
        ]}
        self.manifest = {**RUN, "assignments": [
            {"workerId": "b", "cases": [self.hosted]},
            {"workerId": "a", "cases": [self.offline, key("inner"), key("late"),
                                        key("zero"), self.other_gate]},
        ]}
        self.estimates = [{**case, "estimatedSeconds": seconds} for case, seconds in (
            (self.hosted, 2), (self.offline, 4), (key("inner"), 0.5),
            (key("late"), 1), (key("zero"), 0), (self.other_gate, 3))]
        self.a = worker("a", [
            observation(key("late"), 8000, 9000),
            observation(self.offline, 2000, 7000),
            observation(key("inner"), 3000, 4000),
            observation(key("zero"), 7500, 7500),
            observation(self.other_gate, 3500, 5000),
        ])
        self.b = worker("b", [observation(self.hosted, 2000, 7000)], 2000, 7000)

    def review(self, *returns):
        return review_case_durations(self.report, self.manifest, self.estimates, list(returns))

    def test_parallel_workers_nested_overlap_and_full_keys(self):
        result = self.review(self.b, self.a)
        self.assertEqual(set(result), {"candidateSha", "runId", "workers", "unassigned",
                                       "evidenceLevel"})
        self.assertEqual(result["candidateSha"], RUN["candidateSha"])
        self.assertEqual(result["runId"], RUN["runId"])
        self.assertEqual(result["evidenceLevel"], "synthetic diagnostic only")
        a, b = result["workers"]
        self.assertEqual((a["workerId"], b["workerId"]), ("a", "b"))
        self.assertEqual(a["status"], "complete")
        self.assertEqual((a["plannedSeconds"], a["comparableEstimatedSeconds"],
                          a["observedSeconds"], a["deltaSeconds"]), (8.5, 8.5, 8.5, 0))
        self.assertEqual(a["busyMs"], 6000)
        self.assertEqual(a["idleMs"], 4000)
        self.assertEqual(a["idleGaps"], [interval(1000, 2000), interval(7000, 8000),
                                         interval(9000, 11000)])
        # Triple concurrency counts once toward the elapsed overlap.
        self.assertEqual(a["overlapMs"], 2000)
        self.assertEqual(a["overlaps"], [interval(3000, 5000)])
        self.assertEqual(len(a["comparable"]), 5)
        for case, start, end, estimate, observed in (
                (self.offline, 2000, 7000, 4, 5), (self.other_gate, 3500, 5000, 3, 1.5),
                (key("zero"), 7500, 7500, 0, 0)):
            self.assertIn({**observation(case, start, end), "estimatedSeconds": estimate,
                           "observedSeconds": observed, "deltaSeconds": observed - estimate},
                          a["comparable"])
        self.assertEqual(b["comparable"], [
            {**observation(self.hosted, 2000, 7000), "estimatedSeconds": 2,
             "observedSeconds": 5, "deltaSeconds": 3}])
        self.assertEqual((b["busyMs"], b["idleMs"], b["overlapMs"]), (5000, 0, 0))
        self.assertEqual(b["overlaps"], [])
        self.assertEqual(b["idleGaps"], [])

    def test_unfinished_and_absent_cases_never_enter_the_comparison(self):
        a, b = self.review(worker("a", [observation(self.offline, 1000, 2250),
                                        observation(key("late"), 3000, None)]))["workers"]
        self.assertEqual(a["status"], "partial")
        self.assertEqual(a["plannedSeconds"], 8.5)
        self.assertEqual((a["comparableEstimatedSeconds"], a["observedSeconds"],
                          a["deltaSeconds"]), (4, 1.25, -2.75))
        self.assertEqual(a["busyMs"], 1250)
        self.assertEqual(a["unfinished"], [observation(key("late"), 3000, None)])
        self.assertEqual(a["missingTiming"], [key("inner"), key("zero"), self.other_gate])
        self.assertEqual(b["status"], "missing")
        self.assertEqual(b["plannedSeconds"], 2)
        self.assertEqual(b["missingTiming"], [self.hosted])
        self.assertEqual(b["comparable"], [])
        for field in ("windowStartMs", "windowEndMs", "busyMs", "idleMs", "idleGaps",
                      "overlapMs", "overlaps", "comparableEstimatedSeconds",
                      "observedSeconds", "deltaSeconds"):
            self.assertIsNone(b[field])

    def test_returned_empty_window_and_zero_duration_are_distinct_from_missing(self):
        a, b = self.review(worker("a", []), worker("b", [
            observation(self.hosted, 0, 0)], 0, 0))["workers"]
        self.assertEqual(a["status"], "empty")
        self.assertEqual(a["idleGaps"], [interval(1000, 11000)])
        self.assertEqual(len(a["missingTiming"]), 5)
        self.assertIsNone(a["observedSeconds"])
        self.assertEqual(b["status"], "complete")
        self.assertEqual((b["observedSeconds"], b["deltaSeconds"]), (0, -2))
        self.assertEqual((b["busyMs"], b["idleMs"], b["overlapMs"]), (0, 0, 0))
        self.assertEqual(b["idleGaps"], [])

    def test_touching_intervals_at_large_clock_values(self):
        end = 2**63 - 1
        a = self.review(worker("a", [observation(self.offline, end - 2, end - 1),
                                     observation(key("late"), end - 1, end)],
                               end - 2, end))["workers"][0]
        self.assertEqual((a["busyMs"], a["observedSeconds"]), (2, 0.002))
        self.assertEqual((a["overlaps"], a["idleGaps"]), ([], []))

    def test_all_triples_in_four_milliseconds_match_per_tick_counts(self):
        cases = [self.offline, key("late"), key("inner")]
        spans = list(combinations_with_replacement(range(5), 2))
        for triple in product(spans, repeat=3):
            records = [observation(case, left, right)
                       for case, (left, right) in zip(cases, triple)]
            a = self.review(worker("a", records, 0, 4))["workers"][0]
            counts = [sum(left <= tick < right for left, right in triple)
                      for tick in range(4)]
            self.assertEqual(a["busyMs"], 4 - counts.count(0), triple)
            self.assertEqual(a["idleMs"], counts.count(0), triple)
            self.assertEqual(a["overlapMs"], sum(n >= 2 for n in counts), triple)
            self.assertEqual(a["observedSeconds"], sum(counts) / 1000, triple)
            for name, wanted in (("idleGaps", [i for i, n in enumerate(counts) if n == 0]),
                                 ("overlaps", [i for i, n in enumerate(counts) if n >= 2])):
                ticks = [i for span in a[name] for i in range(span["startMs"], span["endMs"])]
                self.assertEqual(ticks, wanted, triple)

    def test_reassignment_invalidates_the_old_return_without_rebalancing(self):
        first, second = self.manifest["assignments"]
        second["cases"].append(first["cases"].pop())
        before = copy.deepcopy((self.report, self.manifest, self.estimates, self.b))
        with self.assertRaisesRegex(ValueError, "assignment"):
            self.review(self.b)
        self.assertEqual((self.report, self.manifest, self.estimates, self.b), before)
        a, b = self.review(worker("a", self.b["observations"]))["workers"]
        self.assertEqual(a["plannedSeconds"], 10.5)
        self.assertEqual(a["comparableEstimatedSeconds"], 2)
        self.assertEqual(b["plannedSeconds"], 0)

    def test_deterministic_across_permutations_and_no_mutation(self):
        source = (self.report, self.manifest, self.estimates, self.a, self.b)
        before = copy.deepcopy(source)
        expected = json.dumps(self.review(self.a, self.b), allow_nan=False)
        self.assertEqual(source, before)
        self.report["rows"].reverse()
        self.manifest["assignments"].reverse()
        self.manifest["assignments"][0]["cases"].reverse()
        self.estimates.reverse()
        self.a["observations"].reverse()
        self.assertEqual(json.dumps(self.review(self.b, self.a), allow_nan=False), expected)

    def test_rejects_wrong_or_duplicate_workers_cases_and_outcomes(self):
        for change in ({"candidateSha": "b" * 40}, {"runId": "other"}, {"workerId": "c"},
                       {"workerId": []}, {"outcome": "pass"}, {"observations": None}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.review({**self.b, **change})
        with self.assertRaises(ValueError):
            self.review(self.a, self.a)
        sample = self.b["observations"][0]
        for change in ({"row": "unknown"}, {"gate": "GB-T13.G2"}, {"environment": "offline"},
                       {"case": "unknown"}, {"case": []}, {"outcome": "pass"}, {"runId": "other"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                self.review(worker("b", [{**sample, **change}]))
        with self.assertRaises(ValueError):
            self.review(worker("a", [self.a["observations"][0], observation(key("late"), 9000, None)]))

    def test_clock_validation_includes_unfinished_cases(self):
        for start, end in ((-1, 1000), (4000, 3999), (999, None), (11001, None),
                           (2500, 11001), (None, 6000), (3000, True), (True, None),
                           (3000.5, 5000), (3000, float("nan")), (1000, 2**63)):
            with self.subTest(start=start, end=end), self.assertRaises(ValueError):
                self.review(worker("b", [observation(self.hosted, start, end)]))
        for start, end in ((-1, 1), (500, 0), (0, None), (False, 1), (0, 2**63), (0, 1.0)):
            with self.subTest(start=start, end=end), self.assertRaises(ValueError):
                self.review(worker("b", [], start, end))

    def test_rejects_duplicate_assignments_and_cases_outside_the_audit(self):
        for case in (self.hosted, self.offline, key("invented")):
            with self.subTest(case=case), self.assertRaises(ValueError):
                self.manifest["assignments"][0]["cases"] = [self.hosted, case]
                self.review()
        self.manifest["assignments"][0]["cases"] = []
        self.assertEqual(self.review()["unassigned"], [self.hosted])
        with self.assertRaises(ValueError):
            self.review(self.b)

    def test_estimates_must_cover_the_audit_once_and_be_finite(self):
        first, *rest = self.estimates
        for invalid in (True, -1, "2", float("inf"), float("nan"), 10**400):
            with self.subTest(value=invalid), self.assertRaises(ValueError):
                self.estimates = [{**first, "estimatedSeconds": invalid}, *rest]
                self.review(self.b)
        for bad in (rest, [first, first, *rest], [{**first, "row": "invented"}, *rest],
                    [{**first, "outcome": "fail"}, *rest]):
            with self.assertRaises(ValueError):
                self.estimates = bad
                self.review()

    def test_sum_of_finite_estimates_must_be_representable(self):
        for case in self.estimates:
            case["estimatedSeconds"] = 1e308
        with self.assertRaises(ValueError):
            self.review(self.a)

    def test_unfinished_only_has_no_comparison_or_invented_end(self):
        a, b = self.review(worker("b", [observation(self.hosted, 11000, None)]))["workers"]
        self.assertEqual(a["status"], "missing")
        self.assertEqual(b["status"], "partial")
        self.assertIsNone(b["comparableEstimatedSeconds"])
        self.assertIsNone(b["observedSeconds"])
        self.assertIsNone(b["deltaSeconds"])
        self.assertEqual(b["busyMs"], 0)
        self.assertEqual(b["unfinished"], [observation(self.hosted, 11000, None)])
        self.assertEqual(b["missingTiming"], [])

    def test_limits_on_return_and_case_counts(self):
        with self.assertRaises(ValueError):
            self.review(*([self.a] * (shards.MAX_WORKERS + 1)))
        with self.assertRaises(ValueError):
            self.review(worker("b", self.b["observations"] * (shards.MAX_CASES + 1)))

    def test_audited_matrix_and_generated_manifest_keep_unassigned_cases_separate(self):
        report = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        estimates = [{"row": row["id"], "environment": row["environment"], "gate": gate,
                      "case": case, "estimatedSeconds": 1}
                     for row in report["rows"] for gate in row["gates"]
                     for case in row["casesByGate"][gate]]
        plan = build_manifest(report, RUN["candidateSha"], RUN["runId"],
                              [{"workerId": "a", "environments": ["offline"]}], estimates)
        assigned = plan["manifest"]["assignments"][0]["cases"]
        self.assertTrue(assigned)
        self.assertTrue(plan["unassignable"])
        result = review_case_durations(report, plan["manifest"], estimates, [
            worker("a", [observation(assigned[0], 1000, 1500)])])
        self.assertEqual(result["unassigned"], plan["unassignable"])
        a, = result["workers"]
        self.assertEqual(a["missingTiming"], assigned[1:])
        self.assertEqual(a["plannedSeconds"], len(assigned))
        self.assertEqual(a["observedSeconds"], 0.5)


if __name__ == "__main__":
    unittest.main()
