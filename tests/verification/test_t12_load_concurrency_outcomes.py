"""Steady offer outcomes grouped by service concurrency at offer time."""

import random
import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_concurrency_outcomes import (
    ConcurrencyBand,
    summarize_concurrency_outcomes,
)
from scripts.verification.t12_load_statistics import Observation


BASE = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def bands():
    return (
        ConcurrencyBand("solo", 0, 1),
        ConcurrencyBand("pair", 1, 3),
        ConcurrencyBand("busy", 3, None),
    )


def summarize(rows, *, start=0, warmup=2, end=10, band_rows=None):
    return summarize_concurrency_outcomes(
        rows,
        run_started_at=at(start),
        warmup_ended_at=at(warmup),
        run_ended_at=at(end),
        bands=bands() if band_rows is None else band_rows,
    )


def independent_concurrency(rows, offered_at):
    """Slow scan oracle: count half-open service intervals before each cohort."""
    return sum(
        row.started_at is not None
        and row.started_at < offered_at
        and (row.completed_at is None or offered_at < row.completed_at)
        for row in rows
    )


class LoadConcurrencyOutcomeTests(unittest.TestCase):
    def test_threshold_equality_outcomes_missing_values_and_reconciliation(self):
        rows = [
            Observation(at(0), at(0), at(7), "success"),  # warmup carry-in
            Observation(at(2), at(3), at(6), "timeout", {"ack": None}),
            Observation(at(3), at(3), at(7), "conflict", {"ack": 12}),
            Observation(at(4), None, None, "loss", {"ack": 14}),
            Observation(at(6), at(6), at(6), "rejection", {"ack": 16}),
            Observation(at(7), at(8), None, None, {"peer": None}),
        ]

        result = summarize(rows)

        self.assertEqual(result["steady_offers"], 5)
        self.assertEqual(result["never_started"], 1)
        self.assertEqual(result["warmup_carry_in"], 1)
        self.assertEqual(result["banded_offers"], 5)
        self.assertEqual(result["bands"]["solo"]["offers"], 1)
        self.assertEqual(result["bands"]["pair"]["offers"], 3)
        self.assertEqual(result["bands"]["busy"]["offers"], 1)
        self.assertEqual(result["bands"]["busy"]["outcomes"]["loss"], 1)
        self.assertEqual(result["bands"]["pair"]["outcomes"]["timeout"], 1)
        self.assertEqual(result["bands"]["pair"]["outcomes"]["conflict"], 1)
        self.assertEqual(result["bands"]["pair"]["outcomes"]["rejection"], 1)
        self.assertEqual(result["bands"]["solo"]["outcomes"]["missing"], 1)
        self.assertEqual(result["bands"]["pair"]["metrics"]["ack"], {
            "sample_count": 2, "missing_count": 1,
        })
        self.assertEqual(result["bands"]["busy"]["metrics"]["ack"], {
            "sample_count": 1, "missing_count": 0,
        })
        self.assertEqual(sum(b["offers"] for b in result["bands"].values()), result["steady_offers"])

    def test_same_time_offers_are_a_cohort_and_completions_retire_first(self):
        rows = [
            Observation(at(2), at(2), at(4), "success"),
            Observation(at(3), at(3), at(6), "success"),
            Observation(at(4), at(4), at(8), "timeout"),
            Observation(at(4), at(4), at(8), "loss"),
            Observation(at(5), at(5), None, "throttle"),
        ]
        result = summarize(rows, band_rows=(ConcurrencyBand("zero", 0, 1),
                                             ConcurrencyBand("one", 1, 2),
                                             ConcurrencyBand("two_plus", 2, None)))
        self.assertEqual(result["bands"]["one"]["offers"], 3)
        self.assertEqual(result["bands"]["one"]["outcomes"]["timeout"], 1)
        self.assertEqual(result["bands"]["one"]["outcomes"]["loss"], 1)
        self.assertEqual(result["bands"]["two_plus"]["offers"], 1)
        self.assertEqual(result["bands"]["two_plus"]["outcomes"]["throttle"], 1)

    def test_empty_bands_and_metrics_are_reported(self):
        result = summarize(
            [Observation(at(2), outcome="success", metrics_ms={"ack": None})],
            band_rows=(ConcurrencyBand("empty", 0, 1), ConcurrencyBand("used", 1, None)),
        )
        self.assertEqual(result["bands"]["empty"]["offers"], 1)
        self.assertEqual(result["bands"]["used"]["offers"], 0)
        self.assertEqual(result["bands"]["used"]["outcomes"]["success"], 0)
        self.assertEqual(result["bands"]["used"]["metrics"]["ack"], {
            "sample_count": 0, "missing_count": 0,
        })

    def test_zero_duration_never_occupies_service_and_open_attempts_do(self):
        rows = [
            Observation(at(2), at(2), at(2), "success"),
            Observation(at(3), at(3), None, "success"),
            Observation(at(4), outcome="loss"),
        ]
        result = summarize(rows, band_rows=(ConcurrencyBand("zero", 0, 1),
                                             ConcurrencyBand("one", 1, None)))
        self.assertEqual(result["bands"]["zero"]["offers"], 2)
        self.assertEqual(result["bands"]["one"]["offers"], 1)

    def test_shuffled_rows_match_independent_scan_oracle(self):
        rng = random.Random(129)
        rows = []
        for i in range(80):
            offered = rng.randrange(0, 10)
            if rng.randrange(5) == 0:
                started = completed = None
            else:
                started = rng.randrange(offered, 11)
                completed = None if rng.randrange(4) == 0 else rng.randrange(started, 11)
            rows.append(Observation(at(offered), at(started) if started is not None else None,
                                    at(completed) if completed is not None else None,
                                    rng.choice(("success", "timeout", None))))
        expected = {}
        for row in rows:
            if at(2) <= row.offered_at <= at(10):
                count = independent_concurrency(rows, row.offered_at)
                expected[count] = expected.get(count, 0) + 1
        result = summarize(rows, band_rows=tuple(
            [ConcurrencyBand("zero", 0, 1), ConcurrencyBand("one", 1, 2),
             ConcurrencyBand("two", 2, 3), ConcurrencyBand("three_plus", 3, None)]
        ))
        actual = {0: result["bands"]["zero"]["offers"],
                  1: result["bands"]["one"]["offers"],
                  2: result["bands"]["two"]["offers"],
                  "rest": result["bands"]["three_plus"]["offers"]}
        self.assertEqual(actual[0], expected.get(0, 0))
        self.assertEqual(actual[1], expected.get(1, 0))
        self.assertEqual(actual[2], expected.get(2, 0))
        self.assertEqual(actual["rest"], sum(v for k, v in expected.items() if k >= 3))
        shuffled = rows[:]
        rng.shuffle(shuffled)
        self.assertEqual(summarize(shuffled, band_rows=(
            ConcurrencyBand("zero", 0, 1), ConcurrencyBand("one", 1, 2),
            ConcurrencyBand("two", 2, 3), ConcurrencyBand("three_plus", 3, None),
        )), result)

    def test_invalid_clocks_and_nonpartitioning_bands_are_rejected(self):
        bad_rows = [
            Observation(at(1).replace(tzinfo=None)),
            Observation(at(1), at(3), at(2)),
            Observation(at(1), at(0)),
            Observation(at(11)),
        ]
        for row in bad_rows:
            with self.subTest(row=row), self.assertRaises(ValueError):
                summarize([row])
        for bad_bands in [
            (), (ConcurrencyBand("x", 1, None),),
            (ConcurrencyBand("x", 0, 2), ConcurrencyBand("y", 3, None)),
            (ConcurrencyBand("x", 0, None), ConcurrencyBand("y", 1, None)),
            (ConcurrencyBand("x", 0, 1), ConcurrencyBand("x", 1, None)),
        ]:
            with self.subTest(bands=bad_bands), self.assertRaises(ValueError):
                summarize([], band_rows=bad_bands)


if __name__ == "__main__":
    unittest.main()
