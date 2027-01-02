"""Synthetic T0/T5/T11 classifications for a save timeout during restart."""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]


def classify(*, authorized, lookup, receipt_lineage, current_lineage_validated,
             inventory_complete):
    """Classify only evidence available at an authorized, protected read."""
    if not authorized:
        return "unknown"
    if lookup == "unavailable":
        return "unknown"
    if lookup == "matching":
        if receipt_lineage == "retired":
            return "historical_only"
        if receipt_lineage == "active" and current_lineage_validated:
            return "current_state_validated"
        if receipt_lineage == "active":
            return "accepted_pending_rejoin"
        return "stop_escalate"
    if lookup == "no_match" and inventory_complete:
        return "unknown"  # A lookup alone cannot prove rollback.
    return "stop_escalate"


class UnknownCommitTabletopTest(unittest.TestCase):
    def test_recovered_active_receipt_requires_current_state_validation(self):
        base = dict(authorized=True, lookup="matching", receipt_lineage="active",
                    inventory_complete=True)
        self.assertEqual(classify(**base, current_lineage_validated=False),
                         "accepted_pending_rejoin")
        self.assertEqual(classify(**base, current_lineage_validated=True),
                         "current_state_validated")

    def test_unavailable_or_denied_lookup_stays_unknown(self):
        for complete in (True, False):
            with self.subTest(inventory_complete=complete):
                self.assertEqual(classify(authorized=True, lookup="unavailable",
                                          receipt_lineage=None, current_lineage_validated=False,
                                          inventory_complete=complete), "unknown")
                self.assertEqual(classify(authorized=False, lookup="matching",
                                          receipt_lineage="active", current_lineage_validated=True,
                                          inventory_complete=complete), "unknown")

    def test_retired_lineage_receipt_is_historical_only(self):
        self.assertEqual(classify(authorized=True, lookup="matching",
                                  receipt_lineage="retired", current_lineage_validated=False,
                                  inventory_complete=True), "historical_only")

    def test_no_match_and_incomplete_disaster_inventory_do_not_prove_rollback(self):
        self.assertEqual(classify(authorized=True, lookup="no_match",
                                  receipt_lineage=None, current_lineage_validated=False,
                                  inventory_complete=True), "unknown")
        self.assertEqual(classify(authorized=True, lookup="incomplete_inventory",
                                  receipt_lineage=None, current_lineage_validated=False,
                                  inventory_complete=False), "stop_escalate")
        self.assertEqual(classify(authorized=True, lookup="no_match",
                                  receipt_lineage=None, current_lineage_validated=False,
                                  inventory_complete=False), "stop_escalate")

    def test_matching_receipt_settles_original_acceptance_despite_incomplete_inventory(self):
        for lineage, validated, expected in (
            ("active", False, "accepted_pending_rejoin"),
            ("active", True, "current_state_validated"),
            ("retired", False, "historical_only"),
            ("retired", True, "historical_only"),
        ):
            with self.subTest(lineage=lineage, validated=validated):
                result = classify(authorized=True, lookup="matching", receipt_lineage=lineage,
                                  current_lineage_validated=validated, inventory_complete=False)
                self.assertEqual(result, expected)

    def test_source_anchors_retain_the_decisions_used_by_the_tabletop(self):
        t0 = (ROOT / "docs/specifications/GB-T0-S1-system-contract.md").read_text()
        t5 = (ROOT / "docs/specifications/GB-T5-S1-persistence-recovery-contract.md").read_text()
        t11 = (ROOT / "docs/specifications/GB-T11-S1-sre-operations-contract.md").read_text()
        self.assertIn("A database timeout is an unknown outcome", t0)
        self.assertIn("A historical receipt records acceptance in its original", t0)
        self.assertIn("After an uncertain commit or lost ACK, retry with the original operation", t5)
        self.assertIn("Matching retained receipts settle original acceptance after current read checks", t5)
        self.assertIn("Missing boundary approval or incomplete coverage leaves acceptance undetermined", t11)


if __name__ == "__main__":
    unittest.main()
