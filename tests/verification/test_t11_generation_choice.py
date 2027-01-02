"""Offline generation selection exercise for the GB-T11.S1 fixture."""

import json
from pathlib import Path
import unittest

from scripts.verification.t11_generation_choice import choose_generation


FIXTURE = (
    Path(__file__).resolve().parents[2]
    / "docs/specifications/fixtures/GB-T11-S1-scenarios.json"
)


def attempt(identity, sequence, lineage="board_alpha", cut=10, status="verified",
            guild="guild_one", board="board_one"):
    return {
        "id": identity,
        "sequence": sequence,
        "guild": guild,
        "board": board,
        "lineage": lineage,
        "cut": cut,
        "status": status,
    }


class GenerationChoiceTest(unittest.TestCase):
    def test_interrupted_latest_attempt_falls_back_to_latest_eligible_generation(self):
        attempts = [
            attempt("older", 1, cut=10),
            attempt("latest", 2, cut=14, status="interrupted"),
        ]
        result = choose_generation(attempts, ("guild_one", "board_one", "board_alpha"), 14)
        self.assertEqual(result.latest_attempt["id"], "latest")
        self.assertEqual(result.latest_attempt["status"], "interrupted")
        self.assertEqual(result.generation["id"], "older")

    def test_foreign_scope_changed_lineage_and_post_fault_cut_are_ineligible(self):
        attempts = [
            attempt("valid", 1, cut=10),
            attempt("foreign", 2, lineage="board_beta", cut=13),
            attempt("changed-guild", 3, guild="guild_two", cut=14),
            attempt("changed-board", 4, board="board_two", cut=14),
            attempt("after-fault", 5, cut=15),
        ]
        result = choose_generation(attempts, ("guild_one", "board_one", "board_alpha"), 14)
        self.assertEqual(result.latest_attempt["id"], "after-fault")
        self.assertEqual(result.generation["id"], "valid")

    def test_no_eligible_generation_returns_none_but_preserves_latest_attempt(self):
        attempts = [
            attempt("wrong-lineage", 3, lineage="board_beta"),
            attempt("after-fault", 7, cut=15),
            attempt("failed", 9, status="interrupted"),
        ]
        result = choose_generation(attempts, ("guild_one", "board_one", "board_alpha"), 14)
        self.assertEqual(result.latest_attempt["id"], "failed")
        self.assertIsNone(result.generation)

    def test_unordered_history_selects_by_sequence_and_refuses_ambiguity(self):
        attempts = [attempt("three", 3, cut=12), attempt("one", 1, cut=10),
                    attempt("two", 2, cut=14, status="interrupted")]
        result = choose_generation(attempts, ("guild_one", "board_one", "board_alpha"), 14)
        self.assertEqual(result.latest_attempt["id"], "three")
        self.assertEqual(result.generation["id"], "three")
        for invalid in (
            [attempt("same", 1), attempt("same", 2)],
            [attempt("one", 1), attempt("two", 1)],
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                choose_generation(invalid, ("guild_one", "board_one", "board_alpha"), 14)

    def test_matches_unchanged_t11_latest_eligible_generation_example(self):
        fixture = json.loads(FIXTURE.read_text(encoding="utf-8"))
        case = next(item for item in fixture["recovery"]
                    if item["case"] == "latest_eligible_generation")
        trial = case["trial"]
        scope = (trial["guild"], trial["board"], trial["lineage"])
        result = choose_generation(case["generations"], scope, trial["prefault_high_water"])
        self.assertEqual(result.latest_attempt["id"], case["expected"]["attempt"])
        self.assertEqual(result.generation["id"], "generation_three")
        self.assertEqual(result.generation["id"], case["exposure_proof"]["id"])
        self.assertEqual(result.generation["cut"], case["expected"]["cut"])

    def test_bounded_invalid_inputs_are_rejected(self):
        valid = [attempt("one", 1)]
        cases = (
            (valid, ("guild_one", "board_one", "board_alpha"), True),
            (valid, ("guild_one", "board_one"), 14),
            ([], ("guild_one", "board_one", "board_alpha"), 14),
            ([attempt("one", -1)], ("guild_one", "board_one", "board_alpha"), 14),
        )
        for attempts, scope, high_water in cases:
            with self.subTest(attempts=attempts, scope=scope, high_water=high_water):
                with self.assertRaises(ValueError):
                    choose_generation(attempts, scope, high_water)


if __name__ == "__main__":
    unittest.main()
