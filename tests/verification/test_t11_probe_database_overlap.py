"""Offline synthetic checks for T11 milestone and database health overlap."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.verification.t11_database_health import MAX_INTERVAL_MS, MAX_READINGS
from scripts.verification.t11_probe_steps import MAX_ATTEMPTS, MINUTE_MS, evaluate_t11_probe_steps_v1
from scripts.verification.t11_probe_database_overlap import (
    MAX_MINUTES,
    MAX_TOTAL_ATTEMPTS,
    evaluate_t11_probe_database_overlap_v1 as evaluate,
)


STAGES = ("https", "wss", "open", "write", "read")
STATES = ("healthy", "unhealthy", "unobserved")


def reading(at, value, restart=False):
    return {"at_ms": at, "value": value, "restart": restart}


def attempt(identity, *times, failed=None, minute=0):
    steps = {
        name: {"at": at, "outcome": "failed" if name == failed else "success"}
        for name, at in zip(STAGES, times) if at is not None
    }
    return {"id": identity, "minute": minute, "steps": steps}


def scheduled(minute, *attempts, maintenance=False):
    return {"minute": minute, "attempts": attempts, "maintenance": maintenance}


def compare(minutes, readings=(), *, start=0, end=60, freshness=60, aligned=True):
    return evaluate(start, end, readings, freshness, minutes, clock_aligned=aligned)


class ProbeDatabaseOverlapTests(unittest.TestCase):
    def test_transition_and_retry_preserve_the_minute_verdict(self):
        failed = attempt("private-first", 9, 10, 11, failed="wss")
        retry = attempt("private-retry", 20, 20, 21, 25, 29)
        row = scheduled(0, failed, retry, maintenance=True)
        readings = [reading(20, 1), reading(10, 0), reading(0, 1)]
        before = deepcopy((row, readings))
        result = compare([row], readings)
        self.assertEqual(before, (row, readings))
        self.assertNotIn("private", repr(result))
        self.assertEqual(result["scope"], "synthetic")
        minute, = result["minutes"]
        source = evaluate_t11_probe_steps_v1(0, row["attempts"], maintenance=True)
        for key in ("minute", "maintenance", "status", "first_issue"):
            self.assertEqual(minute[key], source[key])
        self.assertEqual(minute["status"], "success")
        self.assertEqual(minute["attempts"], (
            {"status": "failed", "first_issue": "wss", "matched_steps": 2},
            {"status": "success", "first_issue": None, "matched_steps": 5},
        ))
        counts = result["by_stage"]
        self.assertEqual(counts["https"]["healthy"]["success"], 2)
        self.assertEqual(counts["wss"]["unhealthy"], {"success": 0, "failed": 1})
        for stage in STAGES[1:]:
            self.assertEqual(counts[stage]["healthy"], {"success": 1, "failed": 0})
        for stage in STAGES[2:]:
            self.assertEqual(result["excluded"][stage]["skipped"], 1)
        self.assertEqual(result["attempts_without_match"], 0)

    def test_carry_in_expires_at_the_exact_millisecond(self):
        row = scheduled(0, attempt("a", 9, 10, failed="wss"))
        result = compare([row], [reading(3, 0)], start=8, freshness=7)
        self.assertEqual(result["by_stage"]["https"]["unhealthy"]["success"], 1)
        self.assertEqual(result["by_stage"]["wss"]["unobserved"]["failed"], 1)
        self.assertEqual(result["by_stage"]["wss"]["unhealthy"]["failed"], 0)

    def test_restart_gap_and_conflicting_values_last_until_recovery(self):
        row = scheduled(0, attempt("a", 4, 5, 9, 10, 11, failed="read"))
        for gap in ([reading(5, None, True)], [reading(5, 1), reading(5, 0)]):
            with self.subTest(gap=gap):
                readings = [reading(0, 0), *gap, reading(10, 1, True)]
                result = compare([row], readings)
                self.assertEqual(result, compare([row], tuple(reversed(readings))))
                counts = result["by_stage"]
                self.assertEqual(counts["https"]["unhealthy"]["success"], 1)
                self.assertEqual(counts["wss"]["unobserved"]["success"], 1)
                self.assertEqual(counts["open"]["unobserved"]["success"], 1)
                self.assertEqual(counts["write"]["healthy"]["success"], 1)
                self.assertEqual(counts["read"]["healthy"]["failed"], 1)

    def test_clip_milestones_but_keep_attempts_and_maintenance_failure(self):
        row = scheduled(0, attempt("before", 3), attempt("cross", 4, 5, 9, 10, failed="write"),
                        attempt("at-end", 10, failed="https"), maintenance=True)
        result = compare([row], [reading(0, 0)], start=5, end=10)
        minute, = result["minutes"]
        self.assertTrue(minute["maintenance"])
        self.assertEqual(minute["status"], "failed")
        self.assertEqual([a["matched_steps"] for a in minute["attempts"]], [0, 2, 0])
        self.assertEqual(result["attempts_without_match"], 2)
        self.assertEqual(result["excluded"]["https"]["outside_window"], 3)
        self.assertEqual(result["excluded"]["write"]["outside_window"], 1)
        self.assertEqual(result["by_stage"]["wss"]["unhealthy"]["success"], 1)
        self.assertEqual(result["by_stage"]["open"]["unhealthy"]["success"], 1)
        self.assertEqual(sum(c["failed"] for stage in result["by_stage"].values()
                             for c in stage.values()), 0)

    def test_missing_health_is_distinct_from_missing_probe_evidence(self):
        minutes = [
            scheduled(0, attempt("repeat", 0, failed="https"), attempt("none")),
            scheduled(MINUTE_MS, attempt("repeat", MINUTE_MS, minute=MINUTE_MS)),
            scheduled(2 * MINUTE_MS, maintenance=True),
        ]
        result = compare(minutes, end=3 * MINUTE_MS)
        self.assertEqual(result["by_stage"]["https"]["unobserved"], {"success": 1, "failed": 1})
        self.assertEqual(result["excluded"]["https"]["missing"], 1)
        self.assertEqual(result["attempts_without_match"], 1)
        self.assertEqual([m["status"] for m in result["minutes"]], ["failed", "incomplete", "incomplete"])
        self.assertEqual(result["minutes"][-1], {
            "minute": 2 * MINUTE_MS, "maintenance": True, "status": "incomplete",
            "first_issue": "https", "attempts": (),
        })

    def test_reversal_missing_skipped_and_wrong_minute_never_create_timed_failures(self):
        row = scheduled(0, attempt("reverse", 5, 4, failed="wss"),
                        attempt("back", 5, 4), attempt("hole", 5, None, 7, failed="open"),
                        attempt("wrong", MINUTE_MS, minute=MINUTE_MS, failed="https"))
        result = compare([row], [reading(0, 0)], end=2 * MINUTE_MS, freshness=2 * MINUTE_MS)
        self.assertEqual(result["minutes"][0]["status"], "failed")
        self.assertEqual(result["attempts_without_match"], 1)
        self.assertEqual(result["by_stage"]["https"]["unhealthy"]["success"], 3)
        self.assertEqual(result["excluded"]["wss"]["reversed"], 2)
        self.assertEqual(result["excluded"]["wss"]["missing"], 1)
        for stage in STAGES:
            excluded = result["excluded"][stage]
            self.assertEqual(excluded["mismatched"], 1)
            self.assertEqual(excluded["skipped"], 3 if stage in STAGES[2:] else 0)
            buckets = result["by_stage"][stage].values()
            self.assertEqual(sum(c["failed"] for c in buckets), 0)
            self.assertEqual(sum(sum(c.values()) for c in buckets) + sum(excluded.values()), 4)

    def test_only_confirmed_clock_alignment_permits_a_join(self):
        row = scheduled(0, attempt("a", 1, 1, failed="wss"))
        for aligned in (False, None):
            with self.subTest(aligned=aligned):
                result = compare([row], [reading(1, 0)], aligned=aligned)
                self.assertEqual(result["attempts_without_match"], 1)
                self.assertEqual(result["minutes"][0]["status"], "failed")
                for stage in ("https", "wss"):
                    self.assertEqual(result["excluded"][stage]["unaligned"], 1)
                    self.assertFalse(any(sum(c.values()) for c in result["by_stage"][stage].values()))
        result = compare([row], [reading(1, 0)])
        self.assertEqual(result["by_stage"]["wss"]["unhealthy"]["failed"], 1)

    def test_all_stage_and_state_counts_against_a_small_clock(self):
        # Hand-expand the timeline to check each possible failure position
        # and the successful prefix of every attempt, including simultaneous steps.
        readings = [reading(1, 1), reading(3, 0), reading(7, 1), reading(8, None, True)]
        states = ("unobserved", "healthy", "healthy", "unhealthy", "unhealthy",
                  "unhealthy", "unobserved", "healthy", "unobserved")
        attempts = []
        for at in range(len(states)):
            for failed in (*STAGES, None):
                attempts.append(attempt(str(len(attempts)), *([at] * 5), failed=failed))
        row = {"minute": 0, "attempts": attempts}
        result = compare([row], readings, end=len(states), freshness=3)
        self.assertFalse(result["minutes"][0]["maintenance"])
        for i, name in enumerate(STAGES):
            for state in STATES:
                self.assertEqual(result["by_stage"][name][state], {
                    "success": states.count(state) * (5 - i), "failed": states.count(state),
                })
            self.assertEqual(result["excluded"][name]["skipped"], len(states) * i)

    def test_empty_report_has_only_fixed_buckets(self):
        empty = compare([])
        self.assertEqual(empty["minutes"], ())
        self.assertEqual(empty["attempts_without_match"], 0)
        self.assertEqual(empty["by_stage"], {
            name: {state: {"success": 0, "failed": 0} for state in STATES} for name in STAGES
        })
        self.assertEqual(empty["excluded"], {
            name: dict.fromkeys(("missing", "skipped", "mismatched", "reversed",
                                "outside_window", "unaligned"), 0) for name in STAGES
        })

    def test_bad_inputs_are_rejected_without_echo_or_mutation(self):
        good = scheduled(0, attempt("private", 1))
        for invalid in (
            [good, good], [scheduled(True)], [scheduled(2)], [dict(good, maintenance=1)],
            [dict(good, label="private")], [{}], None, iter(()),
            [scheduled(0, attempt("private"), attempt("private"))],
            [scheduled(0, attempt("private", True))], [scheduled(0, attempt("private", MINUTE_MS))],
            [scheduled(0, dict(attempt("private"), extra="private"))],
            [scheduled(0, attempt("private", 1, MINUTE_MS, failed="https"))],
            [scheduled(0, attempt("private", 1, minute=MINUTE_MS))],
        ):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError) as error:
                    compare(invalid)
                self.assertNotIn("private", str(error.exception))
        self.assertEqual(good, scheduled(0, attempt("private", 1)))
        with self.assertRaises(ValueError):
            compare([good], aligned=1)
        for invalid in ([reading(60, 0)], [reading(1, True)], [dict(reading(2, 0), label="private")]):
            with self.assertRaises(ValueError) as error:
                compare([], invalid)
            self.assertNotIn("private", str(error.exception))

    def test_nested_records_are_bounded_and_stable_across_validation_and_join(self):
        class ChangingStep(dict):
            def __getitem__(self, key):
                raise AssertionError("a dynamic record must be rejected before reading")

        row = attempt("private", 1)
        row["steps"]["https"] = ChangingStep(row["steps"]["https"])
        with self.assertRaises(ValueError):
            compare([scheduled(0, row)])
        oversized = (2**53 // MINUTE_MS + 1) * MINUTE_MS
        with self.assertRaises(ValueError):
            compare([scheduled(0, attempt("private", oversized, minute=oversized))])
        with self.assertRaises(ValueError):
            compare([], start=2**53 - 1, end=2**53)

    def test_reject_oversized_inputs(self):
        with self.assertRaises(ValueError):
            compare([], end=MAX_INTERVAL_MS + 1)
        with self.assertRaises(ValueError):
            compare([], [reading(0, 1)] * (MAX_READINGS + 1))
        with self.assertRaises(ValueError):
            compare([scheduled(i * MINUTE_MS) for i in range(MAX_MINUTES + 1)])
        attempts = [attempt(str(i)) for i in range(MAX_ATTEMPTS)]
        self.assertEqual(compare([scheduled(0, *attempts)])["attempts_without_match"], MAX_ATTEMPTS)
        with self.assertRaises(ValueError):
            compare([scheduled(0, *attempts, attempt("extra"))])
        with self.assertRaises(ValueError):
            compare([scheduled(i * MINUTE_MS, *attempts)
                     for i in range(MAX_TOTAL_ATTEMPTS // MAX_ATTEMPTS + 1)])


if __name__ == "__main__":
    unittest.main()
