"""Focused tests for the lazy GB-T12 offered-work schedule."""

import json
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t12_offered_schedule import Offer, offered_schedule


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


if __name__ == "__main__":
    unittest.main()
