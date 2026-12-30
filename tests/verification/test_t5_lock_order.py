"""Synthetic trace checks for GB-T5.S1 §3 lock ordering."""

import unittest

from scripts.verification.t5_lock_order import Attempt, Observation, Resource, check_trace


def capacity(guild=b"g-one"):
    return Resource("guild_capacity", guild)


def board(guild=b"g-one", board_id=b"b-one"):
    return Resource("board_policy", guild + b"/" + board_id)


def obj(key):
    return Resource("object", key)


def event(position, attempt, action, resource=None):
    return Observation(position, attempt, action, resource)


class LockOrderTests(unittest.TestCase):
    def test_interleaved_boards_in_one_guild_are_independent(self):
        first, second = board(board_id=b"b-a"), board(board_id=b"b-b")
        attempts = [Attempt(10, (first,)), Attempt(20, (second,))]
        observations = [
            event(1, 10, "acquire", first),
            event(2, 20, "acquire", second),
            event(3, 10, "commit"),
            event(4, 20, "commit"),
        ]
        self.assertEqual(check_trace(attempts, observations), [])

    def test_capacity_precedes_board_and_objects_follow_canonical_key_order(self):
        cap, fence = capacity(), board()
        earlier, later = obj(b"object/a"), obj(b"object/z")
        needs = (cap, fence, earlier, later)
        good = [event(i, 1, "acquire", lock) for i, lock in enumerate(needs, 1)]
        good.append(event(5, 1, "commit"))
        self.assertEqual(check_trace([Attempt(1, needs)], good), [])

        bad = [event(1, 2, "acquire", cap), event(2, 2, "acquire", fence),
               event(3, 2, "acquire", later), event(4, 2, "acquire", earlier),
               event(5, 2, "commit")]
        self.assertEqual(
            [(item.position, item.reason) for item in check_trace([Attempt(2, needs)], bad)],
            [(4, "lock_order_inversion")],
        )

    def test_identical_board_id_in_separate_guilds_uses_distinct_keys(self):
        left, right = board(b"g-left", b"same"), board(b"g-right", b"same")
        attempts = [Attempt(1, (left,)), Attempt(2, (right,))]
        observations = [event(1, 1, "acquire", left), event(2, 2, "acquire", right),
                        event(3, 2, "commit"), event(4, 1, "commit")]
        self.assertEqual(check_trace(attempts, observations), [])

    def test_commit_requires_every_declared_lock_to_still_be_held(self):
        fence, dependent = board(), obj(b"object/x")
        attempts = [Attempt(1, (fence, dependent))]
        observations = [event(1, 1, "acquire", fence), event(2, 1, "acquire", dependent),
                        event(3, 1, "release", dependent), event(4, 1, "commit")]
        self.assertEqual(
            [(item.position, item.reason) for item in check_trace(attempts, observations)],
            [(4, "missing_commit_protection")],
        )

    def test_rolled_back_attempt_cannot_supply_retry_protection(self):
        fence = board()
        attempts = [Attempt(1, (fence,)), Attempt(5, (fence,), retry_of=1)]
        observations = [event(2, 1, "acquire", fence), event(3, 1, "rollback"),
                        event(6, 5, "commit")]
        self.assertEqual(
            [(item.position, item.reason) for item in check_trace(attempts, observations)],
            [(6, "rolled_back_lock_reuse")],
        )

    def test_serialization_retry_with_fresh_checks_passes(self):
        cap, fence, dependent = capacity(), board(), obj(b"object/x")
        needs = (cap, fence, dependent)
        attempts = [Attempt(1, needs), Attempt(5, needs, retry_of=1)]
        observations = [
            event(2, 1, "acquire", cap), event(3, 1, "acquire", fence),
            event(4, 1, "rollback"),
            event(6, 5, "acquire", cap), event(7, 5, "acquire", fence),
            event(8, 5, "acquire", dependent), event(9, 5, "commit"),
        ]
        self.assertEqual(check_trace(attempts, observations), [])

    def test_retry_cannot_begin_while_predecessor_still_holds_locks(self):
        fence = board()
        attempts = [Attempt(1, (fence,)), Attempt(5, (fence,), retry_of=1)]
        observations = [
            event(2, 1, "acquire", fence),
            event(3, 5, "acquire", fence),
            event(4, 5, "commit"),
            event(6, 1, "rollback"),
        ]
        self.assertEqual(
            [(item.position, item.reason) for item in check_trace(attempts, observations)],
            [(3, "retry_before_rollback")],
        )

    def test_retry_cannot_begin_after_predecessor_commits(self):
        fence = board()
        attempts = [Attempt(1, (fence,)), Attempt(5, (fence,), retry_of=1)]
        observations = [
            event(2, 1, "acquire", fence),
            event(3, 1, "commit"),
            event(4, 5, "acquire", fence),
            event(5, 5, "commit"),
        ]
        self.assertEqual(
            [(item.position, item.reason) for item in check_trace(attempts, observations)],
            [(4, "retry_before_rollback")],
        )

    def test_invalid_observation_positions_return_sorted_findings(self):
        invalid_attempt = Attempt(1, ())
        cases = (
            [event(-1, 1, "commit")],
            [event(2, 1, "commit"), event(2, 1, "rollback")],
        )
        for observations in cases:
            with self.subTest(observations=observations):
                findings = check_trace([invalid_attempt], observations)
                self.assertEqual(len(findings), 2)
                self.assertTrue(all(item.reason == "invalid_trace" for item in findings))


if __name__ == "__main__":
    unittest.main()
