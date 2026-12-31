"""Paired synthetic latency accounting for T12 verification."""

import unittest

from scripts.verification.t12_paired_latencies import analyze_paired_latencies


COHORT = {
    "cohort_id": "cohort-a",
    "time_origin": "qualified-origin-a",
    "expected": [
        {"board_id": "board-a", "operation_id": "op-1", "trial": "trial-1"},
        {"board_id": "board-a", "operation_id": "op-2", "trial": "trial-1"},
        {"board_id": "board-b", "operation_id": "op-1", "trial": "trial-1"},
        {"board_id": "board-c", "operation_id": "op-4", "trial": "trial-1"},
    ],
}
QUALIFICATION = {
    "cohort_id": "cohort-a",
    "time_origin": "qualified-origin-a",
    "status": "qualified",
}


def sample(board_id, operation_id, trial, latency_ms, time_origin="qualified-origin-a"):
    return {
        "board_id": board_id,
        "operation_id": operation_id,
        "trial": trial,
        "latency_ms": latency_ms,
        "time_origin": time_origin,
    }


class PairedLatencyTests(unittest.TestCase):
    def analyze(self, sender=(), peer=(), cohort=COHORT, qualification=QUALIFICATION):
        return analyze_paired_latencies(cohort, sender, peer, qualification)

    def test_full_expected_population_has_all_four_presence_classes(self):
        result = self.analyze(
            [sample("board-a", "op-1", "trial-1", 20),
             sample("board-a", "op-2", "trial-1", 30)],
            [sample("board-a", "op-1", "trial-1", 25),
             sample("board-b", "op-1", "trial-1", 40)],
        )
        self.assertEqual(result["population"], {
            "expected": 4, "both": 1, "sender_only": 1, "peer_only": 1, "neither": 1,
        })
        self.assertEqual(result["samples"][0]["difference_ms"], 5)

    def test_colliding_operation_ids_are_scoped_by_board(self):
        result = self.analyze(
            [sample("board-a", "op-1", "trial-1", 20),
             sample("board-b", "op-1", "trial-1", 50)],
            [sample("board-a", "op-1", "trial-1", 25),
             sample("board-b", "op-1", "trial-1", 45)],
        )
        self.assertEqual(result["population"]["both"], 2)
        self.assertEqual([row["difference_ms"] for row in result["samples"]], [5, -5])

    def test_peer_first_observation_is_retained_as_negative_signed_difference(self):
        result = self.analyze(
            [sample("board-a", "op-1", "trial-1", 31)],
            [sample("board-a", "op-1", "trial-1", 17)],
        )
        self.assertEqual(result["distribution_ms"]["count"], 1)
        self.assertEqual(result["distribution_ms"]["min"], -14)
        self.assertEqual(result["distribution_ms"]["max"], -14)

    def test_pairings_not_marginal_percentiles_determine_difference_distribution(self):
        expected = {"cohort_id": "pairing", "time_origin": "origin", "expected": [
            {"board_id": "b", "operation_id": f"op-{i}", "trial": "t"} for i in range(4)
        ]}
        qualification = {"cohort_id": "pairing", "time_origin": "origin", "status": "qualified"}
        sender = [sample("b", f"op-{i}", "t", value, "origin")
                  for i, value in enumerate((1, 2, 3, 4))]
        peer_same = [sample("b", f"op-{i}", "t", value, "origin")
                     for i, value in enumerate((1, 2, 3, 4))]
        peer_reversed = [sample("b", f"op-{i}", "t", value, "origin")
                         for i, value in enumerate((4, 3, 2, 1))]
        same = self.analyze(sender, peer_same, expected, qualification)
        reversed_pairing = self.analyze(sender, peer_reversed, expected, qualification)
        self.assertEqual(sorted(row["latency_ms"] for row in sender),
                         sorted(row["latency_ms"] for row in peer_reversed))
        self.assertEqual(same["distribution_ms"]["p50"], 0)
        self.assertEqual(reversed_pairing["distribution_ms"]["p50"], -1)
        self.assertEqual(reversed_pairing["distribution_ms"]["min"], -3)
        self.assertEqual(reversed_pairing["distribution_ms"]["max"], 3)
        self.assertNotEqual(same["samples"], reversed_pairing["samples"])

    def test_arrival_order_does_not_change_join_or_output(self):
        sender = [sample("board-a", "op-1", "trial-1", 20),
                  sample("board-a", "op-2", "trial-1", 30)]
        peer = [sample("board-a", "op-2", "trial-1", 42),
                sample("board-a", "op-1", "trial-1", 21)]
        self.assertEqual(self.analyze(sender, peer), self.analyze(sender[::-1], peer[::-1]))

    def test_duplicate_keys_are_rejected_independently_per_input(self):
        row = sample("board-a", "op-1", "trial-1", 10)
        with self.assertRaisesRegex(ValueError, "duplicate sender key"):
            self.analyze([row, dict(row)], [])
        with self.assertRaisesRegex(ValueError, "duplicate peer key"):
            self.analyze([], [row, dict(row)])

    def test_duplicate_expected_keys_and_unexpected_observations_are_rejected(self):
        duplicate = {**COHORT, "expected": [COHORT["expected"][0], dict(COHORT["expected"][0])]}
        with self.assertRaisesRegex(ValueError, "duplicate expected key"):
            self.analyze(cohort=duplicate)
        with self.assertRaisesRegex(ValueError, "outside expected cohort"):
            self.analyze([sample("foreign", "op-1", "trial-1", 1)], [])

    def test_incompatible_time_origins_and_unqualified_cohort_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "time origin"):
            self.analyze([sample("board-a", "op-1", "trial-1", 1, "other-origin")], [])
        with self.assertRaisesRegex(ValueError, "qualification"):
            self.analyze(qualification={**QUALIFICATION, "status": "unresolved"})
        with self.assertRaisesRegex(ValueError, "qualification"):
            self.analyze(qualification={**QUALIFICATION, "cohort_id": "other-cohort"})

    def test_invalid_latency_and_key_values_are_rejected(self):
        for invalid in (-1, True, float("inf"), float("nan"), "2"):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "latency"):
                self.analyze([sample("board-a", "op-1", "trial-1", invalid)], [])
        row = sample("board-a", "op-1", "trial-1", 1)
        row["trial"] = " "
        with self.assertRaisesRegex(ValueError, "trial"):
            self.analyze([row], [])

    def test_distribution_uses_paired_signed_differences_only(self):
        result = self.analyze(
            [sample("board-a", "op-1", "trial-1", 10),
             sample("board-a", "op-2", "trial-1", 100)],
            [sample("board-a", "op-1", "trial-1", 20),
             sample("board-b", "op-1", "trial-1", 300)],
        )
        self.assertEqual(result["distribution_ms"], {
            "count": 1, "min": 10, "p50": 10, "p95": 10, "p99": 10, "max": 10,
        })


if __name__ == "__main__":
    unittest.main()
