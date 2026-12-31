"""Offline checks for the T11 database health and command duration join."""

from copy import deepcopy
from itertools import product
from math import ceil
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.verification.t11_database_health import MAX_INTERVAL_MS, evaluate_t11_database_health_v1
from scripts.verification.t11_database_latency_cohorts import (
    MAX_OPERATIONS,
    MAX_SPANS,
    evaluate_t11_database_latency_cohorts_v1 as evaluate,
)


def reading(at, value, restart=False):
    return {"at_ms": at, "value": value, "restart": restart}


def timeline(*readings, start=0, end=30, freshness=30):
    return evaluate_t11_database_health_v1(start, end, readings, freshness)["spans"]


def command(start, end, outcome="success", aligned=True):
    return {"start_ms": start, "end_ms": end, "outcome": outcome, "clock_aligned": aligned}


OUTCOMES = (
    "success", "dependency_unavailable", "saturated",
    "deadline_elapsed", "commit_unknown", "coverage_unknown",
)


def reference(spans, commands):
    """Expand small traces millisecond by millisecond, including uncovered time."""
    states = {t: span["state"] for span in spans
              for t in range(span["start_ms"], span["end_ms"])}
    groups = {name: [] for name in ("healthy", "unhealthy", "transition", "unknown")}
    for row in commands:
        start, end = row["start_ms"], row.get("end_ms")
        cohort = "unknown"
        if row["clock_aligned"] and end is not None:
            touched = {states.get(t, "unobserved") for t in range(start, end)}
            if touched and "unobserved" not in touched:
                cohort = "transition" if len(touched) > 1 else touched.pop()
        groups[cohort].append(row)

    result = {}
    for name, rows in groups.items():
        samples = sorted(row["end_ms"] - row["start_ms"] for row in rows
                         if row.get("end_ms") is not None)
        result[name] = {
            "operation_count": len(rows),
            "outcome_counts": {key: sum(r["outcome"] == key for r in rows) for key in OUTCOMES},
            "incomplete_count": len(rows) - len(samples),
            "sample_count": len(samples),
            **{f"p{p}_ms": samples[ceil(p * len(samples) / 100) - 1] if samples else None
               for p in (50, 95, 99)},
        }
    return result


