"""Late-join delivery permutations against the abstract T12 schedule model."""
from copy import deepcopy
import importlib.util
from itertools import permutations
from pathlib import Path
import sys
import unittest


path = Path(__file__).resolve().parents[2] / "scripts/research/t12-schedule-experiment.py"
spec = importlib.util.spec_from_file_location("t12_late_join_schedule", path)
schedule = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = schedule
spec.loader.exec_module(schedule)


class ClientView:
    """Small independent contiguous-prefix observer with bounded gap buffering."""

    def __init__(self, revision=0, value=None):
        self.revision = revision
        self.value = value
        self.seen = {}
        self.buffer = {}
        self.contradictory = False

    def deliver(self, event):
        revision = event["revision"]
        fingerprint = (event["key"], event["digest"], event["value"])
        known = self.seen.get(revision)
        if known is not None:
            if known != fingerprint:
                self.contradictory = True
            return
        queued = self.buffer.get(revision)
        if queued is not None:
            if queued != fingerprint:
                self.contradictory = True
            return
        if revision > self.revision + 1:
            self.buffer[revision] = fingerprint
            return
        if revision <= self.revision:
            # A snapshot does not carry old event fingerprints. A repeated
            # event at or below its cut cannot extend or contradict that view.
            return
        self._apply(revision, fingerprint)
        self._drain()

    def _apply(self, revision, fingerprint):
        self.seen[revision] = fingerprint
        self.value = fingerprint[2]
        self.revision = revision

    def _drain(self):
        while self.revision + 1 in self.buffer:
            revision = self.revision + 1
            fingerprint = self.buffer.pop(revision)
            self._apply(revision, fingerprint)


class LateJoinTest(unittest.TestCase):
    EXPECTED = ((0, None), (1, "alice"), (2, "bob"), (3, "carol"))

    def make_history(self):
        model = schedule.Model()
        first = model.prepare("alice", "edit-1")
        competing_stale = model.prepare("bob", "edit-1")
        accepted = model.commit(first)
        self.assertEqual(accepted, ("accepted", 1))  # reply is lost

        before = model.durable()
        self.assertEqual(model.commit(competing_stale), ("base-conflict", None))
        self.assertEqual(model.durable(), before)
        retry = model.commit(first)
        self.assertEqual(retry, ("receipt", 1))
        self.assertEqual(model.durable(), before)

        second = model.prepare("bob", "edit-2")
        self.assertEqual(model.commit(second), ("accepted", 2))
        third = model.prepare("carol", "edit-3")
        self.assertEqual(model.commit(third), ("accepted", 3))
        self.assertEqual([event["revision"] for event in model.events], [1, 2, 3])
        self.assertEqual([event["value"] for event in model.events],
                         ["alice", "bob", "carol"])
        return model, deepcopy(model.events)

    def test_every_cut_converges_under_bounded_permutations_duplicates_and_gaps(self):
        model, events = self.make_history()
        observer = ClientView()
        for event in events:
            observer.deliver(event)
        self.assertEqual((observer.revision, observer.value), (3, "carol"))
        self.assertFalse(observer.contradictory)

        expected_values = tuple(value for _revision, value in self.EXPECTED)
        for cut in range(len(events) + 1):
            with self.subTest(cut=cut):
                late = ClientView(cut, expected_values[cut])
                tail = events[cut:]
                for ordering in permutations(tail):
                    replay = ClientView(late.revision, late.value)
                    for event in ordering:
                        replay.deliver(event)
                    # Duplicate each tail event after the permutation. This
                    # covers retries after both delivery and temporary gaps.
                    for event in tail:
                        replay.deliver(event)
                    self.assertEqual((replay.revision, replay.value),
                                     self.EXPECTED[-1])
                    self.assertEqual((replay.revision, replay.value),
                                     (observer.revision, observer.value))
                    self.assertFalse(replay.buffer)
                    self.assertFalse(replay.contradictory)
                self.assertEqual(model.content, {"object": "carol"})

    def test_missing_and_contradictory_events_do_not_pass_on_value_alone(self):
        _model, events = self.make_history()
        missing = ClientView()
        missing.deliver(events[0])
        missing.deliver(events[2])  # revision 3 waits behind permanently missing 2
        self.assertEqual(missing.revision, 1)
        self.assertEqual(missing.value, "alice")
        self.assertIn(3, missing.buffer)

        # A matching visible value cannot substitute for the contiguous prefix.
        missing.value = "carol"
        self.assertEqual(missing.value, self.EXPECTED[-1][1])
        self.assertNotEqual(missing.revision, self.EXPECTED[-1][0])

        contradictory = ClientView()
        contradictory.deliver(events[0])
        contradictory.deliver(events[1])
        contradictory.deliver(events[2])
        altered = dict(events[2], value="impostor")
        contradictory.deliver(altered)
        self.assertEqual((contradictory.revision, contradictory.value),
                         self.EXPECTED[-1])
        self.assertTrue(contradictory.contradictory)


if __name__ == "__main__":
    unittest.main()
