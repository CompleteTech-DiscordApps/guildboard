"""Deterministic comparisons of scheduled T12 work within one synthetic candidate."""

import json
import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from itertools import islice
from statistics import median

from scripts.verification.t12_load_paired_runs import (
    MAX_METRICS,
    MAX_ROWS,
    LoadRun,
    compare_paired_runs,
)
from scripts.verification.t12_load_statistics import Observation
from scripts.verification.t12_offered_schedule import Offer, offered_schedule


ORIGIN = datetime(2026, 12, 29, tzinfo=timezone.utc)
CANDIDATE = "a" * 40


def row(sequence, ack=None, *, outcome="success", origin=ORIGIN, metrics=None, **changes):
    offer = Offer(sequence * 1_000_000, 0, 0, 0, sequence, "modify", 1024)
    stamp = origin + timedelta(milliseconds=sequence)
    values = {"ack": ack} if metrics is None else metrics
    return replace(offer, **changes), Observation(stamp, stamp, stamp, outcome, values)


def compare(first, second):
    return compare_paired_runs(LoadRun(CANDIDATE, "first", first),
                               LoadRun(CANDIDATE, "second", second))


class PairedRunTests(unittest.TestCase):
    def test_registered_schedule_keeps_metrics_independent(self):
        first = []
        second = []
        for offer in islice(offered_schedule("small"), 20):
            stamp = ORIGIN + timedelta(microseconds=offer.deadline_ns // 1000)
            before = Observation(stamp, outcome="success", metrics_ms={"ack": 10, "peer": 40})
            after = Observation(stamp + timedelta(days=1), outcome="success",
                                metrics_ms={"ack": 8, "peer": 43 if offer.sequence % 2 else None})
            first.append((offer, before))
            second.append((offer, after))

        result = compare(first, second[::-1])
        self.assertEqual(result["population"]["comparable"], 20)
        ack, peer = result["metrics"]["ack"], result["metrics"]["peer"]
        self.assertEqual((ack["sample_count"], ack["p95_ms"]), (20, -2))
        self.assertEqual((peer["sample_count"], peer["p95_ms"]), (10, 3))
        self.assertEqual(peer["exclusions"]["missing_second"], 10)
        self.assertEqual(peer["exclusions"]["missing_first"], 0)

    def test_full_scope_survives_reordering_and_different_wall_clocks(self):
        later = ORIGIN + timedelta(days=9)
        scopes = [{}, {"guild_index": 1}, {"board_index": 1}, {"editor_index": 1}]
        first = [row(7, 10 * i, **scope) for i, scope in enumerate(scopes)]
        second = [row(7, 11 * i, origin=later, **scope) for i, scope in enumerate(scopes)]
        result = compare(first, tuple(reversed(second)))
        self.assertEqual(result, compare(first[2:] + first[:2], second))
        self.assertEqual(result["evidence_class"], "fixture")
        self.assertEqual(result["candidate_sha"], CANDIDATE)
        self.assertEqual(result["population"]["comparable"], 4)
        self.assertEqual(result["transitions"], [{"from": "success", "to": "success", "count": 4}])
        metric = result["metrics"]["ack"]
        self.assertEqual(metric["sample_count"], 4)
        self.assertEqual((metric["min_ms"], metric["p50_ms"], metric["max_ms"]), (0, 1, 3))

    def test_metadata_changes_and_one_sided_work_never_enter_pairs(self):
        first = [row(i, 500) for i in range(6)]
        second = [
            row(0, 500), row(1, 1, operation="create"), row(2, 1, payload_bytes=1025),
            row(3, 1, deadline_ns=3_000_001),
            row(4, 1, operation="delete", payload_bytes=2, deadline_ns=0),
            row(6, 1, outcome="timeout"), row(7, 1),
        ]
        result = compare(first, second)
        self.assertEqual(result["population"], {
            "first_offered": 6, "second_offered": 7, "first_only": 1, "second_only": 2,
            "changed": 4, "comparable": 1, "both_successful": 1,
        })
        self.assertEqual(result["transitions"], [{"from": "success", "to": "success", "count": 1}])
        self.assertEqual(result["metrics"]["ack"]["sample_count"], 1)
        self.assertEqual(result["metrics"]["ack"]["min_ms"], 0)

    def test_missing_values_and_unsuccessful_pairs_reconcile_per_metric(self):
        first = [
            row(0, metrics={"ack": 8, "peer": 5}), row(1, 0), row(2, metrics={}), row(3),
            row(4, 950), row(5, 12, outcome="loss"), row(6, 4, outcome=None),
        ]
        second = [
            row(0, metrics={"ack": 0, "peer": None}), row(1, metrics={}), row(2, 6), row(3),
            row(4, 1, outcome="timeout"), row(5, 0), row(6, 2, outcome="conflict"),
        ]
        result = compare(first, second)
        self.assertEqual(result["transitions"], [
            {"from": "loss", "to": "success", "count": 1},
            {"from": "missing", "to": "conflict", "count": 1},
            {"from": "success", "to": "success", "count": 4},
            {"from": "success", "to": "timeout", "count": 1},
        ])
        self.assertEqual(result["population"]["both_successful"], 4)
        ack = result["metrics"]["ack"]
        self.assertEqual((ack["sample_count"], ack["excluded_count"], ack["p95_ms"]), (1, 6, -8))
        self.assertEqual(ack["exclusions"], {
            "not_both_successful": 3, "missing_first": 1, "missing_second": 1, "missing_both": 1,
        })
        peer = result["metrics"]["peer"]
        self.assertEqual((peer["sample_count"], peer["excluded_count"]), (0, 7))
        self.assertEqual(peer["exclusions"]["missing_both"], 3)
        for field in ("min_ms", "p50_ms", "p95_ms", "p99_ms", "max_ms"):
            self.assertIsNone(peer[field])
        for metric in result["metrics"].values():
            self.assertEqual(metric["excluded_count"], sum(metric["exclusions"].values()))
            self.assertEqual(metric["sample_count"] + metric["excluded_count"], 7)

    def test_improvement_hidden_by_more_slow_work_in_second_run(self):
        first = [row(0, 10), row(1, 100), row(2, 10)]
        second = [row(0, 8), row(1, 90), row(3, 90)]
        self.assertEqual(median(obs.metrics_ms["ack"] for _, obs in first), 10)
        self.assertEqual(median(obs.metrics_ms["ack"] for _, obs in second), 90)
        result = compare(first, second)
        self.assertEqual(result["population"]["first_only"], 1)
        self.assertEqual(result["population"]["second_only"], 1)
        ack = result["metrics"]["ack"]
        self.assertEqual((ack["sample_count"], ack["min_ms"], ack["max_ms"]), (2, -10, -2))

    def test_loss_of_slow_work_cannot_hide_a_paired_regression(self):
        first = [row(0, 10), row(1, 900), row(2, 800), row(3, 700)]
        second = [row(0, 15), row(1, outcome="timeout"), row(2)]
        result = compare(first, second)
        self.assertEqual(result["population"]["first_only"], 1)
        ack = result["metrics"]["ack"]
        self.assertEqual(ack["exclusions"]["not_both_successful"], 1)
        self.assertEqual(ack["exclusions"]["missing_second"], 1)
        self.assertEqual((ack["sample_count"], ack["p95_ms"]), (1, 5))

    def test_nearest_ranks_use_signed_pair_differences(self):
        first = [row(i, 100 - i) for i in range(100)]
        second = [row(i, i + 0.5) for i in range(100)]
        metric = compare(first, second)["metrics"]["ack"]
        self.assertEqual(metric["excluded_count"], 0)
        self.assertEqual((metric["p50_ms"], metric["p95_ms"], metric["p99_ms"]),
                         (-1.5, 88.5, 96.5))

    def test_numeric_ties_serialize_identically_in_either_order(self):
        first = [row(0, 4), row(1, 4.0), row(2, 0), row(3, 0)]
        second = [row(0, 5), row(1, 5), row(2, -0.0), row(3, 0)]
        self.assertEqual(json.dumps(compare(first, second), allow_nan=False),
                         json.dumps(compare(first[::-1], second), allow_nan=False))

    def test_empty_disjoint_and_unknown_outcomes(self):
        empty = compare([], ())
        self.assertEqual(empty["metrics"], {})
        self.assertEqual(empty["transitions"], [])
        disjoint = compare([row(0, 1)], [row(1, 2)])
        self.assertEqual(disjoint["population"]["comparable"], 0)
        self.assertEqual(disjoint["metrics"]["ack"]["sample_count"], 0)
        self.assertEqual(disjoint["transitions"], [])
        pending = (row(0)[0], Observation(ORIGIN))
        self.assertEqual(compare([pending], [pending])["transitions"],
                         [{"from": "missing", "to": "missing", "count": 1}])

    def test_duplicate_scope_is_ambiguous_even_if_metadata_changes(self):
        for duplicate in (row(0), row(0, operation="create")):
            rows = [row(0), duplicate]
            for first, second in ((rows, []), ([], rows)):
                with self.subTest(first=bool(first)):
                    with self.assertRaisesRegex(ValueError, "duplicate"):
                        compare(first, second)

    def test_candidate_and_run_identity_are_checked_before_comparison(self):
        first = LoadRun(CANDIDATE, "first", [row(0, 1)])
        second = replace(first, run_id="second")
        for other in (first, replace(second, candidate_sha="b" * 40),
                      replace(second, candidate_sha="short"), replace(second, run_id="")):
            with self.subTest(other=other), self.assertRaises(ValueError):
                compare_paired_runs(first, other)

    def test_bounded_input_and_metric_inventory(self):
        for rows in (iter(()), [None] * (MAX_ROWS + 1)):
            with self.assertRaisesRegex(ValueError, "bounded"):
                compare([], rows)
        metrics = {f"m{i}": i for i in range(MAX_METRICS)}
        left = [row(0, metrics=metrics)]
        self.assertEqual(len(compare(left, left)["metrics"]), MAX_METRICS)
        with self.assertRaises(ValueError):
            compare(left, [row(1, metrics={"extra": 1})])
        with self.assertRaises(ValueError):
            compare([row(0, metrics={**metrics, "extra": 1})], [])

    def test_malformed_or_invalid_rows_rejected_even_if_excluded(self):
        offer, obs = row(1)
        invalid = [
            (offer,), (None, obs), (offer, None),
            row(1, guild_index=True), row(1, board_index=-1), row(1, editor_index=0.0),
            (replace(offer, sequence=False), obs), row(1, operation=""), row(1, payload_bytes=-1),
            row(1, deadline_ns=False), row(1, outcome="unknown"), row(1, outcome=[]),
            row(1, operation="x" * 97), row(1, metrics={"x" * 97: 0}), row(1, deadline_ns=2**63),
            row(1, metrics=[]), row(1, metrics={"": 1}), row(1, metrics={1: 0}),
            (offer, Observation(ORIGIN.replace(tzinfo=None))),
            (offer, replace(obs, started_at=ORIGIN)), (offer, replace(obs, started_at=None)),
            (offer, replace(obs, completed_at=ORIGIN)),
        ]
        for value in (True, -1, "1", float("nan"), float("inf"), 10**400):
            invalid.append(row(1, value, outcome="rejection"))
        for bad in invalid:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                compare([row(0, 1)], [row(0, 1), bad])


if __name__ == "__main__":
    unittest.main()
