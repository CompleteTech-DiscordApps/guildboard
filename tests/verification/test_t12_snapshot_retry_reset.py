"""Offline snapshot retries against independent full-history projections."""
from dataclasses import replace
from hashlib import sha256
import unittest
from unittest.mock import patch

from scripts.verification.t12_snapshot_observations import Blob, Event, Snapshot
from scripts.verification.t12_snapshot_retry_reset import MAX_ATTEMPTS, Attempt, run_retries


SCOPE = ('guild', 'board', 'original')
RESTORED = ('guild', 'board', 'restored')
PRIOR = -91
HISTORY = b'3141592'
OTHER = b'8270364'
TARGET = len(HISTORY) - 1


def blob(data):
    return Blob(data, len(data), sha256(data).hexdigest())


def at_cut(cut, *, scope=SCOPE, history=HISTORY, **options):
    snapshot = Snapshot(*scope, cut, blob(history[:cut + 1]))
    events = tuple(Event(*scope, rev, blob(history[rev:rev + 1]))
                   for rev in range(cut + 1, len(history)))
    return Attempt(snapshot, events, **options)


def full_replay(history):
    """Project every prefix from revision zero without using the scalar reducer."""
    return tuple(int(history[:end]) for end in range(1, len(history) + 1))


def expected_calls(history, cut):
    states = full_replay(history)
    return ((None, str(states[cut]).encode('ascii')),
            *((states[rev - 1], history[rev:rev + 1])
              for rev in range(cut + 1, len(states))))


class SnapshotRetryReset(unittest.TestCase):
    def retries(self, *attempts, scope=SCOPE, history=HISTORY):
        return run_retries(attempts, scope=scope, target=len(history) - 1,
                           expected=full_replay(history)[-1], prior=PRIOR)

    def check(self, actual, status, visible, calls=()):
        self.assertEqual(actual, {'evidenceClass': 'fixture', 'status': status,
                                  'visible': visible, 'calls': calls})

    def test_interruption_bad_bytes_then_fresh_cut(self):
        second = at_cut(4)
        last = second.events[-1]
        # Keep the declared length and digest while changing the final byte.
        damaged = replace(last, payload=replace(last.payload, data=b'8'))
        second = replace(second, events=(*second.events[:-1], damaged))
        for cut in (0, 1, 3, 5):
            with self.subTest(cut=cut):
                stopped, rejected, complete = self.retries(
                    at_cut(2, interrupt_after=3), second, at_cut(cut))
                self.check(stopped, 'interrupted', PRIOR, expected_calls(HISTORY, 2)[:3])
                self.check(rejected, 'invalid_bytes', PRIOR)
                self.check(complete, 'promoted', full_replay(HISTORY)[-1],
                           expected_calls(HISTORY, cut))

    def test_reused_revisions_require_the_current_lineage(self):
        old = at_cut(2)
        fresh = at_cut(2, scope=RESTORED, history=OTHER)
        mixed = replace(fresh, events=(*fresh.events[:-1], old.events[-1]))
        stopped, stale, crossed, complete = self.retries(
            replace(fresh, interrupt_after=2), old, mixed, fresh,
            scope=RESTORED, history=OTHER)
        self.check(stopped, 'interrupted', PRIOR, expected_calls(OTHER, 2)[:2])
        self.check(stale, 'scope_mismatch', PRIOR)
        self.check(crossed, 'scope_mismatch', PRIOR)
        self.check(complete, 'promoted', full_replay(OTHER)[-1], expected_calls(OTHER, 2))

    def test_retry_at_target_after_interruption_before_promotion(self):
        calls = expected_calls(HISTORY, 1)
        stopped, complete = self.retries(at_cut(1, interrupt_after=len(calls)), at_cut(TARGET))
        self.check(stopped, 'interrupted', PRIOR, calls)
        self.check(complete, 'promoted', full_replay(HISTORY)[-1],
                   expected_calls(HISTORY, TARGET))

    def test_byte_budget_resets_and_only_promoted_state_survives(self):
        size = len(HISTORY)
        short, exact, failed, stopped = self.retries(
            at_cut(3, max_bytes=size - 1), at_cut(3, max_bytes=size),
            at_cut(0, max_bytes=size - 1), at_cut(1, interrupt_after=2))
        expected = full_replay(HISTORY)[-1]
        self.check(short, 'invalid_input', PRIOR)
        self.check(exact, 'promoted', expected, expected_calls(HISTORY, 3))
        self.check(failed, 'invalid_input', expected)
        self.check(stopped, 'interrupted', expected, expected_calls(HISTORY, 1)[:2])

    def test_reordered_digits_with_consistent_bytes_fail_full_replay(self):
        swapped = HISTORY[:-2] + HISTORY[-2:][::-1]
        wrong, complete = self.retries(at_cut(2, history=swapped), at_cut(2))
        self.check(wrong, 'digest_mismatch', PRIOR, expected_calls(swapped, 2))
        self.check(complete, 'promoted', full_replay(HISTORY)[-1],
                   expected_calls(HISTORY, 2))

    def test_invalid_scalar_input_stops_reduction_before_retry(self):
        for damaged, calls in (
            (b'x141592', ((None, b'x1'),)),
            (b'314x592', ((None, b'31'), (31, b'4'), (314, b'x'))),
        ):
            with self.subTest(damaged=damaged):
                failed, complete = self.retries(at_cut(1, history=damaged), at_cut(3))
                self.check(failed, 'reducer_failed', PRIOR, calls)
                self.check(complete, 'promoted', full_replay(HISTORY)[-1],
                           expected_calls(HISTORY, 3))

    def test_missing_scope_cannot_default_to_the_supplied_snapshot(self):
        with self.assertRaises(ValueError):
            self.retries(at_cut(2, scope=RESTORED), scope=None)

    def test_attempt_bound_is_checked_before_any_observation(self):
        attempt = at_cut(0, interrupt_after=0)
        results = self.retries(*((attempt,) * MAX_ATTEMPTS))
        self.assertEqual(len(results), MAX_ATTEMPTS)
        for result in results:
            self.check(result, 'interrupted', PRIOR)
        with patch('scripts.verification.t12_snapshot_retry_reset.observe') as observer:
            for plan in ((), (attempt,) * (MAX_ATTEMPTS + 1), (attempt, None), iter([attempt])):
                with self.assertRaises(ValueError):
                    run_retries(plan, scope=SCOPE, target=TARGET,
                                expected=full_replay(HISTORY)[-1], prior=PRIOR)
            observer.assert_not_called()


if __name__ == '__main__':
    unittest.main()
