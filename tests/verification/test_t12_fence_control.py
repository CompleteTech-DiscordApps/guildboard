"""Synthetic cross-guild fence control cases for GB-T12 workload faults."""

import unittest

from scripts.verification.t12_fence_control import Fence, Observation, Offer, analyze


class FenceControlTests(unittest.TestCase):
    def test_reused_board_selectors_are_partitioned_by_guild(self):
        result = analyze(
            observations=[
                Observation("g-a", "board", "a-before", 1, "accepted", 1),
                Observation("g-b", "board", "b-before", 1, "accepted", 1),
                Observation("g-a", "board", "a-after", 3, "accepted", 2),
                Observation("g-b", "board", "b-after", 3, "accepted", 2),
            ],
            fences=[Fence("g-a", "board", 2, 2)],
            offered_schedule={
                ("g-a", "board"): (Offer("a-before", 1), Offer("a-after", 3)),
                ("g-b", "board"): (Offer("b-before", 1), Offer("b-after", 3)),
            },
        )
        self.assertEqual(set(result["boards"]), {("g-a", "board"), ("g-b", "board")})
        self.assertEqual(result["boards"][("g-a", "board")]["after"]["accepted"], 1)
        self.assertEqual(result["boards"][("g-b", "board")]["after"]["accepted"], 2)
        self.assertEqual(result["independent_control_progress"], 1)

    def test_control_progress_requires_post_fence_witness_and_other_guild(self):
        cases = (
            ("before", "g-b", 1),
            ("ambiguous", "g-b", None),
            ("same-guild", "g-a", 3),
        )
        for name, control_guild, control_witness in cases:
            with self.subTest(name=name):
                result = analyze(
                    observations=[
                        Observation("g-a", "hot", "affected-after", 3, "missing", 2),
                        Observation(control_guild, "ctl", "control", control_witness,
                                    "accepted", 2),
                    ],
                    fences=[Fence("g-a", "hot", 2, 2)],
                    offered_schedule={
                        ("g-a", "hot"): (Offer("affected-after", 3),),
                        (control_guild, "ctl"): (Offer("control", control_witness),),
                    },
                )
                self.assertEqual(result["independent_control_progress"], 0)
                self.assertFalse(result["control_stalled"])

    def test_no_post_fence_offer_is_not_a_stall(self):
        result = analyze(
            observations=[
                Observation("g-a", "hot", "affected-before", 1, "accepted", 1),
                Observation("g-b", "ctl", "control-after", 3, "accepted", 2),
            ],
            fences=[Fence("g-a", "hot", 2, 2)],
            offered_schedule={
                ("g-a", "hot"): (Offer("affected-before", 1),),
                ("g-b", "ctl"): (Offer("control-after", 3),),
            },
        )
        self.assertEqual(result["independent_control_progress"], 1)
        self.assertFalse(result["control_stalled"])

    def test_fence_during_burst_distinguishes_old_refusal_and_prior_acceptance(self):
        result = analyze(
            observations=[
                Observation("g-a", "hot", "accepted-before", 1, "accepted", 1),
                Observation("g-a", "hot", "refused-old", 3, "old_generation_refusal", 1),
                Observation("g-a", "hot", "missing-after", 4, "missing", 2),
                Observation("g-b", "control", "control-after", 3, "accepted", 1),
            ],
            fences=[Fence("g-a", "hot", 2, 2)],
            offered_schedule={
                ("g-a", "hot"): (Offer("accepted-before", 1), Offer("refused-old", 3),
                                  Offer("missing-after", 4)),
                ("g-b", "control"): (Offer("control-after", 3),),
            },
        )
        affected = result["boards"][("g-a", "hot")]
        self.assertEqual(affected["before"]["accepted"], 1)
        self.assertEqual(affected["after"]["old_generation_refusal"], 1)
        self.assertEqual(affected["after"]["missing"], 1)
        self.assertTrue(result["control_stalled"])
        self.assertEqual(result["independent_control_progress"], 1)

    def test_ambiguous_ordering_is_not_guessed_before_or_after_fence(self):
        result = analyze(
            observations=[Observation("g-a", "hot", "unknown-order", None, "accepted", 2)],
            fences=[Fence("g-a", "hot", 2, 2)],
            offered_schedule={("g-a", "hot"): (Offer("unknown-order", None),)},
        )
        board = result["boards"][("g-a", "hot")]
        self.assertEqual(board["ambiguous_ordering"], 1)
        self.assertEqual(board["ambiguous_outcomes"]["accepted"], 1)
        self.assertEqual(board["before"]["accepted"], 0)
        self.assertEqual(board["after"]["accepted"], 0)

    def test_clean_two_guild_run_has_no_stall(self):
        result = analyze(
            observations=[
                Observation("g-a", "a", "a1", 1, "accepted", 1),
                Observation("g-a", "a", "a2", 3, "accepted", 2),
                Observation("g-b", "b", "b1", 1, "accepted", 1),
                Observation("g-b", "b", "b2", 3, "accepted", 2),
            ],
            fences=[Fence("g-a", "a", 2, 2)],
            offered_schedule={
                ("g-a", "a"): (Offer("a1", 1), Offer("a2", 3)),
                ("g-b", "b"): (Offer("b1", 1), Offer("b2", 3)),
            },
        )
        self.assertFalse(result["control_stalled"])
        self.assertEqual(result["independent_control_progress"], 1)

    def test_invalid_duplicate_or_unscoped_inputs_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate observation"):
            analyze(
                observations=[
                    Observation("g", "b", "same", 1, "accepted", 1),
                    Observation("g", "b", "same", 2, "accepted", 1),
                ],
                fences=[Fence("g", "b", 2, 2)],
                offered_schedule={("g", "b"): (Offer("same", 1), Offer("other", 2))},
            )
        with self.assertRaisesRegex(ValueError, "offered schedule"):
            analyze(
                observations=[Observation("g", "b", "x", 1, "accepted", 1)],
                fences=[Fence("g", "b", 2, 2)],
                offered_schedule={},
            )

    def test_scheduled_but_unobserved_work_is_preserved_by_fence_side(self):
        result = analyze(
            observations=[],
            fences=[Fence("g-a", "hot", 2, 2)],
            offered_schedule={
                ("g-a", "hot"): (Offer("before", 1), Offer("after", 3), Offer("unknown", None)),
                ("g-b", "control"): (Offer("control", 3),),
            },
        )
        missing = result["boards"][("g-a", "hot")]["missing_unobserved"]
        self.assertEqual(missing, {"before": 1, "after": 1, "ambiguous_ordering": 1})


if __name__ == "__main__":
    unittest.main()
