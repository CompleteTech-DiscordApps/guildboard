"""Interrupted restart sweeps for the offline snapshot scalar fixture only."""
import hashlib
import unittest

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe


SCOPE = ('guild', 'board', 'lineage')
PRIOR = 91
BASE = 17
MODULUS = 2**63
MAX_EVENTS = 128


def blob(data):
    return Blob(data, len(data), hashlib.sha256(data).hexdigest())


def fixture(tail):
    snapshot = Snapshot(*SCOPE, 20, blob(b'2'))
    events = tuple(Event(*SCOPE, 21 + index, blob(str(number).encode('ascii')))
                   for index, number in enumerate(tail))
    return snapshot, events


def expected_progression(snapshot, events):
    """Compute the expected scalar independently as a weighted ordered sum."""
    digits = (int(snapshot.payload.data), *(int(event.payload.data) for event in events))
    count = len(digits)
    return sum(digit * pow(BASE, count - index - 1, MODULUS)
               for index, digit in enumerate(digits)) % MODULUS


class RecordingReducer:
    def __init__(self):
        self.calls = []

    def __call__(self, value, data):
        self.calls.append((value, data))
        digit = int(data.decode('ascii'))
        return digit if value is None else (value * BASE + digit) % MODULUS


class SnapshotInterruptions(unittest.TestCase):
    def assert_observation(self, actual, status, visible):
        self.assertEqual(actual, {'evidenceClass': 'fixture', 'status': status,
                                  'visible': visible})

    def run_observation(self, snapshot, events, expected, reducer, *, interrupt_after=None,
                        max_events=MAX_EVENTS):
        return observe(snapshot, events, snapshot.revision + len(events), expected,
                       PRIOR, reducer, max_events=max_events,
                       interrupt_after=interrupt_after)

    def assert_interrupted_then_restarted(self, tail, *, max_events=MAX_EVENTS):
        snapshot, events = fixture(tail)
        expected = expected_progression(snapshot, events)
        all_inputs = ((None, snapshot.payload.data), *((None, event.payload.data)
                                                       for event in events))

        uninterrupted = RecordingReducer()
        self.assert_observation(self.run_observation(snapshot, events, expected, uninterrupted,
                                                     max_events=max_events),
                                'promoted', expected)
        self.assertEqual(len(uninterrupted.calls), len(all_inputs))
        self.assertEqual(tuple(data for _, data in uninterrupted.calls),
                         tuple(data for _, data in all_inputs))

        for interruption in range(len(all_inputs) + 1):
            with self.subTest(tail_length=len(tail), interruption=interruption):
                stopped = RecordingReducer()
                self.assert_observation(
                    self.run_observation(snapshot, events, expected, stopped,
                                         interrupt_after=interruption,
                                         max_events=max_events),
                    'interrupted', PRIOR)
                self.assertEqual(len(stopped.calls), interruption)
                self.assertEqual(tuple(data for _, data in stopped.calls),
                                 tuple(data for _, data in all_inputs[:interruption]))

                restarted = RecordingReducer()
                self.assert_observation(
                    self.run_observation(snapshot, events, expected, restarted,
                                         max_events=max_events),
                    'promoted', expected)
                self.assertEqual(restarted.calls, uninterrupted.calls)

    def test_restart_at_every_reducer_boundary_with_ordered_scalar(self):
        # The weighted positional expectation changes when event order changes.
        tail = (3, 1, 4, 1, 5, 9)
        snapshot, events = fixture(tail)
        _, reversed_events = fixture(tuple(reversed(tail)))
        self.assertNotEqual(expected_progression(snapshot, events),
                            expected_progression(snapshot, reversed_events))
        self.assert_interrupted_then_restarted(tail)

    def test_empty_tail_sweeps_snapshot_and_pre_promotion_boundaries(self):
        self.assert_interrupted_then_restarted(())

    def test_tail_at_configured_event_bound(self):
        tail = tuple((index * 7 + 3) % 10 for index in range(MAX_EVENTS))
        self.assert_interrupted_then_restarted(tail, max_events=MAX_EVENTS)

    def test_repeated_interruption_at_same_position_restarts_from_original_inputs(self):
        snapshot, events = fixture((8, 2, 7, 1, 8))
        expected = expected_progression(snapshot, events)
        interrupted_calls = []
        for _ in range(3):
            reducer = RecordingReducer()
            self.assert_observation(
                self.run_observation(snapshot, events, expected, reducer, interrupt_after=3),
                'interrupted', PRIOR)
            self.assertEqual(len(reducer.calls), 3)
            interrupted_calls.append(reducer.calls)
        self.assertTrue(all(calls == interrupted_calls[0] for calls in interrupted_calls))

        restarted = RecordingReducer()
        self.assert_observation(self.run_observation(snapshot, events, expected, restarted),
                                'promoted', expected)
        self.assertEqual(len(restarted.calls), len(events) + 1)

    def test_wrong_final_expectation_after_restart_keeps_prior_visible(self):
        snapshot, events = fixture((6, 2, 6, 4, 3))
        expected = expected_progression(snapshot, events)

        interrupted = RecordingReducer()
        self.assert_observation(
            self.run_observation(snapshot, events, expected, interrupted, interrupt_after=2),
            'interrupted', PRIOR)

        successful_restart = RecordingReducer()
        self.assert_observation(
            self.run_observation(snapshot, events, expected, successful_restart),
            'promoted', expected)

        wrong_expectation = RecordingReducer()
        self.assert_observation(
            self.run_observation(snapshot, events, expected + 1, wrong_expectation),
            'digest_mismatch', PRIOR)
        self.assertEqual(wrong_expectation.calls, successful_restart.calls)


if __name__ == '__main__':
    unittest.main()
