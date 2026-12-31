"""Focused offline checks for T5 receipt-coverage lineage inheritance."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from scripts.verification.t5_gap_inheritance import (
    Coverage,
    Inventory,
    Lineage,
    Transition,
    classify_absence,
    verify_chain,
)


SCOPE = ("guild-a", "board-a")


def inventory(lineages, *, scope=SCOPE):
    return Inventory(
        guild_id=scope[0],
        board_id=scope[1],
        lineages={
            lineage_id: Lineage(
                receipt_ids=frozenset(receipts),
                coverage=coverage,
            )
            for lineage_id, (receipts, coverage) in lineages.items()
        },
    )


class GapInheritanceTests(unittest.TestCase):
    def test_two_disasters_separated_by_document_restore_keep_uncertainty(self):
        inventories = [
            inventory({"origin": ({"r1", "r2"}, Coverage.COMPLETE)}),
            inventory({"origin": ({"r1"}, Coverage.UNKNOWN), "disaster-1": (set(), Coverage.COMPLETE)}),
            inventory({"origin": ({"r1"}, Coverage.UNKNOWN), "disaster-1": (set(), Coverage.COMPLETE),
                      "restore-1": (set(), Coverage.COMPLETE)}),
            inventory({"origin": ({"r1"}, Coverage.UNKNOWN), "restore-1": (set(), Coverage.COMPLETE),
                      "disaster-2": (set(), Coverage.COMPLETE)}),
        ]
        result = verify_chain(
            inventories,
            [Transition.DISASTER, Transition.DOCUMENT_RESTORE, Transition.DISASTER],
        )
        self.assertTrue(result.ok, result.errors)
        self.assertEqual(result.steps[0].additional_losses["origin"], frozenset({"r2"}))
        self.assertIn("origin", result.steps[2].inherited_gaps)
        self.assertEqual(
            classify_absence(inventories[-1], "origin", "r2"), "dependency_unavailable"
        )

    def test_omitted_lineage_returning_later_stays_unknown(self):
        inventories = [
            inventory({"old": ({"r1"}, Coverage.COMPLETE), "current": (set(), Coverage.COMPLETE)}),
            inventory({"current": (set(), Coverage.COMPLETE)}),
            inventory({"old": ({"r1"}, Coverage.UNKNOWN), "current": (set(), Coverage.COMPLETE),
                      "next": (set(), Coverage.COMPLETE)}),
        ]
        result = verify_chain(
            inventories, [Transition.DISASTER, Transition.DISASTER]
        )
        self.assertTrue(result.ok, result.errors)
        self.assertIn("old", result.steps[1].inherited_gaps)
        self.assertIn("old", result.steps[1].unknown_lineages)
        self.assertEqual(classify_absence(inventories[-1], "old", "r-missing"),
                         "dependency_unavailable")

    def test_scope_collision_is_rejected(self):
        result = verify_chain(
            [inventory({"l": ({"r"}, Coverage.COMPLETE)}),
             inventory({"l": ({"r"}, Coverage.COMPLETE)}, scope=("guild-b", "board-a"))],
            [Transition.RESTART],
        )
        self.assertFalse(result.ok)
        self.assertTrue(any("scope" in error for error in result.errors))

    def test_false_completeness_claim_after_a_loss_is_rejected(self):
        result = verify_chain(
            [inventory({"old": ({"r1", "r2"}, Coverage.COMPLETE)}),
             inventory({"old": ({"r1"}, Coverage.COMPLETE)})],
            [Transition.DISASTER],
        )
        self.assertFalse(result.ok)
        self.assertTrue(any("false completeness" in error for error in result.errors))

    def test_restart_and_newer_checkpoint_cannot_close_unknown_coverage(self):
        inventories = [
            inventory({"old": ({"r1"}, Coverage.UNKNOWN)}),
            inventory({"old": ({"r1"}, Coverage.COMPLETE)}),
            inventory({"old": ({"r1"}, Coverage.COMPLETE)}),
        ]
        result = verify_chain(
            inventories, [Transition.RESTART, Transition.CHECKPOINT]
        )
        self.assertFalse(result.ok)
        self.assertEqual(sum("false completeness" in error for error in result.errors), 2)

    def test_retained_receipt_precedes_absence_coverage(self):
        uncertain = inventory({"retired": ({"kept"}, Coverage.UNKNOWN)})
        complete = inventory({"retired": ({"kept"}, Coverage.COMPLETE)})
        self.assertEqual(classify_absence(uncertain, "retired", "kept"), "retained")
        self.assertEqual(classify_absence(uncertain, "retired", "missing"),
                         "dependency_unavailable")
        self.assertEqual(classify_absence(complete, "retired", "missing"), "lineage_changed")


if __name__ == "__main__":
    unittest.main()