class DatabaseLatencyCohortsTests(unittest.TestCase):
    def test_half_open_edges_and_repeated_transitions(self):
        spans = timeline(reading(0, 1), reading(10, 0), reading(20, 1))
        commands = [
            command(0, 10), command(10, 20, "dependency_unavailable"), command(20, 30),
            command(9, 11), command(2, 29, "deadline_elapsed"),
        ]
        report = evaluate(spans, commands)
        self.assertEqual(report["healthy"]["operation_count"], 2)
        self.assertEqual(report["unhealthy"]["outcome_counts"]["dependency_unavailable"], 1)
        self.assertEqual(report["transition"]["sample_count"], 2)
        self.assertEqual(report["transition"]["p95_ms"], 27)
        self.assertEqual(report, reference(spans, commands))

    def test_expiry_inside_command_overrides_observed_transition(self):
        spans = timeline(reading(0, 1), reading(4, 0), reading(12, 1), freshness=5)
        commands = [command(0, 9), command(0, 10), command(0, 13), command(9, 12)]
        report = evaluate(spans, commands)
        self.assertEqual(report["transition"]["sample_count"], 1)
        self.assertEqual(report["unknown"]["sample_count"], 3)
        self.assertEqual(report, reference(spans, commands))

    def test_contiguous_observations_of_same_state_are_not_transitions(self):
        spans = timeline(reading(0, 0), end=10) + timeline(reading(10, 0), start=10)
        commands = [command(0, 30), command(9, 11)]
        self.assertEqual(evaluate(spans, commands)["unhealthy"]["sample_count"], 2)

    def test_restart_and_conflict_until_recovery(self):
        for events in (
            [reading(10, None, restart=True)],
            [reading(10, 0), reading(10, 1)],
            [reading(10, 1), reading(10, None, restart=True)],
        ):
            with self.subTest(events=events):
                spans = timeline(reading(0, 1), *events, reading(15, 1))
                commands = [command(0, 10), command(5, 16), command(10, 12), command(15, 20)]
                self.assertEqual(evaluate(spans, commands)["unknown"]["sample_count"], 2)
                self.assertEqual(evaluate(spans, commands), reference(spans, commands))

    def test_missing_ends_and_unknown_alignment_preserve_outcomes(self):
        spans = timeline(reading(0, 1))
        missing = command(3, None, "coverage_unknown")
        del missing["end_ms"]
        commands = [missing, command(1, None, "commit_unknown"),
                    command(2, 9, aligned=None), command(2, 5, "saturated", aligned=False)]
        report = evaluate(spans, commands)
        unknown = report["unknown"]
        self.assertEqual(unknown["operation_count"], 4)
        self.assertEqual(unknown["incomplete_count"], 2)
        self.assertEqual(unknown["outcome_counts"]["commit_unknown"], 1)
        self.assertEqual(unknown["sample_count"], 2)
        self.assertEqual(unknown["p50_ms"], 3)
        self.assertEqual(report, reference(spans, commands))
        self.assertIsNone(evaluate(spans, [missing])["unknown"]["p99_ms"])

    def test_partial_coverage_gaps_and_zero_duration(self):
        spans = timeline(reading(0, 1), start=2, end=6) + timeline(reading(8, 1), start=8)
        commands = [command(1, 3), command(5, 9), command(29, 32), command(3, 3)]
        report = evaluate(spans, commands)
        self.assertEqual(report["unknown"]["sample_count"], 4)
        self.assertEqual(report, reference(spans, commands))
        self.assertEqual(evaluate([], commands), reference([], commands))
        self.assertEqual(evaluate(spans, []), reference(spans, []))

    def test_nearest_ranks_and_order_independence(self):
        spans = timeline(reading(0, 0), freshness=200, end=200)
        commands = [command(0, n, OUTCOMES[n % len(OUTCOMES)]) for n in range(100, 0, -1)]
        before = deepcopy((spans, commands))
        report = evaluate(spans, commands)
        row = report["unhealthy"]
        self.assertEqual((row["sample_count"], row["p50_ms"], row["p95_ms"], row["p99_ms"]),
                         (100, 50, 95, 99))
        self.assertEqual(report, reference(spans, commands))
        self.assertEqual(report, evaluate(spans, tuple(reversed(commands))))
        self.assertEqual(before, (spans, commands))

    def test_small_traces_against_direct_calculation(self):
        commands = [command(a, b, OUTCOMES[(a + b) % len(OUTCOMES)])
                    for a in range(8) for b in range(a, 9)]
        commands.extend([command(2, None, "commit_unknown"), command(1, 4, aligned=None)])
        choices = [(), (0,), (1,), (None,), (0, 1)]
        for trace in product(choices, repeat=3):
            events = [reading(t, value, restart=value is None)
                      for t, values in zip((0, 2, 4), trace) for value in values]
            with self.subTest(trace=trace):
                spans = timeline(*reversed(events), start=1, end=7, freshness=3)
                self.assertEqual(evaluate(spans, commands), reference(spans, commands))

    def test_many_overlapping_commands_cross_many_spans(self):
        readings = [reading(t, t % 2) for t in range(10_000)]
        spans = timeline(*readings, end=10_000, freshness=1)
        commands = [command(t, 10_000) for t in range(10_000)]
        report = evaluate(spans, commands)
        self.assertEqual(report["transition"]["sample_count"], 9_999)
        self.assertEqual(report["healthy"]["sample_count"], 1)

    def test_reject_malformed_commands_without_echo_or_mutation(self):
        spans = timeline(reading(0, 1))
        valid = command(0, 4)
        for invalid in (
            None, {}, command(False, 1), command(1, True), command(-1, 2), command(2, 1),
            command(1, 2.5), command(0, 2**53), command(1, 2, aligned=1),
            command(1, 2, "private-value"), dict(valid, operation_id="private-value"),
            {"start_ms": 0, "end_ms": 1, "outcome": "success"},
        ):
            batch = [valid, invalid]
            before = deepcopy((spans, batch))
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError) as error:
                    evaluate(spans, batch)
                self.assertNotIn("private-value", str(error.exception))
                self.assertEqual(before, (spans, batch))

    def test_batch_bounds(self):
        spans = timeline(reading(0, 1))
        for batch in (None, iter(()), [command(0, 1)] * (MAX_OPERATIONS + 1)):
            with self.assertRaises(ValueError):
                evaluate(spans, batch)
        with self.assertRaises(ValueError):
            evaluate([{"state": "healthy", "start_ms": n, "end_ms": n + 1}
                      for n in range(MAX_SPANS + 1)], [])

    def test_reject_invalid_health_evidence_even_without_commands(self):
        (span,) = timeline(reading(0, 1))
        for spans in (
            None, [None], [span, span], [dict(span, start_ms=False)], [dict(span, end_ms=0)],
            [dict(span, state="private-value")], [dict(span, database_id="private-value")],
            [dict(span, end_ms=MAX_INTERVAL_MS + 1)],
            [dict(span, start_ms=25), dict(span, end_ms=5)],
        ):
            with self.subTest(spans=spans):
                with self.assertRaises(ValueError) as error:
                    evaluate(spans, [])
                self.assertNotIn("private-value", str(error.exception))


if __name__ == "__main__":
    unittest.main()
