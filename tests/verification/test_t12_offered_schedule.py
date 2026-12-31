"""Focused tests for the lazy GB-T12 offered-work schedule."""

import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from scripts.verification.t12_offered_schedule import (
    Offer,
    assign_object_targets,
    offered_schedule,
)


ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "docs/research/t12-validation-matrix.json"


class OfferedScheduleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.matrix_bytes = MATRIX.read_bytes()
        cls.profiles = json.loads(cls.matrix_bytes)["load_profiles"]

    def test_registered_profiles_have_exact_totals_and_operation_mix(self):
        for profile in self.profiles:
            with self.subTest(profile=profile["id"]):
                offers = list(offered_schedule(profile["id"]))
                expected = (
                    profile["guilds"]
                    * profile["boards_per_guild"]
                    * profile["editors_per_board"]
                    * profile["operations_per_editor_second"]
                    * profile["duration_seconds"]
                )
                self.assertEqual(len(offers), expected)
                counts = {category: 0 for category in ("modify", "create", "delete", "compound")}
                for offer in offers:
                    counts[offer.operation] += 1
                self.assertEqual(
                    counts,
                    {
                        "modify": expected * 70 // 100,
                        "create": expected * 15 // 100,
                        "delete": expected * 10 // 100,
                        "compound": expected * 5 // 100,
                    },
                )
                self.assertEqual([offer.sequence for offer in offers], list(range(expected)))

    def test_deadlines_are_integer_monotone_and_replay_is_deterministic(self):
        first = offered_schedule("small")
        second = offered_schedule("small")
        self.assertIsNot(first, second)
        previous = -1
        for left, right in zip(first, second):
            self.assertEqual(left, right)
            self.assertIs(type(left.deadline_ns), int)
            self.assertGreaterEqual(left.deadline_ns, previous)
            previous = left.deadline_ns

    def test_per_editor_deadlines_use_exact_integer_rate_lattice(self):
        profile = next(p for p in self.profiles if p["id"] == "small")
        per_editor = {}
        for offer in offered_schedule("small"):
            key = (offer.guild_index, offer.board_index, offer.editor_index)
            per_editor.setdefault(key, []).append(offer.deadline_ns)
        rate = profile["operations_per_editor_second"]
        expected = [index * 1_000_000_000 // rate for index in range(rate * profile["duration_seconds"])]
        self.assertEqual(len(per_editor), profile["guilds"] * profile["boards_per_guild"] * profile["editors_per_board"])
        self.assertTrue(all(deadlines == expected for deadlines in per_editor.values()))

    def test_only_editors_receive_work_and_payload_is_only_declared(self):
        offer = next(offered_schedule("small"))
        self.assertIsInstance(offer, Offer)
        self.assertEqual(offer.payload_bytes, 1024)
        self.assertFalse(hasattr(offer, "payload"))
        self.assertGreaterEqual(offer.guild_index, 0)
        self.assertGreaterEqual(offer.board_index, 0)
        self.assertGreaterEqual(offer.editor_index, 0)

    def test_unknown_profile_is_rejected_before_an_iterator_is_returned(self):
        with self.assertRaisesRegex(ValueError, "unknown load profile") as caught:
            offered_schedule("not-registered")
        self.assertNotIn("load_profiles", str(caught.exception))

    def test_unknown_profile_does_not_echo_matrix_fixture_contents(self):
        fixture = json.loads(self.matrix_bytes)
        fixture["raw"] = "private fixture"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "matrix.json"
            path.write_text(json.dumps(fixture), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unknown load profile") as caught:
                offered_schedule("missing", matrix_path=path)
            self.assertNotIn("private fixture", str(caught.exception))

    def test_matrix_records_remain_unchanged(self):
        list(offered_schedule("small"))
        self.assertEqual(MATRIX.read_bytes(), self.matrix_bytes)

    def test_default_targets_match_research_baseline_on_each_board(self):
        # GB-T12.R1 contention_candidate gives one object 20% of writes and
        # spreads the rest over 1,000 other objects on each board.
        profile = next(p for p in self.profiles if p["id"] == "baseline")
        per_board = (
            profile["editors_per_board"]
            * profile["operations_per_editor_second"]
            * profile["duration_seconds"]
        )
        hot = per_board * 20 // 100
        expected = Counter({("hotspot", 0): hot})
        expected.update(("cold", index % 1000) for index in range(per_board - hot))

        counts = {
            (guild, board): Counter()
            for guild in range(profile["guilds"])
            for board in range(profile["boards_per_guild"])
        }
        for item in assign_object_targets(offered_schedule("baseline")):
            key = (item.offer.guild_index, item.offer.board_index)
            counts[key][item.target_kind, item.target_index] += 1
        for key, observed in counts.items():
            with self.subTest(board=key):
                self.assertEqual(observed, expected)
        self.assertEqual(MATRIX.read_bytes(), self.matrix_bytes)


class ObjectTargetAssignmentTests(unittest.TestCase):
    @staticmethod
    def offer(guild, board, sequence):
        return Offer(0, guild, board, 0, sequence, "modify", 1)

    def test_complete_cycles_and_truncated_final_cycle_have_exact_hotspot_counts(self):
        for count in (5, 10, 13, 19):
            with self.subTest(count=count):
                originals = [self.offer(0, 0, i) for i in range(count)]
                assigned = list(assign_object_targets(originals))
                hotspot_count = sum(item.target_kind == "hotspot" for item in assigned)
                self.assertEqual(hotspot_count, (count + 4) // 5)
                self.assertEqual(
                    [item.target_kind for item in assigned[:5]],
                    ["hotspot", "cold", "cold", "cold", "cold"],
                )
                self.assertEqual([item.offer for item in assigned], originals)
                for item, original in zip(assigned, originals):
                    self.assertIs(item.offer, original)

    def test_cold_indices_are_bounded_and_rotate_deterministically(self):
        originals = [self.offer(1, 8, i) for i in range(22)]
        assigned = list(assign_object_targets(originals, cold_population=3))
        cold_indices = [item.target_index for item in assigned if item.target_kind == "cold"]
        self.assertEqual(cold_indices, [index % 3 for index in range(17)])
        self.assertTrue(all(0 <= index < 3 for index in cold_indices))
        with self.assertRaisesRegex(ValueError, "positive integer"):
            assign_object_targets(originals, cold_population=0)
        with self.assertRaisesRegex(ValueError, "positive integer"):
            assign_object_targets(originals, cold_population=True)

    def test_each_guild_and_board_has_an_independent_counter(self):
        offers = [
            self.offer(0, 0, 0),
            self.offer(1, 0, 0),
            self.offer(0, 0, 1),
            self.offer(0, 1, 0),
            self.offer(1, 0, 1),
            self.offer(0, 0, 2),
        ]
        assigned = list(assign_object_targets(offers))
        self.assertEqual([item.target_kind for item in assigned],
                         ["hotspot", "hotspot", "cold", "hotspot", "cold", "cold"])
        self.assertEqual([item.target_index for item in assigned], [0, 0, 0, 0, 0, 1])

    def test_unrelated_board_interleaving_does_not_change_assignments(self):
        board_a = [self.offer(3, 4, i) for i in range(12)]
        board_b = [self.offer(3, 9, i) for i in range(9)]
        interleaved = []
        for left, right in zip(board_a, board_b):
            interleaved.extend((left, right))
        interleaved.extend(board_a[len(board_b):])
        direct = list(assign_object_targets(board_a))
        mixed = list(assign_object_targets(interleaved))
        mixed_a = [item for item in mixed if item.offer.board_index == 4]
        self.assertEqual([(x.target_kind, x.target_index) for x in direct],
                         [(x.target_kind, x.target_index) for x in mixed_a])
        self.assertEqual([x.offer for x in mixed], interleaved)

    def test_target_assignment_does_not_mutate_offers_or_define_conflict_policy(self):
        original = self.offer(2, 5, 7)
        before = original.__dict__.copy()
        assigned = next(assign_object_targets([original]))
        self.assertIs(assigned.offer, original)
        self.assertEqual(original.__dict__, before)
        self.assertIn(assigned.target_kind, {"hotspot", "cold"})


if __name__ == "__main__":
    unittest.main()
