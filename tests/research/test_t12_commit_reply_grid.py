"""Two-writer commit/reply crash grid for the abstract T12 schedule model.

The model assumes its designated durable fields survive reconstruction. These
cases are not SQL transaction, process-crash, disk-flush, or network evidence.
External replies are held by the test driver separately from reconstructed
server state, so a lost reply can be reconciled using the original command.
"""
from dataclasses import replace
import importlib.util
from pathlib import Path
import sys
import unittest


path = (Path(__file__).resolve().parents[2] /
        "scripts/research/t12-schedule-experiment.py")
spec = importlib.util.spec_from_file_location("t12_commit_reply_grid_model", path)
schedule = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = schedule
spec.loader.exec_module(schedule)


class CommitReplyGridTest(unittest.TestCase):
    def assert_two_edits(self, model, commands, external_replies):
        expected_keys = [
            ("guild-a", "board-a", 1, "alice", "edit-a"),
            ("guild-a", "board-a", 1, "bob", "edit-b"),
        ]
        self.assertEqual([command.key for command in commands], expected_keys)
        self.assertEqual([event["key"] for event in model.events], expected_keys)
        self.assertEqual([event["revision"] for event in model.events], [1, 2])
        self.assertEqual([event["digest"] for event in model.events],
                         [command.digest for command in commands])
        self.assertEqual(model.content, {"object": "accepted-by-bob"})
        self.assertEqual(model.revision, 2)
        # Replies live with the external driver and need not equal model.acked.
        self.assertEqual(external_replies, [1, 2])

    def test_two_writers_across_interruption_grid(self):
        for interruption in ("before-commit", "commit-before-reply",
                             "after-ack", "reconciliation-crash"):
            with self.subTest(interruption=interruption):
                model = schedule.Model()
                first = replace(model.prepare("alice", "edit-a"),
                                value="accepted-by-alice")
                if interruption == "before-commit":
                    model = model.crash()  # prepared, not committed or acknowledged
                    self.assertEqual((model.revision, model.events, model.content),
                                     (0, [], {}))
                    first_result = model.commit(first)
                    self.assertEqual(first_result, ("accepted", 1))
                else:
                    first_result = model.commit(first)
                    self.assertEqual(first_result, ("accepted", 1))
                    if interruption == "after-ack":
                        model.ack(first_result)
                # Preserve only the observed external reply when the schedule
                # has one; the server reconstruction is independent.
                external_replies = [1] if interruption == "after-ack" else []
                if interruption == "before-commit":
                    model.ack(first_result)
                    external_replies.append(1)
                model = model.crash()
                self.assertEqual(model.revision, 1)
                self.assertEqual(model.events[0]["key"], first.key)
                self.assertEqual(model.content, {"object": "accepted-by-alice"})

                if interruption in ("commit-before-reply", "reconciliation-crash"):
                    self.assertEqual(first_result, ("accepted", 1))
                    old_retry = model.commit(first)
                    self.assertEqual(old_retry, ("receipt", 1))
                    if interruption == "reconciliation-crash":
                        # A second crash happens after reconciliation observes
                        # the receipt but before its reply is acknowledged.
                        model = model.crash()
                        self.assertEqual(model.commit(first), ("receipt", 1))
                    model.ack(old_retry)
                    external_replies.append(1)
                    model = model.crash()

                second = replace(model.prepare("bob", "edit-b"),
                                 value="accepted-by-bob")
                second_result = model.commit(second)
                self.assertEqual(second_result, ("accepted", 2))
                if interruption == "after-ack":
                    model.ack(second_result)
                    external_replies.append(2)
                    model = model.crash()
                elif interruption == "commit-before-reply":
                    model = model.crash()
                    self.assertEqual(model.commit(second), ("receipt", 2))
                    model.ack(("receipt", 2))
                    external_replies.append(2)
                    model = model.crash()
                elif interruption == "reconciliation-crash":
                    model = model.crash()
                    retry = model.commit(second)
                    self.assertEqual(retry, ("receipt", 2))
                    model = model.crash()
                    self.assertEqual(model.commit(second), ("receipt", 2))
                    model.ack(retry)
                    external_replies.append(2)
                    model = model.crash()
                else:
                    model.ack(second_result)
                    external_replies.append(2)
                    model = model.crash()

                self.assert_two_edits(model, [first, second], external_replies)
                # An old retry after the second writer's edit returns the
                # original identity and cannot replace the accepted value.
                before = model.durable()
                self.assertEqual(model.commit(first), ("receipt", 1))
                altered = replace(first, value="changed-with-same-key")
                self.assertEqual(altered.key, first.key)
                self.assertEqual(model.commit(altered), ("digest-conflict", None))
                self.assertEqual(model.durable(), before)
                self.assertEqual(model.content, {"object": "accepted-by-bob"})

    def test_split_commit_defect_is_detected(self):
        model = schedule.Model(defect="split-commit")
        command = model.prepare("alice", "split")
        with self.assertRaisesRegex(schedule.InvariantViolation, "revision/event gap"):
            model.commit(command)


if __name__ == "__main__":
    unittest.main()
