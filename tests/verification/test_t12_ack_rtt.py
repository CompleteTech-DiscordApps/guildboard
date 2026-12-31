"""Focused synthetic coverage tests for T12 commit-ACK RTT eligibility."""

import unittest

from scripts.verification.t12_ack_rtt import evaluate_trial


PAIR = {"pair_id": "pair-a", "client_region": "region-x", "server_region": "region-x",
        "independently_declared": True}
STEADY = {"start_ns": 100, "end_ns": 200}


def command(command_id, submitted_ns, outcome="acknowledged", completed_ns=None):
    return {"command_id": command_id, "submitted_ns": submitted_ns, "outcome": outcome,
            "completed_ns": completed_ns}


def observation(observation_id, start_ns, end_ns, rtt_min_ms, rtt_max_ms=None,
                uncertainty_ns=0, pair_id="pair-a"):
    return {"observation_id": observation_id, "pair_id": pair_id, "start_ns": start_ns,
            "end_ns": end_ns, "rtt_min_ms": rtt_min_ms,
            "rtt_max_ms": rtt_min_ms if rtt_max_ms is None else rtt_max_ms,
            "clock_uncertainty_ns": uncertainty_ns}


class AckRttEligibilityTests(unittest.TestCase):
    def evaluate(self, commands, observations, pair=PAIR, steady=STEADY):
        return evaluate_trial(pair, steady, commands, observations)

    def test_inclusive_100ms_boundary_qualifies(self):
        result = self.evaluate([command("c1", 120)], [observation("n1", 100, 150, 100)])
        self.assertEqual(result["coverage"]["qualifying"], 1)
        self.assertEqual(result["commands"][0]["classification"], "qualifying")

    def test_adjacent_closed_windows_at_shared_boundary_are_consistent(self):
        result = self.evaluate(
            [command("c1", 150)],
            [observation("n1", 100, 150, 90), observation("n2", 150, 200, 90)],
        )
        self.assertEqual(result["coverage"]["qualifying"], 1)

    def test_inconsistent_overlapping_observations_are_unresolved(self):
        result = self.evaluate(
            [command("c1", 150)],
            [observation("n1", 100, 180, 80), observation("n2", 140, 190, 110)],
        )
        self.assertEqual(result["coverage"]["unresolved"], 1)
        self.assertEqual(result["commands"][0]["reason"],
                         "inconsistent_overlapping_observations")

    def test_region_mismatch_is_out_of_profile(self):
        pair = {**PAIR, "server_region": "region-y"}
        result = self.evaluate([command("c1", 120)], [observation("n1", 100, 150, 2)], pair)
        self.assertEqual(result["coverage"]["out_of_profile"], 1)
        self.assertEqual(result["commands"][0]["reason"], "region_mismatch")

    def test_clock_uncertainty_touching_boundary_is_unresolved(self):
        result = self.evaluate(
            [command("c1", 150)],
            [observation("n1", 100, 149, 50, uncertainty_ns=1)],
        )
        self.assertEqual(result["coverage"]["unresolved"], 1)
        self.assertEqual(result["commands"][0]["reason"], "clock_uncertainty_at_boundary")

    def test_timeout_after_steady_state_stays_in_offered_population(self):
        result = self.evaluate(
            [command("ack", 120, "acknowledged", 130),
             command("late-timeout", 200, "timeout", 250),
             command("after", 201, "lost", 260)],
            [observation("n1", 100, 200, 40)],
        )
        self.assertEqual(result["offered_population"], 2)
        self.assertEqual(result["outcomes"]["timeout"], 1)
        self.assertEqual(result["outcomes"]["lost"], 0)
        self.assertEqual(result["commands"][1]["completed_ns"], 250)
        self.assertFalse(result["timing_adjustment_applied"])
        self.assertFalse(result["percentiles_computed"])

    def test_missing_network_evidence_never_becomes_fast_sample(self):
        result = self.evaluate([command("c1", 120)], [])
        self.assertEqual(result["coverage"]["unresolved"], 1)
        self.assertEqual(result["commands"][0]["reason"], "no_network_observation")

    def test_rtt_interval_straddling_threshold_is_unresolved(self):
        result = self.evaluate([command("c1", 120)], [observation("n1", 100, 150, 99, 101)])
        self.assertEqual(result["commands"][0]["reason"], "rtt_bound_crosses_limit")

    def test_definitely_slow_rtt_is_out_of_profile(self):
        result = self.evaluate([command("c1", 120)], [observation("n1", 100, 150, 101, 105)])
        self.assertEqual(result["coverage"]["out_of_profile"], 1)

    def test_wrong_pair_observation_does_not_cover_command(self):
        result = self.evaluate([command("c1", 120)],
                               [observation("n1", 100, 150, 1, pair_id="other")])
        self.assertEqual(result["coverage"]["unresolved"], 1)

    def test_rejects_non_independent_pair_and_duplicate_ids(self):
        with self.assertRaisesRegex(ValueError, "independently declared"):
            self.evaluate([], [], {**PAIR, "independently_declared": False})
        with self.assertRaisesRegex(ValueError, "duplicate command_id"):
            self.evaluate([command("same", 120), command("same", 130)], [])

    def test_rejects_invalid_intervals_and_outcomes(self):
        with self.assertRaisesRegex(ValueError, "steady_window"):
            self.evaluate([], [], steady={"start_ns": 2, "end_ns": 1})
        with self.assertRaisesRegex(ValueError, "outcome"):
            self.evaluate([command("c1", 120, "unknown")], [])


if __name__ == "__main__":
    unittest.main()
