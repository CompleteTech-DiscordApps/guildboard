"""Three-lineage receipt reuse in the abstract schedule model, not SQL recovery."""
import importlib.util
from dataclasses import replace
from pathlib import Path
import sys
import unittest


path = Path(__file__).resolve().parents[2] / "scripts/research/t12-schedule-experiment.py"
spec = importlib.util.spec_from_file_location("t12_schedule_lineage_reuse", path)
schedule = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = schedule
spec.loader.exec_module(schedule)


class LineageReuseTest(unittest.TestCase):
    def test_two_restores_retries_and_read_fence(self):
        model = schedule.Model()
        commands = []
        # Preserve the exact preconditions and payload of every original command.
        for lineage, value in enumerate(("first", "second", "third"), 1):
            if lineage > 1:
                model.restore()
                self.assertEqual(model.content, {})
            command = replace(model.prepare("alice", "shared"), value=value)
            commands.append(command)
            result = model.commit(command)
            self.assertEqual(result, ("accepted", lineage))
            # The first and third commits survive a lost acknowledgement.
            if lineage != 2:
                model = model.crash()
            else:
                model.ack(result)
                model = model.crash()
            self.assertEqual(model.content, {"object": value})

        other = replace(model.prepare("bob", "shared"), value="fourth")
        commands.append(other)
        result = model.commit(other)
        self.assertEqual(result, ("accepted", 4))
        model = model.crash()
        model.ack(result)

        expected_keys = [
            ("guild-a", "board-a", 1, "alice", "shared"),
            ("guild-a", "board-a", 2, "alice", "shared"),
            ("guild-a", "board-a", 3, "alice", "shared"),
            ("guild-a", "board-a", 3, "bob", "shared"),
        ]
        self.assertEqual([c.key for c in commands], expected_keys)
        self.assertEqual([e["key"] for e in model.events], expected_keys)
        self.assertEqual([e["revision"] for e in model.events], [1, 2, 3, 4])
        self.assertEqual([e["digest"] for e in model.events], [c.digest for c in commands])
        self.assertEqual(model.acked, {2, 4})
        stable = model.durable()
        # Reverse and mixed order exercise both historical and current receipts.
        for order in ((3, 2, 1, 0), (1, 3, 0, 2)):
            for index in order:
                with self.subTest(order=order, index=index):
                    receipt = model.commit(commands[index])
                    self.assertEqual(receipt, ("receipt", index + 1))
                    self.assertEqual(model.durable(), stable)
                    self.assertEqual(model.content, {"object": "fourth"})
                    model.ack(receipt)
            model = model.crash()
            self.assertEqual(model.acked, {1, 2, 3, 4})
            self.assertEqual(model.durable(), stable)

        for command in commands:
            with self.subTest(conflict=command.key):
                before = model.durable()
                self.assertEqual(model.commit(replace(command, value="changed")),
                                 ("digest-conflict", None))
                self.assertEqual(model.durable(), before)
                self.assertEqual(model.acked, {1, 2, 3, 4})
        unknown = replace(commands[0], operation="unknown")
        before = model.durable()
        self.assertEqual(model.commit(unknown), ("lineage-denied", None))
        self.assertEqual(model.durable(), before)

        model.can_read = False
        # Both receipt and conflict existence, as well as old-lineage status,
        # are hidden when read authorization is removed.
        for command in commands + [replace(c, value="changed") for c in commands] + [unknown]:
            with self.subTest(read_denied=command.key, value=command.value):
                before = model.durable()
                self.assertEqual(model.commit(command), ("read-denied", None))
                self.assertEqual(model.durable(), before)
                self.assertEqual(model.acked, {1, 2, 3, 4})
        model.can_read = True
        self.assertEqual(model.durable(), stable)
        self.assertEqual([e["key"] for e in model.events], expected_keys)
        self.assertEqual(model.content, {"object": "fourth"})


if __name__ == "__main__":
    unittest.main()
