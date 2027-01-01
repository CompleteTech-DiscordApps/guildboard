"""Partition and delivery-order checks against the real offline snapshot fixtures."""
import hashlib
import random
import unittest

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe
from scripts.verification.t12_snapshot_pages import (
    SnapshotIdentity, SnapshotPage, SnapshotPageAssembler, observe_pages,
)
from scripts.verification.t12_snapshot_partitions import (
    exhaustive_partitions, minimize_schedule, schedule_diagnostic, seeded_partitions,
)


SCOPE = ('guild-partition', 'board-partition', 'lineage-partition')
REVISION = 40
PRIOR = -999


def digest(data):
    return hashlib.sha256(data).hexdigest()


def reducer(value, data):
    return (0 if value is None else value) + sum(data)


def _pages_for_ranges(payload, ranges, *, overlap=False):
    result = []
    for start, end in ranges:
        if overlap and start:
            start -= 1
        result.append((start, payload[start:end]))
    return result


def _with_consistent_overlap(payload, ranges):
    return _pages_for_ranges(payload, ranges, overlap=True)


def _event():
    data = b'\x05'
    return Event(*SCOPE, REVISION + 1, Blob(data, len(data), digest(data)))


def _unpaged(payload):
    snapshot = Snapshot(*SCOPE, REVISION, Blob(payload, len(payload), digest(payload)))
    event = _event()
    expected = sum(payload) + sum(event.payload.data)
    result = observe(snapshot, (event,), REVISION + 1, expected, PRIOR, reducer,
                     scope=SCOPE)
    return expected, result


def _observe_delivery(payload, delivery, expected):
    identity = SnapshotIdentity(*SCOPE, REVISION)
    assembler = SnapshotPageAssembler(identity, len(payload), digest(payload))
    events = (_event(),)
    results = []
    for offset, data in delivery:
        results.append(assembler.add(SnapshotPage(identity, offset, data)))
        result = observe_pages(assembler, events, REVISION + 1, expected, PRIOR, reducer)
        if assembler.received_bytes < len(payload):
            yield assembler, result, results
    yield assembler, observe_pages(assembler, events, REVISION + 1, expected, PRIOR, reducer), results


def _failure_diagnostic(payload, delivery, expected, seed):
    def fails(candidate):
        identity = SnapshotIdentity(*SCOPE, REVISION)
        assembler = SnapshotPageAssembler(identity, len(payload), digest(payload))
        for offset, data in candidate:
            assembler.add(SnapshotPage(identity, offset, data))
            result = observe_pages(assembler, (_event(),), REVISION + 1,
                                   expected, PRIOR, reducer)
            if (assembler.received_bytes < len(payload)
                    and (result['status'] != 'incomplete' or result['visible'] != PRIOR)):
                return True
        final = observe_pages(assembler, (_event(),), REVISION + 1,
                              expected, PRIOR, reducer)
        return (assembler.received_bytes == len(payload)
                and (final['status'] != 'promoted' or final['visible'] != expected))

    ranges = tuple((offset, data) for offset, data in delivery)
    if fails(ranges):
        ranges = minimize_schedule(ranges, fails)
    return schedule_diagnostic(tuple((offset, offset + len(data))
                                     for offset, data in ranges), seed=seed)


class SnapshotPartitions(unittest.TestCase):
    def _exercise_schedule(self, payload, ranges, *, seed, overlap):
        expected, baseline = _unpaged(payload)
        self.assertEqual((baseline['status'], baseline['visible']), ('promoted', expected))
        delivery = _with_consistent_overlap(payload, ranges) if overlap else _pages_for_ranges(payload, ranges)
        random.Random(seed).shuffle(delivery)
        diagnostic = _failure_diagnostic(payload, delivery, expected, seed)
        final = None
        for assembler, result, _ in _observe_delivery(payload, delivery, expected):
            if assembler.received_bytes < len(payload):
                self.assertEqual(result['status'], 'incomplete', diagnostic)
                self.assertEqual(result['visible'], PRIOR, diagnostic)
            else:
                final = result
        self.assertIsNotNone(final, diagnostic)
        self.assertEqual((final['status'], final['visible']), ('promoted', expected), diagnostic)

    def test_exhaustive_small_partitions_match_unpaged_scalar(self):
        for length in range(1, 8):
            payload = bytes((index % 251) + 1 for index in range(length))
            for partition_index, ranges in enumerate(exhaustive_partitions(length)):
                for overlap in (False, True):
                    with self.subTest(length=length, partition=partition_index, overlap=overlap):
                        self._exercise_schedule(payload, ranges,
                                                seed=length * 1000 + partition_index,
                                                overlap=overlap)

    def test_seeded_bounded_large_partitions_are_repeatable_and_reordered(self):
        payload = bytes((index % 251) + 1 for index in range(257))
        first = tuple(seeded_partitions(len(payload), seed=20261229, count=24,
                                        max_pages=24))
        second = tuple(seeded_partitions(len(payload), seed=20261229, count=24,
                                         max_pages=24))
        self.assertEqual(first, second)
        self.assertTrue(all(len(ranges) <= 24 for ranges in first))
        for index, ranges in enumerate(first):
            with self.subTest(seed=20261229, schedule=index):
                self._exercise_schedule(payload, ranges, seed=20261229 + index,
                                        overlap=True)

    def test_conflicting_overlap_before_completion_keeps_candidate_hidden(self):
        payload = b'12345678'
        identity = SnapshotIdentity(*SCOPE, REVISION)
        assembler = SnapshotPageAssembler(identity, len(payload), digest(payload))
        expected = sum(payload) + sum(_event().payload.data)
        self.assertEqual(assembler.add(SnapshotPage(identity, 0, payload[:3])), 'accepted')
        conflict = b'X' + payload[3:5]
        self.assertEqual(assembler.add(SnapshotPage(identity, 2, conflict)), 'overlap_conflict')
        result = observe_pages(assembler, (_event(),), REVISION + 1, expected, PRIOR, reducer)
        self.assertEqual(result, {'evidenceClass': 'fixture', 'status': 'incomplete',
                                  'visible': PRIOR},
                         schedule_diagnostic(((0, 3), (2, 5)), seed='conflicting-overlap'))

    def test_same_sized_replacement_with_different_digest_is_not_promoted(self):
        original = b'12345678'
        replacement = b'12345679'
        self.assertEqual(len(original), len(replacement))
        identity = SnapshotIdentity(*SCOPE, REVISION)
        assembler = SnapshotPageAssembler(identity, len(original), digest(original))
        self.assertEqual(assembler.add(SnapshotPage(identity, 0, replacement)), 'accepted')
        expected = sum(original) + sum(_event().payload.data)
        result = observe_pages(assembler, (_event(),), REVISION + 1, expected, PRIOR, reducer)
        self.assertEqual(result, {'evidenceClass': 'fixture', 'status': 'digest_mismatch',
                                  'visible': PRIOR},
                         schedule_diagnostic(((0, len(replacement)),), seed='replacement'))

    def test_diagnostic_schedule_minimizer_keeps_reproducible_metadata_only(self):
        schedule = ((0, 2), (2, 4), (4, 6), (0, 2))
        minimal = minimize_schedule(schedule, lambda candidate: (0, 2) in candidate)
        self.assertEqual(minimal, ((0, 2),))
        diagnostic = schedule_diagnostic(minimal, seed=71)
        self.assertEqual(diagnostic, '{"pages":[{"length":2,"offset":0}],"seed":71}')
        self.assertNotIn('payload', diagnostic)
        self.assertNotIn('bytes', diagnostic)


if __name__ == '__main__':
    unittest.main()
