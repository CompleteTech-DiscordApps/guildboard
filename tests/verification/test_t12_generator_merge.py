"""Focused tests for lazy T12 registered-schedule shard reconciliation."""

from dataclasses import replace
import unittest

from scripts.verification.t12_generator_merge import merge_generator_streams
from scripts.verification.t12_offered_schedule import offered_schedule


class GeneratorMergeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.small = list(offered_schedule("small"))

    def test_round_robin_and_uneven_partitions_cover_schedule_once(self):
        for workers in (2, 3, 7):
            streams = [iter(self.small[index::workers]) for index in range(workers)]
            with self.subTest(workers=workers):
                result = merge_generator_streams("small", streams)
                self.assertTrue(result["exactly_once"])
                self.assertEqual(result["received_count"], len(self.small))
                self.assertEqual(result["missing_count"], 0)
                self.assertEqual(result["repeated_count"], 0)
                self.assertEqual(result["divergent_count"], 0)

        uneven = [self.small[:3], self.small[3:19], self.small[19:]]
        self.assertTrue(merge_generator_streams("small", uneven)["exactly_once"])

    def test_empty_workers_are_allowed(self):
        streams = [[], self.small[:], [], []]
        result = merge_generator_streams("small", streams)
        self.assertTrue(result["exactly_once"])
        self.assertEqual(result["generator_count"], 4)

    def test_empty_collection_reports_missing_schedule_with_bounded_examples(self):
        result = merge_generator_streams("small", [[], []], example_limit=9)
        self.assertEqual(result["missing_count"], len(self.small))
        self.assertFalse(result["exactly_once"])
        self.assertEqual(result["sample_limit"], 2)
        self.assertEqual(len(result["examples"]["missing_sequences"]), 2)

    def test_duplicate_ownership_with_unchanged_total_volume_has_duplicate_and_gap(self):
        first = list(self.small[::2])
        second = list(self.small[1::2])
        # Replace sequence 1199 with another ownership of 1197, preserving the
        # total number of generated records and each shard's ordering.
        second[-1] = self.small[-3]
        result = merge_generator_streams("small", [first, second])
        self.assertEqual(result["received_count"], len(self.small))
        self.assertEqual(result["repeated_count"], 1)
        self.assertEqual(result["missing_count"], 1)
        self.assertEqual(result["examples"]["repeated_sequences"], [1197])
        self.assertEqual(result["examples"]["missing_sequences"], [1199])
        self.assertFalse(result["exactly_once"])

    def test_truncated_final_shard_reports_final_gap(self):
        result = merge_generator_streams("small", [self.small[:-1]])
        self.assertEqual(result["missing_count"], 1)
        self.assertEqual(result["examples"]["missing_sequences"], [len(self.small) - 1])

    def test_changed_payload_is_divergent_without_becoming_a_gap(self):
        changed = list(self.small)
        changed[17] = replace(changed[17], payload_bytes=changed[17].payload_bytes + 1)
        result = merge_generator_streams("small", [changed])
        self.assertEqual(result["missing_count"], 0)
        self.assertEqual(result["divergent_count"], 1)
        self.assertEqual(result["examples"]["divergent_records"][0], {
            "sequence": 17,
            "generator": 0,
            "fields": ["payload_bytes"],
        })
        self.assertFalse(result["exactly_once"])

    def test_editor_coordinates_category_and_deadline_are_compared(self):
        original = self.small[17]
        changes = (
            ("guild_index", original.guild_index + 1),
            ("board_index", original.board_index + 1),
            ("editor_index", original.editor_index + 1),
            ("operation", "create" if original.operation != "create" else "modify"),
            ("deadline_ns", original.deadline_ns + 1),
        )
        for field, value in changes:
            with self.subTest(field=field):
                stream = list(self.small)
                stream[17] = replace(original, **{field: value})
                result = merge_generator_streams("small", [stream])
                self.assertEqual(result["missing_count"], 0)
                self.assertEqual(result["divergent_count"], 1)
                self.assertEqual(result["examples"]["divergent_records"][0]["fields"], [field])

    def test_out_of_order_stream_is_distinguished_from_coverage_result(self):
        stream = list(self.small[:8])
        stream[5], stream[6] = stream[6], stream[5]
        result = merge_generator_streams("small", [stream])
        self.assertFalse(result["complete"])
        self.assertFalse(result["exactly_once"])
        self.assertEqual(result["out_of_order_count"], 1)
        self.assertIsNone(result["missing_count"])
        self.assertEqual(result["examples"]["out_of_order_streams"][0], {
            "generator": 0,
            "previous_sequence": 6,
            "sequence": 5,
        })

    def test_registered_baseline_uses_schedule_metadata_without_payload_allocation(self):
        expected = iter(offered_schedule("baseline"))
        first = next(expected)
        self.assertEqual(first.payload_bytes, 1024)
        self.assertFalse(hasattr(first, "payload"))
        result = merge_generator_streams("baseline", [offered_schedule("baseline")])
        self.assertTrue(result["exactly_once"])
        self.assertEqual(result["received_count"], 86400)

    def test_invalid_stream_and_sample_options_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "sequence"):
            merge_generator_streams("small", iter([self.small]))
        for example_limit in (-1, True, 1.2):
            with self.subTest(example_limit=example_limit):
                with self.assertRaisesRegex(ValueError, "example_limit"):
                    merge_generator_streams("small", [self.small], example_limit=example_limit)


if __name__ == "__main__":
    unittest.main()
