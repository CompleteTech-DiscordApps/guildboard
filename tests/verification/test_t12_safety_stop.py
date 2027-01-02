"""Offline rehearsal coverage for the six GB-T12.S1 safety stops."""

import socket
import subprocess
import unittest
from unittest.mock import patch

from scripts.verification.t12_safety_stop import TrialInputs, assess


def observation(**changes):
    value = {
        "memory_percent": 20,
        "free_disk_percent": 20,
        "unauthorized_effect": False,
        "acknowledged_mutation_missing": False,
        "shared_workload_interference": False,
        "destructive_authority_present": True,
        "lag_recovered": False,
    }
    value.update(changes)
    return value


def inputs(*, lag=0, threshold=1, budget=False):
    return TrialInputs(
        sustained_lag_seconds=lag,
        lag_stop_seconds=threshold,
        host_safety_budget_exceeded=budget,
    )


class SafetyStopTests(unittest.TestCase):
    def test_earliest_observation_halts_with_all_simultaneous_reasons(self):
        later = observation(unauthorized_effect=True)
        result = assess(
            [
                observation(
                    unauthorized_effect=True,
                    memory_percent=9.9,
                    free_disk_percent=14.9,
                    acknowledged_mutation_missing=True,
                    shared_workload_interference=True,
                    destructive_authority_present=False,
                ),
                later,
            ],
            inputs(lag=1.1, budget=True),
        )
        self.assertEqual(result.status, "halted")
        self.assertEqual(
            set(result.reasons),
            {
                "unauthorized_effect",
                "available_memory_below_cutoff",
                "free_disk_below_cutoff",
                "acknowledged_mutation_missing",
                "shared_workload_interference",
                "destructive_authority_missing",
                "sustained_generator_lag",
                "host_safety_budget_exceeded",
            },
        )
        self.assertEqual(result.observation_index, 0)
        self.assertEqual(result.consumed_observations, 1)
        self.assertFalse(result.workload_started)

    def test_unauthorized_effect_is_a_terminal_stop(self):
        result = assess([observation(unauthorized_effect=True)], inputs())
        self.assertEqual(result.status, "halted")
        self.assertEqual(result.reasons, ("unauthorized_effect",))

    def test_memory_and_disk_cutoffs_halt_only_below_threshold(self):
        exact = assess([observation(memory_percent=10, free_disk_percent=15)], inputs())
        self.assertEqual(exact.status, "clear")
        self.assertEqual(exact.reasons, ())
        for field, value, reason in (
            ("memory_percent", 9.999, "available_memory_below_cutoff"),
            ("free_disk_percent", 14.999, "free_disk_below_cutoff"),
        ):
            with self.subTest(field=field):
                result = assess([observation(**{field: value})], inputs())
                self.assertEqual(result.status, "halted")
                self.assertEqual(result.reasons, (reason,))

    def test_recovered_lag_does_not_trigger_stop_even_when_trial_duration_exceeds_limit(self):
        result = assess([observation(lag_recovered=True)], inputs(lag=1.1, threshold=1))
        self.assertEqual(result.status, "clear")
        self.assertEqual(result.reasons, ())

    def test_unrecovered_lag_requires_explicit_duration_and_threshold(self):
        with self.assertRaises(TypeError):
            assess([observation()], TrialInputs())
        result = assess([observation()], inputs(lag=1.001, threshold=1))
        self.assertEqual(result.status, "halted")
        self.assertEqual(result.reasons, ("sustained_generator_lag",))
        exact = assess([observation()], inputs(lag=1, threshold=1))
        self.assertEqual(exact.status, "clear")

    def test_missing_safety_evidence_blocks_assessment(self):
        sample = observation()
        del sample["destructive_authority_present"]
        result = assess([sample], inputs())
        self.assertEqual(result.status, "blocked")
        self.assertIn("unknown_safety_evidence", result.reasons)
        self.assertFalse(result.workload_started)

    def test_empty_observation_stream_and_invalid_trial_block(self):
        self.assertEqual(assess([], inputs()).status, "blocked")
        self.assertEqual(assess([observation()], None).status, "blocked")

    def test_interference_and_missing_destructive_authority_are_stops(self):
        cases = (
            (observation(shared_workload_interference=True), "shared_workload_interference"),
            (observation(destructive_authority_present=False), "destructive_authority_missing"),
        )
        for sample, reason in cases:
            with self.subTest(reason=reason):
                result = assess([sample], inputs())
                self.assertEqual(result.status, "halted")
                self.assertEqual(result.reasons, (reason,))

    def test_acknowledged_mutation_loss_stops(self):
        result = assess([observation(acknowledged_mutation_missing=True)], inputs())
        self.assertEqual(result.status, "halted")
        self.assertEqual(result.reasons, ("acknowledged_mutation_missing",))

    def test_iterator_is_not_consumed_after_terminal_observation(self):
        yielded = []

        def observations():
            for index, sample in enumerate(
                (observation(unauthorized_effect=True), observation())
            ):
                yielded.append(index)
                yield sample

        result = assess(observations(), inputs())
        self.assertEqual(result.status, "halted")
        self.assertEqual(yielded, [0])
        self.assertEqual(result.consumed_observations, 1)

    def test_no_workload_is_started_and_input_records_remain_unchanged(self):
        sample = observation(unauthorized_effect=True)
        before = sample.copy()
        with (
            patch.object(subprocess, "Popen", side_effect=AssertionError("process started")) as spawn,
            patch.object(socket, "socket", side_effect=AssertionError("socket opened")) as open_socket,
        ):
            result = assess([sample], inputs())
        spawn.assert_not_called()
        open_socket.assert_not_called()
        self.assertFalse(result.workload_started)
        self.assertEqual(sample, before)

    def test_diagnostics_do_not_include_raw_fixture_values(self):
        marker = "synthetic-private-fixture-marker"
        sample = observation(
            fixture_note=marker,
            memory_percent=9,
        )
        result = assess([sample], inputs())
        rendered = repr(result)
        self.assertNotIn(marker, rendered)
        self.assertIn("available_memory_below_cutoff", rendered)


if __name__ == "__main__":
    unittest.main()
