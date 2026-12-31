import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_replay_chain import ReplaySegment
from t11_segment_impact import SegmentCopy, TargetInventory, assess_segment_impact


def segment(start, end, identity, generation="gen-a"):
    return ReplaySegment(start, end, generation, "verified", identity)


def target(ref, *copies, generation="gen-a", base=0, end=10):
    return TargetInventory(ref, generation, base, end, tuple(copies))


class SegmentImpactTests(unittest.TestCase):
    def test_withdrawal_exposes_only_new_gap_and_keeps_preexisting_gap(self):
        result = assess_segment_impact([
            target("restore-a",
                   SegmentCopy("left", segment(1, 3, "left")),
                   SegmentCopy("shared", segment(5, 8, "shared")),
                   SegmentCopy("right", segment(10, 10, "right")), end=10)
        ], ["shared"])
        self.assertEqual(result, {"affected_targets": [{
            "target_ref": "restore-a",
            "pre_existing_gaps": [(4, 4), (9, 9)],
            "newly_exposed_ranges": [(5, 8)],
            "surviving_equivalent_copies": [],
            "contradictory_ranges": [],
        }], "missing_withdrawals": []})

    def test_surviving_equivalent_copy_preserves_coverage(self):
        result = assess_segment_impact([
            target("restore-a",
                   SegmentCopy("shared", segment(1, 5, "same")),
                   SegmentCopy("replica", segment(1, 5, "same")), end=5)
        ], ["shared"])
        self.assertEqual(result["affected_targets"], [{
            "target_ref": "restore-a", "pre_existing_gaps": [],
            "newly_exposed_ranges": [],
            "surviving_equivalent_copies": [(1, 5)],
            "contradictory_ranges": [],
        }])

    def test_removing_contradiction_never_becomes_recovery_proof(self):
        result = assess_segment_impact([
            target("restore-a",
                   SegmentCopy("shared", segment(1, 5, "one")),
                   SegmentCopy("other", segment(1, 5, "two")), end=5)
        ], ["other"])
        self.assertEqual(result["affected_targets"], [{
            "target_ref": "restore-a", "pre_existing_gaps": [],
            "newly_exposed_ranges": [], "surviving_equivalent_copies": [],
            "contradictory_ranges": [(1, 5)],
        }])

    def test_generations_remain_isolated_even_when_positions_match(self):
        result = assess_segment_impact([
            target("target-a", SegmentCopy("g-a", segment(1, 10, "a"))),
            target("target-b", SegmentCopy("g-b", segment(1, 10, "b", "gen-b")),
                   generation="gen-b"),
        ], ["g-a"])
        self.assertEqual(result["affected_targets"][0]["target_ref"], "target-a")
        self.assertEqual(result["affected_targets"][0]["newly_exposed_ranges"], [(1, 10)])
        self.assertEqual(len(result["affected_targets"]), 1)

    def test_one_withdrawal_is_compared_across_multiple_targets(self):
        result = assess_segment_impact([
            target("a", SegmentCopy("shared", segment(1, 4, "same"))),
            target("b", SegmentCopy("shared", segment(2, 6, "same")), end=8),
        ], ["shared"])
        self.assertEqual([x["target_ref"] for x in result["affected_targets"]], ["a", "b"])
        self.assertEqual([x["newly_exposed_ranges"] for x in result["affected_targets"]],
                         [[(1, 4)], [(2, 6)]])

    def test_missing_requested_copy_is_reported_without_inventing_target(self):
        result = assess_segment_impact([target("a", SegmentCopy("present", segment(1, 3, "x")))],
                                       ["absent"])
        self.assertEqual(result, {"affected_targets": [], "missing_withdrawals": ["absent"]})

    def test_huge_sparse_ranges_are_never_expanded(self):
        end = 10**18
        result = assess_segment_impact([
            target("sparse", SegmentCopy("shared", segment(1, end - 1, "x")), end=end)
        ], ["shared"])
        self.assertEqual(result["affected_targets"][0]["newly_exposed_ranges"], [(1, end - 1)])

    def test_rejects_duplicate_refs_and_unbounded_or_malformed_inputs(self):
        with self.assertRaises(ValueError):
            assess_segment_impact([target("a"), target("a")], [])
        with self.assertRaises(ValueError):
            assess_segment_impact([target("a")], ["x", "x"])
        with self.assertRaises(ValueError):
            assess_segment_impact([target("a", SegmentCopy("x", segment(0, 2, "x")))], [])


if __name__ == "__main__":
    unittest.main()
