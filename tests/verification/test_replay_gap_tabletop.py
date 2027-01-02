"""Verify the documented synthetic replay-gap examples and handoff links."""

import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_replay_chain import ReplaySegment, verify_replay_chain


class ReplayGapTabletopTests(unittest.TestCase):
    def test_earlier_verified_cut_is_contiguous(self):
        result = verify_replay_chain(
            100, 106, "gen-a", [
                ReplaySegment(101, 103, "gen-a", "verified", "chunk-a"),
                ReplaySegment(104, 106, "gen-a", "verified", "chunk-b"),
            ],
        )
        self.assertEqual(result, {
            "gaps": [],
            "contradictions": [],
            "unverifiable": [],
            "generation_changes": [],
            "repeated_identical_coverage": [],
        })

    def test_later_unverified_point_does_not_extend_trustworthy_cut(self):
        result = verify_replay_chain(
            100, 110, "gen-a", [
                ReplaySegment(101, 106, "gen-a", "verified", "chunk-a"),
                ReplaySegment(107, 110, "gen-a", "unverified", "chunk-later"),
            ],
        )
        self.assertEqual(result, {
            "gaps": [(107, 110)],
            "contradictions": [],
            "unverifiable": [(107, 110)],
            "generation_changes": [],
            "repeated_identical_coverage": [],
        })

    def test_runbook_links_the_contracts_and_byte_inventory(self):
        document = (ROOT / "docs/runbooks/replay-gap-tabletop.md").read_text()
        self.assertIn("GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries", document)
        self.assertIn("GB-T11-S1-sre-operations-contract.md#independent-backup-and-restore-acceptance", document)
        self.assertIn("../verification/t11-backup-inventory.md", document)
        self.assertIn("gaps=[(107, 110)]", document)
        self.assertIn("unverifiable=[(107, 110)]", document)


if __name__ == "__main__":
    unittest.main()
