"""Replay every cut of one synthetic scalar history through the snapshot fixture."""
import hashlib
import unittest

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe


def blob(data):
    return Blob(data, len(data), hashlib.sha256(data).hexdigest())


def reducer(value, data):
    fields = data.decode('ascii').split(',')
    if value is None:
        if len(fields) != 1:
            raise ValueError('snapshot must contain one scalar')
        return int(fields[0])
    if len(fields) != 2:
        raise ValueError('event must contain multiplier and offset')
    multiplier, offset = map(int, fields)
    return multiplier * value + offset


class ReplayCutEquivalence(unittest.TestCase):
    event_budget = 128
    initial_value = 3
    prior_visible = 918273

    def setUp(self):
        self.scope = ('guild', 'board', 'lineage')
        self.transforms = [(1, -3), (-1, 0)]
        self.transforms.extend(
            (-1 if revision % 2 else 1, (revision * 7) % 9 - 4)
            for revision in range(3, self.event_budget + 1)
        )
        self.states = self.expected_states()
        self.events = tuple(
            Event(*self.scope, revision, blob(f'{multiplier},{offset}'.encode('ascii')))
            for revision, (multiplier, offset) in enumerate(self.transforms, 1)
        )

    def expected_states(self):
        """Calculate the oracle from the history's closed-form prefix transforms."""
        states = {0: self.initial_value}
        prefix_multiplier, prefix_offset = 1, 0
        for revision, (multiplier, offset) in enumerate(self.transforms, 1):
            # Compose the prefix as one affine function, then apply it once to
            # the initial scalar. Replay instead applies each event in sequence.
            prefix_multiplier = multiplier * prefix_multiplier
            prefix_offset = multiplier * prefix_offset + offset
            states[revision] = (prefix_multiplier * self.initial_value
                                + prefix_offset)
        return states

    def snapshot(self, revision, value=None):
        if value is None:
            value = self.states[revision]
        return Snapshot(*self.scope, revision, blob(str(value).encode('ascii')))

    def tail(self, cut):
        return self.events[cut:]

    def run_observation(self, snapshot, events, *, expected=None):
        return observe(snapshot, events, self.event_budget,
                       self.states[self.event_budget] if expected is None else expected,
                       self.prior_visible, reducer)

    def assert_fixture_result(self, result, status, visible):
        self.assertEqual(result, {'status': status, 'visible': visible,
                                  'evidenceClass': 'fixture'})

    def test_every_snapshot_cut_replays_to_independent_final_state(self):
        self.assertEqual(len(self.events), self.event_budget)
        self.assertEqual(self.states[2], 0)
        for cut in range(self.event_budget + 1):
            with self.subTest(snapshot_cut=cut):
                tail = self.tail(cut)
                self.assertEqual(len(tail), self.event_budget - cut)
                self.assertEqual(self.states[cut], self.expected_states()[cut])
                self.assertEqual(tuple(event.revision for event in tail),
                                 tuple(range(cut + 1, self.event_budget + 1)))
                result = self.run_observation(self.snapshot(cut), tail)
                self.assert_fixture_result(result, 'promoted',
                                           self.states[self.event_budget])

        # The event budget is inclusive, and its last possible cut has no tail.
        budget_result = self.run_observation(self.snapshot(0), self.events)
        empty_tail_result = self.run_observation(self.snapshot(self.event_budget), ())
        self.assertEqual(len(self.events), self.event_budget)
        self.assert_fixture_result(budget_result, 'promoted', self.states[self.event_budget])
        self.assert_fixture_result(empty_tail_result, 'promoted', self.states[self.event_budget])

    def test_duplicate_and_reordered_tail_would_change_scalar_projection(self):
        cut = 9
        valid_tail = self.tail(cut)[:6]
        snapshot = self.snapshot(cut)
        expected = self.states[cut + len(valid_tail)]

        duplicated = (valid_tail[0], *valid_tail)
        duplicated_projection = self.states[cut]
        for event in duplicated:
            duplicated_projection = reducer(duplicated_projection, event.payload.data)
        self.assertNotEqual(duplicated_projection, expected)
        self.assert_fixture_result(
            observe(snapshot, duplicated, cut + len(valid_tail), expected,
                    self.prior_visible, reducer),
            'invalid_tail', self.prior_visible)

        reordered = valid_tail[::-1]
        reordered_projection = self.states[cut]
        for event in reordered:
            reordered_projection = reducer(reordered_projection, event.payload.data)
        self.assertNotEqual(reordered_projection, expected)
        self.assert_fixture_result(
            observe(snapshot, reordered, cut + len(valid_tail), expected,
                    self.prior_visible, reducer),
            'invalid_tail', self.prior_visible)

    def test_stale_snapshot_value_mismatch_preserves_visible_state_and_clean_retry_passes(self):
        cut = 37
        stale = self.snapshot(cut, value=self.states[cut - 1])
        self.assertEqual(stale.payload.length, len(str(self.states[cut - 1]).encode('ascii')))
        self.assertEqual(stale.payload.digest,
                         hashlib.sha256(stale.payload.data).hexdigest())

        failed = self.run_observation(stale, self.tail(cut))
        self.assert_fixture_result(failed, 'digest_mismatch', self.prior_visible)

        clean = self.run_observation(self.snapshot(cut), self.tail(cut))
        self.assert_fixture_result(clean, 'promoted', self.states[self.event_budget])


if __name__ == '__main__':
    unittest.main()
