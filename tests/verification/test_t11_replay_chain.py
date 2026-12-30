import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_replay_chain import ReplaySegment, verify_replay_chain


class ReplayChainTests(unittest.TestCase):
    def test_contiguous_segments_and_final_partial_range(self):
        result = verify_replay_chain(
            10, 18, "gen-a", [
                ReplaySegment(11, 15, "gen-a", "verified", "chunk-a"),
                ReplaySegment(16, 18, "gen-a", "verified", "chunk-b"),
            ]
        )
        self.assertEqual(result, {
            "gaps": [], "contradictions": [], "unverifiable": [],
            "generation_changes": [], "repeated_identical_coverage": [],
        })

    def test_base_already_at_target_needs_no_segments(self):
        self.assertEqual(
            verify_replay_chain(9, 9, "gen-a", []),
            {"gaps": [], "contradictions": [], "unverifiable": [],
             "generation_changes": [], "repeated_identical_coverage": []},
        )

    def test_gap_and_intact_file_list_do_not_prove_missing_position(self):
        result = verify_replay_chain(
            10, 13, "gen-a", [ReplaySegment(11, 11, "gen-a", "verified", "a"),
                              ReplaySegment(13, 13, "gen-a", "verified", "c")]
        )
        self.assertEqual(result["gaps"], [(12, 12)])

    def test_overlap_with_different_identity_is_contradictory(self):
        result = verify_replay_chain(
            0, 4, "gen-a", [ReplaySegment(1, 3, "gen-a", "verified", "one"),
                            ReplaySegment(3, 4, "gen-a", "verified", "other")]
        )
        self.assertEqual(result["contradictions"], [(3, 3)])

    def test_verified_repeated_identical_coverage_is_separate(self):
        result = verify_replay_chain(
            0, 4, "gen-a", [ReplaySegment(1, 3, "gen-a", "verified", "same"),
                            ReplaySegment(3, 4, "gen-a", "verified", "same")]
        )
        self.assertEqual(result["repeated_identical_coverage"], [(3, 3)])
        self.assertEqual(result["contradictions"], [])

    def test_unverifiable_range_does_not_fill_coverage(self):
        result = verify_replay_chain(
            0, 4, "gen-a", [ReplaySegment(1, 2, "gen-a", "verified", "a"),
                            ReplaySegment(3, 4, "gen-a", "unverified", "b")]
        )
        self.assertEqual(result["unverifiable"], [(3, 4)])
        self.assertEqual(result["gaps"], [(3, 4)])

    def test_generation_change_is_reported_and_not_counted(self):
        result = verify_replay_chain(
            0, 4, "gen-a", [ReplaySegment(1, 2, "gen-a", "verified", "a"),
                            ReplaySegment(3, 4, "gen-b", "verified", "b")]
        )
        self.assertEqual(result["generation_changes"], ["gen-b"])
        self.assertEqual(result["gaps"], [(3, 4)])

    def test_large_sparse_positions_are_not_expanded(self):
        result = verify_replay_chain(
            0, 10**18, "gen-a", [ReplaySegment(1, 10**18 - 1, "gen-a", "verified", "a")]
        )
        self.assertEqual(result["gaps"], [(10**18, 10**18)])

    def test_rejects_invalid_bounds_and_segment_ranges(self):
        with self.assertRaises(ValueError):
            verify_replay_chain(True, 1, "gen-a", [])
        with self.assertRaises(ValueError):
            verify_replay_chain(2, 1, "gen-a", [])
        with self.assertRaises(ValueError):
            verify_replay_chain(0, 1, "gen-a", [ReplaySegment(0, 1, "gen-a", "verified", "a")])


if __name__ == "__main__":
    unittest.main()
