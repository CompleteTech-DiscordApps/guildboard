"""Focused tests for oldest waiting offer age at supplied checkpoints."""

import random
import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_backlog_age import summarize_backlog_age
from scripts.verification.t12_load_statistics import Observation


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def at(seconds):
    return BASE + timedelta(seconds=seconds)


def oracle(observations, checkpoints):
    """Deliberately simple per-checkpoint scan for comparison with the sweep."""
    result = []
    for checkpoint in checkpoints:
        waiting = [item for item in observations
                   if item.offered_at <= checkpoint
                   and (item.started_at is None or item.started_at > checkpoint)]
        running = [item for item in observations
                   if item.started_at is not None and item.started_at <= checkpoint
                   and (item.completed_at is None or item.completed_at > checkpoint)]
        result.append({
            "checkpoint_at": checkpoint,
            "waiting_count": len(waiting),
            "running_count": len(running),
            "oldest_wait_seconds": (
                max((checkpoint - item.offered_at).total_seconds() for item in waiting)
                if waiting else None
            ),
        })
    return result


class BacklogAgeTests(unittest.TestCase):
    def test_waiting_offers_include_warmup_and_never_started_but_exclude_running(self):
        rows = [
            Observation(at(1), at(5), at(9)),       # running at checkpoint
            Observation(at(2)),                     # never started
            Observation(at(4), at(7)),              # waiting at checkpoint
            Observation(at(6), at(6), at(8)),       # already started
        ]
        result = summarize_backlog_age(rows, [at(6)])
        self.assertEqual(result, [{
            "checkpoint_at": at(6),
            "waiting_count": 2,
            "running_count": 2,
            "oldest_wait_seconds": 4.0,
        }])

    def test_start_at_checkpoint_is_not_waiting_and_empty_age_is_explicit(self):
        rows = [Observation(at(1), at(5)), Observation(at(3), at(4), at(8))]
        result = summarize_backlog_age(rows, [at(5), at(8)])
        self.assertEqual(result, [
            {"checkpoint_at": at(5), "waiting_count": 0, "running_count": 2,
             "oldest_wait_seconds": None},
            {"checkpoint_at": at(8), "waiting_count": 0, "running_count": 1,
             "oldest_wait_seconds": None},
        ])

    def test_completion_at_checkpoint_is_not_running(self):
        rows = [Observation(at(1), at(2), at(5)), Observation(at(1), at(2))]
        result = summarize_backlog_age(rows, [at(5)])
        self.assertEqual(result[0]["running_count"], 1)

    def test_shuffled_traces_match_scanning_oracle_with_tied_events_and_drain(self):
        rows = [
            Observation(at(0), at(3), at(8)),
            Observation(at(1)),
            Observation(at(2), at(4)),
            Observation(at(3), at(3), at(6)),
            Observation(at(3), at(7)),
            Observation(at(5)),
            Observation(at(7), at(9)),
        ]
        checkpoints = [at(10), at(3), at(7), at(5), at(0), at(8)]
        rng = random.Random(412)
        for _ in range(30):
            shuffled = rows[:]
            rng.shuffle(shuffled)
            self.assertEqual(summarize_backlog_age(shuffled, checkpoints),
                             oracle(shuffled, checkpoints))

    def test_deterministic_randomized_shuffled_traces_match_scanning_oracle(self):
        rng = random.Random(120413)
        for _ in range(50):
            rows = []
            for _ in range(rng.randrange(0, 35)):
                offered = rng.randrange(0, 20)
                started = None if rng.randrange(3) == 0 else rng.randrange(offered, 21)
                completed = None if started is None or rng.randrange(2) else rng.randrange(started, 21)
                rows.append(Observation(at(offered), at(started) if started is not None else None,
                                        at(completed) if completed is not None else None))
            rng.shuffle(rows)
            checkpoints = [at(value) for value in (0, 4, 9, 14, 20)]
            self.assertEqual(summarize_backlog_age(rows, checkpoints), oracle(rows, checkpoints))

    def test_malformed_timestamps_and_invalid_checkpoint_order_are_rejected(self):
        naive = datetime(2026, 12, 30, 12, 0)
        with self.assertRaisesRegex(ValueError, "timezone-aware"):
            summarize_backlog_age([Observation(naive)], [at(1)])
        with self.assertRaisesRegex(ValueError, "timezone-aware"):
            summarize_backlog_age([Observation(at(1), at(2), naive)], [at(3)])
        with self.assertRaisesRegex(ValueError, "started before it was offered"):
            summarize_backlog_age([Observation(at(3), at(2))], [at(4)])
        with self.assertRaisesRegex(ValueError, "completed without starting"):
            summarize_backlog_age([Observation(at(3), completed_at=at(4))], [at(4)])
        with self.assertRaisesRegex(ValueError, "completed before it started"):
            summarize_backlog_age([Observation(at(1), at(4), at(3))], [at(4)])
        self.assertEqual(
            summarize_backlog_age([Observation(at(0))], [at(1), at(0)])[0]["checkpoint_at"], at(1)
        )

    def test_inputs_must_be_bounded_materialized_sequences(self):
        with self.assertRaisesRegex(ValueError, "bounded list or tuple"):
            summarize_backlog_age((Observation(at(0)) for _ in range(1)), [at(1)])
        with self.assertRaisesRegex(ValueError, "bounded list or tuple"):
            summarize_backlog_age([], (at(value) for value in range(1)))

if __name__ == "__main__":
    unittest.main()
