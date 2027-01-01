"""Focused tests for deterministic assignment of audited T12 case keys."""

import copy
import unittest

from scripts.verification import t12_case_shards as merger
from scripts.verification import t12_shard_assignment as assignment


class CaseShardAssignmentTest(unittest.TestCase):
    @staticmethod
    def report():
        return {"rows": [
            {"id": "row-a", "environment": "offline", "gates": ["GB-T13.G1"],
             "casesByGate": {"GB-T13.G1": ["shared", "short", "long"]}},
            {"id": "row-b", "environment": "hosted", "gates": ["GB-T13.G1"],
             "casesByGate": {"GB-T13.G1": ["shared"]}},
        ]}

    @staticmethod
    def key(row, environment, case):
        return {"row": row, "environment": environment,
                "gate": "GB-T13.G1", "case": case}

    @classmethod
    def durations(cls):
        return [
            {**cls.key("row-a", "offline", "shared"), "estimatedSeconds": 4},
            {**cls.key("row-a", "offline", "short"), "estimatedSeconds": 1},
            {**cls.key("row-a", "offline", "long"), "estimatedSeconds": 8},
            {**cls.key("row-b", "hosted", "shared"), "estimatedSeconds": 4},
        ]

    @staticmethod
    def workers():
        return [
            {"workerId": "worker-b", "environments": ["offline", "hosted"]},
            {"workerId": "worker-a", "environments": ["offline"]},
        ]

    def test_same_case_label_in_distinct_environments_keeps_distinct_keys(self):
        result = assignment.build_manifest(
            self.report(), "candidate", "run", self.workers(), self.durations())
        all_keys = [case for shard in result["manifest"]["assignments"] for case in shard["cases"]]
        self.assertEqual(sum(case["case"] == "shared" for case in all_keys), 2)
        self.assertEqual({case["environment"] for case in all_keys if case["case"] == "shared"},
                         {"offline", "hosted"})
        self.assertTrue(result["ready"])
        self.assertEqual(result["unassignable"], [])

    def test_duration_balancing_ties_and_input_permutations_are_deterministic(self):
        expected = assignment.build_manifest(
            self.report(), "candidate", "run", self.workers(), self.durations())
        shuffled = assignment.build_manifest(
            self.report(), "candidate", "run", list(reversed(self.workers())),
            list(reversed(self.durations())))
        self.assertEqual(shuffled, expected)
        owners = {case["case"]: shard["workerId"]
                  for shard in expected["manifest"]["assignments"]
                  for case in shard["cases"] if case["environment"] == "offline"}
        self.assertEqual(owners["long"], "worker-a")
        self.assertEqual(owners["shared"], "worker-b")

    def test_capability_shortage_is_explicit_and_manifest_is_not_ready(self):
        result = assignment.build_manifest(
            self.report(), "candidate", "run",
            [{"workerId": "offline", "environments": ["offline"]}], self.durations())
        self.assertFalse(result["ready"])
        self.assertEqual(result["unassignable"], [self.key("row-b", "hosted", "shared")])

    def test_complete_generated_manifest_merges_with_synthetic_observations(self):
        result = assignment.build_manifest(
            self.report(), "candidate", "run", self.workers(), self.durations())
        self.assertTrue(result["ready"])
        outputs = []
        for shard in result["manifest"]["assignments"]:
            outputs.append({
                "workerId": shard["workerId"], "candidateSha": "candidate", "runId": "run",
                "observations": [{**case, "outcome": "pass"} for case in shard["cases"]],
            })
        merged = merger.merge_case_shards(self.report(), result["manifest"], outputs)
        self.assertEqual(merged["unassigned"], [])
        self.assertEqual(len(merged["accounting"]["fullyObserved"]), 4)
        self.assertEqual(merged["accounting"]["pending"], [])

    def test_worker_bounds_and_invalid_records_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "oversized workers"):
            assignment.build_manifest(self.report(), "c", "r",
                                      self.workers() * (merger.MAX_WORKERS // 2 + 1),
                                      self.durations())
        bad = copy.deepcopy(self.durations())
        bad[0]["estimatedSeconds"] = float("nan")
        with self.assertRaisesRegex(ValueError, "invalid estimated duration"):
            assignment.build_manifest(self.report(), "c", "r", self.workers(), bad)
        bad = copy.deepcopy(self.durations())
        bad[0]["row"] = "payload-with-no-exposure"
        with self.assertRaisesRegex(ValueError, "not in audited matrix"):
            assignment.build_manifest(self.report(), "c", "r", self.workers(), bad)
        bad_worker = [{"workerId": "worker-a", "environments": ["offline", "offline"]}]
        with self.assertRaisesRegex(ValueError, "duplicate worker environment"):
            assignment.build_manifest(self.report(), "c", "r", bad_worker, self.durations())

    def test_missing_duration_and_duplicate_duration_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "do not cover"):
            assignment.build_manifest(self.report(), "c", "r", self.workers(), self.durations()[:-1])
        durations = self.durations()
        durations.append(copy.deepcopy(durations[0]))
        with self.assertRaisesRegex(ValueError, "duplicate estimated duration"):
            assignment.build_manifest(self.report(), "c", "r", self.workers(), durations)


if __name__ == "__main__":
    unittest.main()
