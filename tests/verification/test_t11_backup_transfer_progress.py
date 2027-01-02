"""GB-T11.03.01.T1 synthetic transfer accounting, including a byte-set oracle."""

from dataclasses import replace
from pathlib import Path
import random
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
with patch.object(sys, "path", [str(ROOT), *sys.path]):
    from scripts.verification.t11_backup_transfer_progress import (
        MAX_ARTIFACTS, MAX_EVENTS, RangeEvent, observe_progress,
    )


def event(kind, at_ms, start, end, artifact="db", destination="east"):
    return RangeEvent("gen-1", destination, artifact, kind, at_ms, start, end)


def observe(lengths, events, **overrides):
    options = dict(generation="gen-1", destination="east", started_ms=0, observed_ms=100)
    options.update(overrides)
    return observe_progress(lengths, events, **options)


def ranges(lengths, members):
    """Convert a small set of (artifact, byte) pairs to maximal runs."""
    runs = []
    for name, size in sorted(lengths.items()):
        start = None
        for offset in range(size + 1):
            if (name, offset) in members:
                if start is None:
                    start = offset
            elif start is not None:
                runs.append((name, start, offset))
                start = None
    return tuple(runs)


class BackupTransferProgressTests(unittest.TestCase):
    def test_out_of_order_chunks_overlap_and_duplicate_confirmations(self):
        events = [
            event("transfer", 10, 5, 11),
            event("transfer", 15, 0, 7),
            event("verify", 20, 5, 10),
            event("verify", 30, 1, 7),
            event("verify", 50, 5, 10),
            event("transfer", 80, 2, 8),
            event("verify", 90, 2, 8),
        ]
        result = observe({"db": 12}, events)
        self.assertEqual(result, observe({"db": 12}, events[::-1]))
        self.assertEqual(result.transferred_bytes, 19)
        self.assertEqual(result.distinct_transferred_bytes, 11)
        self.assertEqual(result.repeat_bytes, 8)
        self.assertEqual(result.verified_bytes, 9)
        self.assertEqual(result.pending_bytes, 2)
        self.assertEqual(result.pending_ranges, (("db", 0, 1), ("db", 10, 11)))
        self.assertEqual(result.untransferred_ranges, (("db", 11, 12),))
        self.assertEqual(result.uncovered_ranges, (("db", 0, 1), ("db", 10, 12)))
        self.assertEqual(result.last_gain_ms, 30)
        self.assertEqual(result.since_last_gain_ms, 70)

    def test_interrupted_retries_only_charge_bytes_actually_copied(self):
        prefix = [event("transfer", 2, 0, 6), event("verify", 4, 0, 4)]
        interrupted = prefix + [event("transfer", 15, 0, 3)]
        resumed = interrupted + [event("transfer", 30, 3, 8)]
        for events, effort, repeats, pending in (
            (prefix, 6, 0, 2), (interrupted, 9, 3, 2), (resumed, 14, 6, 4),
        ):
            with self.subTest(effort=effort):
                result = observe({"db": 8}, events)
                self.assertEqual(result.transferred_bytes, effort)
                self.assertEqual(result.repeat_bytes, repeats)
                self.assertEqual(result.pending_bytes, pending)
                self.assertEqual(result.since_last_gain_ms, 96)
        result = observe({"db": 8}, resumed + [event("verify", 40, 3, 7)])
        self.assertEqual(result.verified_bytes, 7)
        self.assertEqual(result.since_last_gain_ms, 60)
        self.assertEqual(result.uncovered_ranges, (("db", 7, 8),))
        self.assertEqual(result.uncovered_bytes, 1)

    def test_empty_artifact_and_no_gain_use_the_start_of_observation(self):
        empty = observe({"db": 0}, (), started_ms=25)
        self.assertEqual(empty.total_bytes, 0)
        self.assertEqual(empty.uncovered_ranges, ())
        self.assertIsNone(empty.last_gain_ms)
        self.assertEqual(empty.since_last_gain_ms, 75)
        with self.assertRaises(ValueError):
            observe({"db": 0}, [event("transfer", 1, 0, 1)])
        result = observe({"db": 3, "log": 0}, [event("transfer", 90, 0, 3)], started_ms=25)
        self.assertEqual(result.pending_bytes, 3)
        self.assertEqual(result.uncovered_ranges, (("db", 0, 3),))
        self.assertIsNone(result.last_gain_ms)
        self.assertEqual(result.since_last_gain_ms, 75)

    def test_adjacent_chunks_same_tick_and_final_byte(self):
        events = [event("verify", 0, 0, 7), event("transfer", 0, 4, 7),
                  event("transfer", 0, 0, 4)]
        before = observe({"db": 8}, events)
        self.assertEqual(before.last_gain_ms, 0)
        self.assertEqual(before.untransferred_ranges, (("db", 7, 8),))
        events.extend([event("transfer", 99, 7, 8), event("verify", 100, 7, 8)])
        after = observe({"db": 8}, events)
        self.assertEqual(after.verified_bytes, 8)
        self.assertEqual(after.uncovered_ranges, ())
        self.assertEqual(after.since_last_gain_ms, 0)
        self.assertEqual(before.verified_bytes, 7)

    def test_destinations_and_artifacts_have_independent_coverage(self):
        lengths = {"log": 3, "db": 3}
        copies = [event("transfer", 1, 0, 3), event("verify", 2, 0, 3)]
        east = observe(lengths, copies)
        west = observe(lengths, [event("transfer", 3, 0, 3, "log", "west")],
                       destination="west")
        self.assertEqual((east.generation, east.destination), ("gen-1", "east"))
        self.assertEqual(east.uncovered_ranges, (("log", 0, 3),))
        self.assertEqual(west.destination, "west")
        self.assertEqual(west.verified_bytes, 0)
        self.assertEqual(west.uncovered_ranges, (("db", 0, 3), ("log", 0, 3)))
        self.assertEqual(west.pending_ranges, (("log", 0, 3),))
        with self.assertRaises(ValueError):
            observe(lengths, copies + [event("verify", 5, 0, 3, "log")])

    def test_confirmation_requires_every_byte_at_that_time(self):
        lengths = {"db": 5}
        events = [event("verify", 3, 0, 5), event("transfer", 1, 0, 2),
                  event("transfer", 2, 3, 5)]
        late = event("transfer", 4, 2, 3)
        for extra in ([], [late], [late, event("verify", 6, 0, 5)]):
            history = events + extra
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                observe(lengths, history)
            self.assertEqual(history, events + extra)
            self.assertEqual(lengths, {"db": 5})
        corrected = events + [replace(late, at_ms=2)]
        self.assertEqual(observe(lengths, corrected).verified_bytes, 5)

    def test_invalid_event_and_mixed_scope_reject_the_whole_observation(self):
        good = event("transfer", 2, 0, 4)
        for field, invalid in {
            "generation": ("gen-2", None), "destination": ("west", 1),
            "artifact": ("missing", []), "kind": ("unknown", []),
            "at_ms": (0, 101, True, 2.5), "start": (-1, 4, 5, False, 0.0),
            "end": (0, 5, True, 4.0),
        }.items():
            for value in invalid:
                with self.subTest(field=field, value=value):
                    bad = replace(good, **{field: value})
                    with self.assertRaises(ValueError):
                        observe({"db": 4}, [good, bad], started_ms=1)
        for field in ("generation", "destination", "artifact"):
            with self.assertRaises(ValueError) as error:
                observe({"db": 4}, [replace(good, **{field: "marker"})])
            self.assertNotIn("marker", str(error.exception))

    def test_invalid_inventory_clock_and_collections(self):
        for lengths in (None, {}, [], {"": 1}, {"db": -1}, {"db": False},
                        {"db": 1.0}, {"db": 2**63}, {"a" * 129: 0}):
            with self.subTest(lengths=lengths), self.assertRaises(ValueError):
                observe(lengths, [])
        for options in (dict(started_ms=-1), dict(started_ms=101), dict(observed_ms=False),
                        dict(observed_ms=2**63), dict(generation=" "), dict(destination="")):
            with self.subTest(options=options), self.assertRaises(ValueError):
                observe({"db": 1}, [], **options)
        for events in (None, iter(()), [object()]):
            with self.assertRaises(ValueError):
                observe({"db": 1}, events)

    def test_budget_limits_and_large_sparse_extents(self):
        size = 2**63 - 1
        lengths = {f"log{i}": 0 for i in range(MAX_ARTIFACTS - 1)}
        lengths["db"] = size
        copy = event("transfer", 1, 0, size)
        events = [copy] * (MAX_EVENTS - 1) + [event("verify", 2, 1, size)]
        result = observe(lengths, events)
        self.assertEqual(result.repeat_bytes, size * (MAX_EVENTS - 2))
        self.assertEqual(result.verified_bytes, size - 1)
        self.assertEqual(result.uncovered_ranges, (("db", 0, 1),))
        with self.assertRaises(ValueError):
            observe(lengths, events + [copy])
        with self.assertRaises(ValueError):
            observe(dict(lengths, extra=0), ())

    def test_fragmented_coverage_at_the_event_limit(self):
        size = 2 * (MAX_EVENTS - 1)
        events = [event("transfer", 1, 0, size)]
        events.extend(event("verify", 2, i, i + 1) for i in reversed(range(0, size, 2)))
        result = observe({"db": size}, events)
        self.assertEqual(result.verified_bytes, size // 2)
        self.assertEqual(result.pending_bytes, size // 2)
        self.assertEqual(result.untransferred_ranges, ())
        self.assertEqual(result.uncovered_ranges, result.pending_ranges)
        self.assertEqual(result.uncovered_ranges,
                         tuple(("db", i, i + 1) for i in range(1, size, 2)))

    def test_seeded_histories_match_chronological_byte_sets(self):
        rng = random.Random(374)
        lengths = {"db": 9, "asset": 6}
        inventory = {(name, i) for name, size in lengths.items() for i in range(size)}
        for case in range(100):
            events = []
            copied = set()
            verified = set()
            effort = 0
            gain = None
            for tick in range(1, rng.randrange(2, 40)):
                name = rng.choice(tuple(lengths))
                start, end = sorted(rng.sample(range(lengths[name] + 1), 2))
                chunk = {(name, i) for i in range(start, end)}
                if chunk <= copied and rng.randrange(2):
                    events.append(event("verify", tick, start, end, name))
                    if chunk - verified:
                        gain = tick
                    verified.update(chunk)
                else:
                    events.append(event("transfer", tick, start, end, name))
                    effort += len(chunk)
                    copied.update(chunk)
            rng.shuffle(events)
            with self.subTest(case=case):
                result = observe(lengths, events)
                self.assertEqual(result.total_bytes, len(inventory))
                self.assertEqual(result.transferred_bytes, effort)
                self.assertEqual(result.repeat_bytes, effort - len(copied))
                self.assertEqual(result.verified_bytes, len(verified))
                self.assertEqual(result.pending_bytes, len(copied - verified))
                self.assertEqual(result.pending_ranges, ranges(lengths, copied - verified))
                self.assertEqual(result.untransferred_ranges, ranges(lengths, inventory - copied))
                self.assertEqual(result.uncovered_ranges, ranges(lengths, inventory - verified))
                self.assertEqual(result.last_gain_ms, gain)
                self.assertEqual(result.since_last_gain_ms, 100 - (gain or 0))


if __name__ == "__main__":
    unittest.main()
