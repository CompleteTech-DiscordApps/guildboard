"""Synthetic editor leave-one-out tail sensitivity for GB-T12.04.01.T1."""

import random
import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_tail_stability import analyze_editor_tail_stability
from scripts.verification.t12_load_statistics import Observation, OUTCOMES
from scripts.verification.t12_offered_schedule import Offer


BASE = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def pair(guild, board, editor, sequence, latency, *, outcome="success", metric="ack"):
    offer = Offer(0, guild, board, editor, sequence, "modify", 32)
    metrics = {} if metric is None else {metric: latency}
    return offer, Observation(at(sequence + 1), outcome=outcome, metrics_ms=metrics)


def brute_force(rows, metric, percentile):
    def nearest(values):
        if not values:
            return None
        ordered = sorted(values)
        rank = (percentile * len(ordered) + 99) // 100
        return ordered[rank - 1]

    groups = sorted({(offer.guild_index, offer.board_index, offer.editor_index)
                     for offer, _ in rows})
    pooled = [observation.metrics_ms[metric]
              for _, observation in rows
              if observation.metrics_ms.get(metric) is not None]
    exclusions = []
    for group in groups:
        remaining = [observation.metrics_ms[metric]
                     for offer, observation in rows
                     if (offer.guild_index, offer.board_index, offer.editor_index) != group
                     and observation.metrics_ms.get(metric) is not None]
        exclusions.append(nearest(remaining))
    return nearest(pooled), exclusions


class EditorTailStabilityTests(unittest.TestCase):
    def analyze(self, rows, percentile=95):
        return analyze_editor_tail_stability(rows, metric_name="ack", percentile=percentile)

    def test_ties_and_editor_majority_report_pooled_and_leave_one_out_range(self):
        rows = [pair(0, 0, 7, i, value) for i, value in enumerate((2, 2, 2, 5, 9), 1)]
        rows += [pair(0, 0, 8, 6, 100)]
        result = self.analyze(rows)

        self.assertEqual(result["pooled"], {
            "sample_count": 6, "missing_metric_count": 0, "nearest_rank_ms": 100.0,
            "outcomes": {**{name: 0 for name in sorted(OUTCOMES)}, "missing": 0,
                         "success": 6},
        })
        self.assertEqual(result["leave_one_editor_out"][1]["nearest_rank_ms"], 9.0)
        self.assertEqual(result["range_ms"], {
            "min": 9.0, "max": 100.0, "spread": 91.0, "exclusion_count": 2,
            "sampled_exclusion_count": 2,
        })

    def test_editor_identity_includes_guild_and_board(self):
        rows = [pair(0, 2, 0, 1, 10), pair(0, 2, 1, 2, 20),
                pair(0, 3, 0, 3, 30), pair(1, 2, 0, 4, 40)]
        result = self.analyze(rows)

        groups = [(row["guild_index"], row["board_index"], row["editor_index"])
                  for row in result["leave_one_editor_out"]]
        self.assertEqual(groups, [(0, 2, 0), (0, 2, 1), (0, 3, 0), (1, 2, 0)])

    def test_missing_metric_and_outcome_counts_are_preserved_per_exclusion(self):
        rows = [pair(0, 0, 0, 1, 10, outcome="success"),
                pair(0, 0, 0, 2, None, outcome=None),
                pair(0, 0, 1, 3, 30, outcome="timeout", metric=None)]
        result = self.analyze(rows)

        self.assertEqual(result["pooled"]["sample_count"], 1)
        self.assertEqual(result["pooled"]["missing_metric_count"], 2)
        self.assertEqual(result["pooled"]["outcomes"]["missing"], 1)
        self.assertEqual(result["pooled"]["outcomes"]["timeout"], 1)
        self.assertEqual(result["leave_one_editor_out"][0]["outcomes"]["success"], 0)
        self.assertEqual(result["leave_one_editor_out"][0]["outcomes"]["missing"], 0)
        self.assertEqual(result["leave_one_editor_out"][0]["outcomes"]["timeout"], 1)
        self.assertEqual(result["leave_one_editor_out"][1]["outcomes"]["success"], 1)
        self.assertEqual(result["leave_one_editor_out"][1]["outcomes"]["missing"], 1)

    def test_exclusion_with_no_samples_is_explicit_and_omitted_from_range(self):
        rows = [pair(0, 0, 0, 1, 10), pair(0, 0, 1, 2, None)]
        result = self.analyze(rows)

        self.assertEqual(result["leave_one_editor_out"][0]["status"], "no_samples")
        self.assertIsNone(result["leave_one_editor_out"][0]["nearest_rank_ms"])
        self.assertEqual(result["range_ms"], {
            "min": 10.0, "max": 10.0, "spread": 0.0, "exclusion_count": 2,
            "sampled_exclusion_count": 1,
        })

    def test_excluding_only_editor_produces_empty_range(self):
        result = self.analyze([pair(0, 0, 4, 1, 5)])
        self.assertEqual(result["leave_one_editor_out"][0]["status"], "no_samples")
        self.assertEqual(result["range_ms"], {
            "min": None, "max": None, "spread": None, "exclusion_count": 1,
            "sampled_exclusion_count": 0,
        })

    def test_small_seeded_cases_match_brute_force(self):
        rng = random.Random(71403)
        for trial in range(80):
            rows = []
            for sequence in range(rng.randrange(1, 35)):
                guild = rng.randrange(2)
                board = rng.randrange(3)
                editor = rng.randrange(5)
                value = None if rng.randrange(5) == 0 else rng.choice((1, 1, 2, 7, 7, 20))
                rows.append(pair(guild, board, editor, trial * 40 + sequence + 1, value))
            expected_pooled, expected_exclusions = brute_force(rows, "ack", 95)
            result = self.analyze(rows)

            self.assertEqual(result["pooled"]["nearest_rank_ms"], expected_pooled)
            self.assertEqual([row["nearest_rank_ms"] for row in result["leave_one_editor_out"]],
                             expected_exclusions)

    def test_invalid_pair_metric_and_bounds_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "bounded"):
            analyze_editor_tail_stability([None] * 1_000_001, metric_name="ack")
        with self.assertRaisesRegex(ValueError, "percentile"):
            analyze_editor_tail_stability([], metric_name="ack", percentile=101)
        with self.assertRaisesRegex(ValueError, "metric"):
            self.analyze([pair(0, 0, 0, 1, True)])
        with self.assertRaisesRegex(ValueError, "Offer and Observation"):
            self.analyze([(object(), Observation(at(1)))])


if __name__ == "__main__":
    unittest.main()
