"""Synthetic protected policy inspection at each queued delivery boundary."""
import json
import unittest

from scripts.verification.t12_delivery_fixture import DeliveryFixture


def parts(label):
    """Build distinguishable synthetic policy.inspect response parts."""
    values = (
        {"kind": "pending-requests", "items": [f"{label}-request-1", f"{label}-request-2"]},
        {"kind": "grant-summaries", "items": [f"{label}-grant-1"]},
    )
    return tuple(json.dumps(value, sort_keys=True).encode() for value in values)


class InspectionReleaseTests(unittest.TestCase):
    def test_moderation_loss_after_first_part_fences_remaining_inspection(self):
        authority = {"observer": {"read": True, "moderate": True}}
        decisions = []

        def decide(item):
            decisions.append((item.scope, item.payload))
            current = authority["observer"]
            return current["read"] and current["moderate"]

        inspection = DeliveryFixture(capacity=4, decide=decide)
        pending, grants = parts("board-a")
        inspection.prepare(pending)
        inspection.prepare(grants)
        inspection.pause()

        self.assertEqual(inspection.step(), "handed-off")
        self.assertEqual(inspection.pending, 1)
        first_observation = inspection.observer.handoffs
        self.assertEqual(
            [(item.scope, item.payload) for item in first_observation],
            [(inspection.scope, pending)],
        )

        authority["observer"]["moderate"] = False
        self.assertEqual(inspection.step(), "denied")
        self.assertEqual(inspection.pending, 0)
        self.assertEqual(inspection.observer.handoffs, first_observation)
        self.assertEqual(inspection.step(), "empty")
        self.assertEqual(
            decisions,
            [(inspection.scope, pending), (inspection.scope, grants)],
        )
        # Losing policy.inspect authority leaves ordinary board read intact.
        self.assertTrue(authority["observer"]["read"])

    def test_ordinary_reader_and_unaffected_board_are_isolated(self):
        authority = {
            "moderator": {"read": True, "moderate": True},
            "ordinary": {"read": True, "moderate": False},
            "other-board": {"read": True, "moderate": True},
        }
        seen = []

        def decide(item):
            seen.append((item.scope, item.payload))
            current = authority[item.scope]
            return current["read"] and current["moderate"]

        moderator = DeliveryFixture(capacity=2, decide=decide)
        ordinary = DeliveryFixture(capacity=2, decide=decide)
        other_board = DeliveryFixture(capacity=2, decide=decide)
        authority = {
            moderator.scope: authority["moderator"],
            ordinary.scope: authority["ordinary"],
            other_board.scope: authority["other-board"],
        }
        self.assertEqual(len({moderator.scope, ordinary.scope, other_board.scope}), 3)

        for fixture, label in (
            (moderator, "board-a"),
            (ordinary, "board-a"),
            (other_board, "board-b"),
        ):
            for payload in parts(label):
                fixture.prepare(payload)
            fixture.pause()

        for fixture in (moderator, ordinary, other_board):
            expected = "denied" if fixture is ordinary else "handed-off"
            self.assertEqual(fixture.step(), expected)
            self.assertEqual(fixture.pending, 1)
        self.assertEqual(moderator.observer.handoffs[0].payload, parts("board-a")[0])
        self.assertEqual(ordinary.observer.handoffs, ())
        self.assertEqual(other_board.observer.handoffs[0].payload, parts("board-b")[0])

        authority[moderator.scope]["moderate"] = False
        self.assertEqual(moderator.step(), "denied")
        self.assertEqual(ordinary.step(), "denied")
        self.assertEqual(other_board.step(), "handed-off")
        self.assertEqual((moderator.pending, ordinary.pending, other_board.pending), (0, 0, 0))
        self.assertEqual(
            [item.payload for item in moderator.observer.handoffs],
            [parts("board-a")[0]],
        )
        self.assertEqual(ordinary.observer.handoffs, ())
        self.assertEqual(
            [item.payload for item in other_board.observer.handoffs],
            list(parts("board-b")),
        )
        self.assertTrue(authority[moderator.scope]["read"])
        self.assertEqual(
            seen,
            [
                (moderator.scope, parts("board-a")[0]),
                (ordinary.scope, parts("board-a")[0]),
                (other_board.scope, parts("board-b")[0]),
                (moderator.scope, parts("board-a")[1]),
                (ordinary.scope, parts("board-a")[1]),
                (other_board.scope, parts("board-b")[1]),
            ],
        )

    def test_loss_before_first_part_denies_all_and_return_requires_fresh_inspection(self):
        authority = {"read": True, "moderate": True}
        fail_once = set()
        decisions = []

        def decide(item):
            decisions.append(item.payload)
            if item.payload in fail_once:
                fail_once.remove(item.payload)
                raise LookupError("policy dependency unavailable")
            return authority["read"] and authority["moderate"]

        inspection = DeliveryFixture(capacity=4, decide=decide)
        initial = parts("board-a")
        for payload in initial:
            inspection.prepare(payload)
        inspection.pause()

        authority["moderate"] = False
        self.assertEqual(inspection.step(), "denied")
        self.assertEqual(inspection.pending, 1)
        self.assertEqual(inspection.observer.handoffs, ())
        fail_once.add(initial[1])
        with self.assertRaisesRegex(LookupError, "policy dependency unavailable"):
            inspection.step()
        self.assertEqual(inspection.pending, 1)
        self.assertEqual(inspection.observer.handoffs, ())

        # The failed decision retains the item; a later denied decision consumes it.
        self.assertEqual(inspection.step(), "denied")
        self.assertEqual(inspection.pending, 0)
        self.assertEqual(inspection.observer.handoffs, ())

        authority["moderate"] = True
        refreshed = parts("board-a-refreshed")
        for payload in refreshed:
            inspection.prepare(payload)
        self.assertEqual(inspection.pending, 2)
        self.assertEqual(inspection.step(), "handed-off")
        self.assertEqual(inspection.pending, 1)
        self.assertEqual(inspection.step(), "handed-off")
        self.assertEqual(inspection.pending, 0)
        self.assertEqual(inspection.step(), "empty")
        self.assertEqual(
            [item.payload for item in inspection.observer.handoffs],
            list(refreshed),
        )
        self.assertEqual(
            decisions,
            [initial[0], initial[1], initial[1], *refreshed],
        )


if __name__ == "__main__":
    unittest.main()
