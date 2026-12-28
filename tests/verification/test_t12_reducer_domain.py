"""Scalar-domain observations for the offline fixture, not product recovery."""
import hashlib
import unittest

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot, observe


MIN = -(2**63)
MAX = 2**63 - 1
PRIOR = 2345
SCOPE = ('guild', 'board', 'lineage')


def fixture(numbers):
    def blob(number):
        data = str(number).encode('ascii')
        return Blob(data, len(data), hashlib.sha256(data).hexdigest())

    snapshot = Snapshot(*SCOPE, 10, blob(numbers[0]))
    events = tuple(Event(*SCOPE, 11 + index, blob(number))
                   for index, number in enumerate(numbers[1:]))
    return snapshot, events


class InstrumentedReducer:
    def __init__(self, override_at=None, override=None):
        self.calls = []
        self.override_at = override_at
        self.override = override

    def __call__(self, value, data):
        self.calls.append((value, data))
        if len(self.calls) - 1 == self.override_at:
            if isinstance(self.override, Exception):
                raise self.override
            return self.override
        number = int(data)
        return number if value is None else value + number


def expected_calls(numbers):
    calls = []
    value = None
    for number in numbers:
        calls.append((value, str(number).encode('ascii')))
        value = number if value is None else value + number
    return calls


class ReducerDomain(unittest.TestCase):
    def run_observation(self, numbers, expected, reducer):
        snapshot, events = fixture(numbers)
        return observe(snapshot, events, 10 + len(events), expected, PRIOR, reducer)

    def assert_result(self, actual, status, visible):
        self.assertEqual(actual, {'evidenceClass': 'fixture', 'status': status,
                                  'visible': visible})

    def test_endpoints_at_snapshot_middle_and_final_promote(self):
        for endpoint, inward in ((MIN, 1), (MAX, -1)):
            for position in range(3):
                # Move inward after reaching the endpoint, if a tail remains.
                numbers = ([endpoint + inward] + [0] * (position - 1) + [-inward]
                           if position else [endpoint])
                numbers += [inward] * (2 - position)
                final = endpoint + inward * (2 - position)
                with self.subTest(endpoint=endpoint, position=position):
                    reducer = InstrumentedReducer()
                    self.assert_result(self.run_observation(numbers, final, reducer),
                                       'promoted', final)
                    self.assertEqual(reducer.calls, expected_calls(numbers))
                    reached = numbers[0] if position == 0 else sum(numbers[:position + 1])
                    self.assertEqual(reached, endpoint)

    def test_overflow_stops_before_compensating_event(self):
        for endpoint, outward in ((MIN, -1), (MAX, 1)):
            for position in range(3):
                numbers = ([endpoint + outward] if position == 0 else
                           [endpoint] + [0] * (position - 1) + [outward])
                numbers += [-outward]
                with self.subTest(endpoint=endpoint, position=position):
                    reducer = InstrumentedReducer()
                    self.assert_result(self.run_observation(numbers, endpoint, reducer),
                                       'reducer_failed', PRIOR)
                    self.assertEqual(reducer.calls, expected_calls(numbers)[:position + 1])

    def test_booleans_are_not_scalar_results(self):
        numbers = [7, 2, -1]
        for position in range(3):
            for boolean in (False, True):
                with self.subTest(position=position, boolean=boolean):
                    reducer = InstrumentedReducer(position, boolean)
                    self.assert_result(self.run_observation(numbers, 8, reducer),
                                       'reducer_failed', PRIOR)
                    self.assertEqual(reducer.calls, expected_calls(numbers)[:position + 1])

    def test_exception_after_progress_and_independent_retry(self):
        numbers = [10, 5, -3, 1]
        failed = InstrumentedReducer(2, ValueError('synthetic failure'))
        self.assert_result(self.run_observation(numbers, 13, failed), 'reducer_failed', PRIOR)
        self.assertEqual(failed.calls, expected_calls(numbers)[:3])
        retry = InstrumentedReducer()
        self.assert_result(self.run_observation(numbers, 13, retry), 'promoted', 13)
        self.assertEqual(retry.calls, expected_calls(numbers))
        self.assertEqual(failed.calls, expected_calls(numbers)[:3])

    def test_out_of_range_expected_does_not_publish(self):
        numbers = [7, 2, -1]
        for expected in (MIN - 1, MAX + 1):
            with self.subTest(expected=expected):
                reducer = InstrumentedReducer()
                self.assert_result(self.run_observation(numbers, expected, reducer),
                                   'invalid_input', PRIOR)
                self.assertEqual(reducer.calls, expected_calls(numbers))


if __name__ == '__main__':
    unittest.main()
