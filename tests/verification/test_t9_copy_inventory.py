"""Synthetic offline cases for the T9 copy inventory verifier."""

from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
MODULE_PATH = ROOT / "scripts" / "verification" / "t9_copy_inventory.py"
SPEC = importlib.util.spec_from_file_location("t9_copy_inventory", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)
verify_copy_inventory = MODULE.verify_copy_inventory


def ref(n: int) -> str:
    return f"00000000-0000-4000-8000-{n:012x}"


def entry(n: int, category: str = "database_projection", subject: int = 2) -> dict:
    return {
        "job_id": ref(9),
        "ref": ref(n),
        "guild_ref": ref(1),
        "subject_ref": ref(subject),
        "category": category,
    }


def claim(n: int, outcome: str = "removed", subject: int = 2) -> dict:
    return {
        "job_id": ref(9),
        "ref": ref(n),
        "guild_ref": ref(1),
        "subject_ref": ref(subject),
        "outcome": outcome,
    }


def exception(n: int, disposition: str = "approved_isolation") -> dict:
    return {
        "job_id": ref(9),
        "ref": ref(n),
        "guild_ref": ref(1),
        "subject_ref": ref(2),
        "disposition": disposition,
    }


def inventory(entries: list[dict], *, phase: str = "propagating", interrupted: bool = False) -> dict:
    return {
        "job_id": ref(9),
        "guild_ref": ref(1),
        "subject_ref": ref(2),
        "phase": phase,
        "interrupted": interrupted,
        "entries": entries,
    }


class T9CopyInventoryTests(unittest.TestCase):
    def test_missing_disposition_stays_outstanding(self) -> None:
        result = verify_copy_inventory(inventory([entry(10)]), [], [])
        self.assertTrue(result["valid"])
        self.assertFalse(result["live_complete_ready"])
        self.assertEqual(result["outstanding"]["database_projection"], 1)

    def test_duplicate_disposition_claim_is_invalid(self) -> None:
        result = verify_copy_inventory(
            inventory([entry(10)]), [claim(10), claim(10)], []
        )
        self.assertFalse(result["valid"])
        self.assertEqual(result["code"], "invalid_evidence")
        self.assertNotIn("ref", result)

    def test_another_subject_in_same_guild_cannot_claim_target_copy(self) -> None:
        result = verify_copy_inventory(
            inventory([entry(10)]), [claim(10, subject=3)], []
        )
        self.assertFalse(result["valid"])
        self.assertFalse(result["live_complete_ready"])

    def test_interrupted_propagation_blocks_live_completion(self) -> None:
        result = verify_copy_inventory(
            inventory([entry(10)], interrupted=True), [claim(10)], []
        )
        self.assertTrue(result["valid"])
        self.assertFalse(result["live_complete_ready"])
        self.assertFalse(result["complete_ready"])

    def test_captured_export_blocks_live_completion_until_removed(self) -> None:
        snap = inventory([entry(10), entry(11, "export")])
        partial = verify_copy_inventory(snap, [claim(10)], [])
        self.assertFalse(partial["live_complete_ready"])
        self.assertEqual(partial["outstanding"]["export"], 1)
        finished = verify_copy_inventory(snap, [claim(10), claim(11)], [])
        self.assertTrue(finished["live_complete_ready"])

    def test_late_export_outside_captured_inventory_fails_closed(self) -> None:
        result = verify_copy_inventory(
            inventory([entry(10)]), [claim(10), claim(11)], []
        )
        self.assertFalse(result["valid"])
        self.assertFalse(result["live_complete_ready"])

    def test_approved_isolation_allows_live_completion_but_destruction_remains(self) -> None:
        snap = inventory([entry(10)], phase="propagating")
        result = verify_copy_inventory(snap, [claim(10, "isolated")], [exception(10)])
        self.assertTrue(result["live_complete_ready"])
        self.assertFalse(result["complete_ready"])
        self.assertEqual(result["outstanding"]["database_projection"], 1)

    def test_approved_final_exception_is_input_without_a_duration(self) -> None:
        snap = inventory([entry(10, "backup_copy")], phase="live_complete")
        result = verify_copy_inventory(
            snap, [claim(10, "present")], [exception(10, "approved_exception")]
        )
        self.assertTrue(result["complete_ready"])
        self.assertEqual(result["outstanding"]["backup_copy"], 0)
        self.assertNotIn("duration", result)

    def test_malformed_outcome_fails_closed(self) -> None:
        result = verify_copy_inventory(
            inventory([entry(10)]), [{**claim(10), "outcome": []}], []
        )
        self.assertFalse(result["valid"])

    def test_verified_final_removal_allows_reconciliation(self) -> None:
        snap = inventory(
            [entry(10, "database_projection"), entry(11, "backup_copy")],
            phase="live_complete",
        )
        result = verify_copy_inventory(snap, [claim(10), claim(11)], [])
        self.assertTrue(result["live_complete_ready"])
        self.assertTrue(result["complete_ready"])
        self.assertEqual(result["outstanding"], {name: 0 for name in MODULE.CATEGORIES})

    def test_counts_are_separate_for_each_copy_class(self) -> None:
        entries = [entry(10 + index, kind) for index, kind in enumerate(MODULE.CATEGORIES)]
        result = verify_copy_inventory(inventory(entries), [], [])
        self.assertEqual(result["outstanding"], {kind: 1 for kind in MODULE.CATEGORIES})


if __name__ == "__main__":
    unittest.main()
