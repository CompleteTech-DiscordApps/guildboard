"""Synthetic payload coverage and latency checks for GB-T12.04.01.V1."""

import random
import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_offer_coverage import MAX_ROWS
from scripts.verification.t12_load_payload_latency import summarize_payload_latency
from scripts.verification.t12_load_statistics import Observation, summarize_run
from scripts.verification.t12_offered_schedule import Offer


START = datetime(2026, 12, 29, tzinfo=timezone.utc)
STEADY = START + timedelta(seconds=10)
END = STEADY + timedelta(seconds=30)
WINDOW = dict(run_started_at=START, warmup_ended_at=STEADY, run_ended_at=END)


def offer(sequence, size, *, editor=0, board=0, guild=0):
    return Offer(0, guild, board, editor, sequence, "modify", size)


def completed(outcome="success", **metrics):
    return Observation(STEADY, STEADY, END, outcome, metrics)


def summarize(rows, boundaries=(100,), metric="ack"):
    return summarize_payload_latency(rows, byte_boundaries=boundaries, metric=metric, **WINDOW)


class PayloadLatencyTests(unittest.TestCase):
    def test_exact_cutoffs_zero_bytes_and_open_tail(self):
        huge = 2**60 + 1
        sizes = (0, 99, 100, 101, 199, 200, huge)
        rows = [(offer(i, size), completed(ack=i)) for i, size in enumerate(sizes)]
        result = summarize(rows, [100, 200, huge])
        self.assertEqual(result["metric"], "ack")
        self.assertEqual([
            (b["minimum_bytes"], b["maximum_bytes_exclusive"], b["offered"],
             b["offered_bytes"], b["p95_ms"]) for b in result["bands"]
        ], [
            (0, 100, 2, 99, 1), (100, 200, 3, 400, 4),
            (200, huge, 1, 200, 5), (huge, None, 1, huge, 6),
        ])
        self.assertEqual(result["pooled"]["offered_bytes"], sum(sizes))

    def test_large_edits_can_dominate_bytes_but_supply_few_samples(self):
        rows = [
            (offer(0, 10), completed(ack=3)),
            (offer(1, 10), completed(ack=7)),
            (offer(2, 1000), Observation(STEADY)),
            (offer(3, 1000), Observation(STEADY, STEADY, metrics_ms={"ack": 555})),
            (offer(4, 1000), completed("timeout", ack=900)),
            (offer(5, 1000), completed("rejection")),
            (offer(6, 1000), completed(ack=None)),
            (offer(7, 1000), completed(peer=42)),
            (offer(8, 1000), completed(ack=0, peer=80)),
        ]
        result = summarize(rows)
        small, large = result["bands"]
        self.assertEqual(result["pooled"]["sample_fraction"], 3 / 9)
        self.assertEqual(small["sample_fraction"], 1)
        self.assertEqual(large["offered"], 7)
        self.assertEqual(large["offered_bytes"], 7000)
        self.assertEqual((large["unfinished"], large["failed"]), (2, 2))
        self.assertEqual(
            (large["successful"], large["sample_count"], large["missing_count"]), (3, 1, 2)
        )
        self.assertEqual(large["sample_fraction"], 1 / 7)
        self.assertEqual((large["p95_ms"], large["p99_ms"]), (0, 0))
        peer = summarize(rows, metric="peer")["bands"][1]
        self.assertEqual((peer["sample_count"], peer["missing_count"], peer["p95_ms"]), (2, 1, 80))

    def test_empty_bands_and_unsampled_offers_have_no_latency(self):
        rows = [(offer(0, 100), completed(ack=None)), (offer(1, 300), completed("loss", ack=10))]
        bands = summarize(rows, (100, 200, 300, 400))["bands"]
        self.assertEqual([b["offered"] for b in bands], [0, 1, 0, 1, 0])
        self.assertEqual([b["sample_fraction"] for b in bands], [None, 0, None, 0, None])
        for band in bands:
            self.assertEqual(band["sample_count"], 0)
            self.assertIsNone(band["p95_ms"])
            self.assertIsNone(band["p99_ms"])
        empty = summarize([], ())
        self.assertEqual(len(empty["bands"]), 1)
        self.assertEqual(empty["pooled"]["offered"], 0)
        self.assertIsNone(empty["pooled"]["p95_ms"])

    def test_warmup_uses_offer_time_even_when_completion_is_late(self):
        rows = [
            (offer(0, 200), Observation(START, STEADY, END, "success", {"ack": 500})),
            (offer(1, 100), completed(ack=7)),
            (offer(2, 10), Observation(END, END, END, "success", {"ack": 4})),
        ]
        result = summarize(rows)
        self.assertEqual([b["offered_bytes"] for b in result["bands"]], [10, 100])
        self.assertEqual(result["pooled"]["p99_ms"], 7)
        self.assertEqual(result["pooled"]["offered"], 2)

    def test_terminal_outcome_and_completion_are_independent(self):
        rows = [
            (offer(0, 10), Observation(STEADY, STEADY, None, "timeout", {"ack": 1})),
            (offer(1, 10), Observation(STEADY, STEADY, None, "success", {"ack": 2})),
            (offer(2, 10), completed(None, ack=3)),
        ]
        band = summarize(rows)["bands"][0]
        self.assertEqual((band["unfinished"], band["unknown_outcome"], band["failed"]), (2, 1, 0))
        self.assertEqual(band["sample_count"], 0)
        self.assertIsNone(band["p99_ms"])

    def test_shuffled_editors_and_pooled_nearest_ranks_match_run_reference(self):
        rows = [(offer(i, 20, editor=i % 4), completed(ack=i)) for i in range(1, 101)]
        rows.extend([
            (offer(101, 200), completed(ack=4000)),
            (offer(102, 200), completed(ack=None)),
            (offer(103, 200), completed()),
            (offer(104, 200), completed("conflict", ack=5000)),
            (offer(105, 200), Observation(STEADY)),
            (offer(106, 200), Observation(STEADY, STEADY)),
            (offer(107, 200), Observation(START, START, END, "success", {"ack": 6000})),
        ])
        result = summarize(rows)
        shuffled = rows.copy()
        random.Random(414).shuffle(shuffled)
        self.assertEqual(result, summarize(tuple(shuffled)))
        small, large = result["bands"]
        self.assertEqual((small["p95_ms"], small["p99_ms"]), (95, 99))
        self.assertEqual((large["p95_ms"], large["p99_ms"]), (4000, 4000))

        run = summarize_run([obs for _, obs in rows], **WINDOW)
        # Give the reference an explicit missing value even for an absent metric.
        successes = [
            replace(obs, metrics_ms={"ack": obs.metrics_ms.get("ack")})
            for _, obs in rows if obs.completed_at is not None and obs.outcome == "success"
        ]
        reference = summarize_run(successes, **WINDOW)
        expected = {
            "offered": run["offered"],
            "offered_bytes": sum(o.payload_bytes for o, obs in rows if obs.offered_at >= STEADY),
            "unfinished": run["not_started"] + run["outstanding"],
            "failed": run["completed"] - reference["completed"],
            "successful": reference["completed"],
            **reference["metrics"]["ack"],
        }
        for key, value in expected.items():
            with self.subTest(key=key):
                self.assertEqual(result["pooled"][key], value)
                if key not in ("p95_ms", "p99_ms"):
                    self.assertEqual(small[key] + large[key], value)

    def test_identity_is_scoped_and_independent_of_size_and_warmup(self):
        first = offer(0, 10)
        distinct = [first, offer(0, 10, editor=1), offer(0, 10, board=1), offer(0, 10, guild=1)]
        rows = [(o, completed(ack=1)) for o in distinct]
        self.assertEqual(summarize(rows)["pooled"]["offered"], 4)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            summarize(rows + [rows[0]])
        changed = replace(first, payload_bytes=500, operation="delete", deadline_ns=1)
        with self.assertRaisesRegex(ValueError, "duplicate"):
            summarize([(first, Observation(START)), (changed, completed(ack=2))])

    def test_row_limit_applies_before_processing(self):
        row = (offer(0, 0), completed())
        for rows in (iter([row]), [row] * (MAX_ROWS + 1)):
            with self.assertRaisesRegex(ValueError, "bounded"):
                summarize(rows)

    def test_invalid_boundaries_and_metric_are_rejected_even_without_offers(self):
        for boundaries in ((0,), (-1,), (True,), (1.5,), ("8",), (2, 2), (3, 2), None, "10"):
            with self.subTest(boundaries=boundaries), self.assertRaises(ValueError):
                summarize([], boundaries)
        for metric in ("", "  ", None, True):
            with self.subTest(metric=metric), self.assertRaises(ValueError):
                summarize([], metric=metric)

    def test_invalid_rows_and_observations_cannot_hide_in_warmup_or_failures(self):
        item = offer(0, 12)
        for row in (
            (item,), (None, completed()), (item, None),
            (offer(0, -1), Observation(START)), (offer(0, True), completed()),
            (offer(0, 1.5), completed()), (offer(0, 1, editor=False), completed()),
            (item, Observation(START, END, STEADY)),
            (item, Observation(START, metrics_ms={"ack": -1})),
            (item, Observation(START.replace(tzinfo=None))),
            (item, Observation(END + timedelta(seconds=1))),
            (item, completed("timeout", peer=float("nan"))),
            (item, completed("unknown")), (item, completed(ack=True)),
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                summarize([row])
        with self.assertRaises(ValueError):
            summarize_payload_latency(
                [], metric="ack", byte_boundaries=(1,),
                run_started_at=STEADY, warmup_ended_at=START, run_ended_at=END,
            )


if __name__ == "__main__":
    unittest.main()
