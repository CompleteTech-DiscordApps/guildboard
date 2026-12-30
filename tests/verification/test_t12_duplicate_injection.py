"""Focused tests for deterministic lazy duplicate delivery injection."""

import json
import unittest
from pathlib import Path

from scripts.verification.t12_duplicate_injection import (
    DUPLICATE_SPACING,
    Delivery,
    inject_duplicates,
)
from scripts.verification.t12_offered_schedule import offered_schedule


class DuplicateInjectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        matrix_path = (
            Path(__file__).resolve().parents[2]
            / "docs/research/t12-validation-matrix.json"
        )
        cls.profiles = json.loads(
            matrix_path.read_text(encoding="utf-8")
        )["load_profiles"]

    def test_registered_profiles_keep_new_work_totals_separate_from_deliveries(self):
        for profile in self.profiles:
            with self.subTest(profile=profile["id"]):
                expected = (
                    profile["guilds"]
                    * profile["boards_per_guild"]
                    * profile["editors_per_board"]
                    * profile["operations_per_editor_second"]
                    * profile["duration_seconds"]
                )
                deliveries = list(inject_duplicates(offered_schedule(profile["id"])))
                originals = [delivery for delivery in deliveries if delivery.attempt == 1]
                duplicates = [delivery for delivery in deliveries if delivery.attempt == 2]

                self.assertEqual(len(originals), expected)
                self.assertEqual(len(duplicates), expected // DUPLICATE_SPACING)
                self.assertEqual(len(deliveries), expected + expected // DUPLICATE_SPACING)
                self.assertEqual(
                    [delivery.command.sequence for delivery in originals], list(range(expected))
                )
                self.assertEqual(
                    [delivery.command.sequence for delivery in duplicates],
                    list(range(DUPLICATE_SPACING - 1, expected, DUPLICATE_SPACING)),
                )

    def test_incomplete_groups_zero_input_and_spacing_boundaries(self):
        command = next(offered_schedule("small"))
        cases = ((0, 0), (1, 0), (19, 0), (20, 1), (21, 1), (39, 1), (40, 2))
        for count, expected_duplicates in cases:
            with self.subTest(count=count):
                deliveries = list(inject_duplicates([command] * count))
                self.assertEqual(sum(d.attempt == 1 for d in deliveries), count)
                self.assertEqual(sum(d.attempt == 2 for d in deliveries), expected_duplicates)
        self.assertEqual(list(inject_duplicates(iter(()))), [])

    def test_duplicate_is_a_distinct_copy_with_same_logical_identity_and_contents(self):
        commands = list(offered_schedule("small"))[:20]
        deliveries = list(inject_duplicates(commands))
        original = deliveries[-2]
        duplicate = deliveries[-1]

        self.assertIsInstance(original, Delivery)
        self.assertEqual(original.attempt, 1)
        self.assertEqual(duplicate.attempt, 2)
        self.assertEqual(original.command, duplicate.command)
        self.assertIsNot(original.command, duplicate.command)
        self.assertEqual(commands[-1].sequence, duplicate.command.sequence)
        self.assertEqual(commands[-1], original.command)

    def test_original_stream_can_be_regenerated_unchanged(self):
        first = list(offered_schedule("small"))
        list(inject_duplicates(iter(first)))
        second = list(offered_schedule("small"))
        self.assertEqual(first, second)

    def test_source_is_not_drained_eagerly_and_cancellation_stops_consumption(self):
        consumed = []

        def source():
            for command in offered_schedule("small"):
                consumed.append(command.sequence)
                yield command

        deliveries = inject_duplicates(source())
        self.assertEqual(consumed, [])
        first = next(deliveries)
        self.assertEqual(first.command.sequence, 0)
        self.assertEqual(consumed, [0])
        deliveries.close()
        self.assertEqual(consumed, [0])

    def test_invalid_spacing_is_rejected_without_reading_source(self):
        consumed = []

        def source():
            consumed.append("read")
            yield next(offered_schedule("small"))

        for spacing in (0, -1, True, 1.5):
            with self.subTest(spacing=spacing):
                with self.assertRaisesRegex(ValueError, "positive integer"):
                    inject_duplicates(source(), spacing=spacing)
        self.assertEqual(consumed, [])


if __name__ == "__main__":
    unittest.main()
