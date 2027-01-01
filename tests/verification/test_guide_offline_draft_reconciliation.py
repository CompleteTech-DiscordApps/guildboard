"""Synthetic, independent per-action answer key for the offline guide exercise."""

import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/guide-offline-draft-reconciliation.md"


def outcome(category, evidence, read_access=True, same_board=True):
    """Return only what this action's category and evidence establish."""
    if not same_board or not read_access:
        return "stop review"
    if category == "waiting":
        return "waiting"
    if category == "sent_unknown":
        return "confirmed" if evidence == "matching receipt" else "unknown"
    if category == "rejected":
        return "rejected" if evidence == "explicit rejection" else "unknown"
    if category in ("confirmed", "separately confirmed"):
        return "confirmed" if evidence == "matching receipt" else "unknown"
    return "unknown"


def action_rows(text):
    rows = [line for line in text.splitlines() if line.startswith("|")]
    header = "| Edit | Object | Fixture category | Evidence for this edit | Exercise answer |"
    if not rows or rows[0] != header:
        raise ValueError("missing or reordered answer-key columns")
    actions = {}
    for row in rows[2:]:
        cells = [cell.strip().replace("`", "") for cell in row.split("|")[1:-1]]
        if len(cells) != 5 or not all(cells):
            raise ValueError(f"incomplete action row: {row}")
        edit, obj, category, evidence, answer = cells
        if edit in actions:
            raise ValueError(f"duplicate action: {edit}")
        actions[edit] = (obj, category, evidence, answer)
    return actions


class OfflineDraftReconciliationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")
        cls.actions = action_rows(cls.text)

    def test_each_action_is_decided_from_its_own_facts(self):
        expected = {
            "E-41": ("OBJ-7", "separately confirmed", "matching durable receipt for E-41", "confirmed for E-41 only"),
            "E-42": ("OBJ-8", "waiting", "no response yet", "still waiting; no saved claim"),
            "E-43": ("OBJ-9", "sent_unknown", "response not received", "outcome unknown; keep this action identity"),
            "E-44": ("OBJ-10", "rejected", "explicit rejection for E-44", "rejected; review the reason before any deliberate new action"),
            "E-45": ("OBJ-9", "sent_unknown", "response not received", "outcome unknown independently of E-43"),
        }
        self.assertEqual(self.actions, expected)
        for edit, (_, category, evidence, answer) in self.actions.items():
            with self.subTest(edit=edit):
                evidence_kind = (
                    "matching receipt" if edit == "E-41" else
                    "explicit rejection" if edit == "E-44" else "none"
                )
                expected_outcome = {
                    "E-41": "confirmed", "E-42": "waiting",
                    "E-43": "unknown", "E-44": "rejected", "E-45": "unknown",
                }[edit]
                self.assertEqual(outcome(category, evidence_kind), expected_outcome)
                self.assertTrue(answer)

    def test_reordered_results_are_matched_by_action_identity(self):
        returned = ["E-45", "E-44", "E-41", "E-43"]
        self.assertEqual(returned, ["E-45", "E-44", "E-41", "E-43"])
        results = {}
        for edit in returned:
            _, category, _, _ = self.actions[edit]
            evidence = "matching receipt" if edit == "E-41" else (
                "explicit rejection" if edit == "E-44" else "none"
            )
            results[edit] = outcome(category, evidence)
        self.assertEqual(results, {
            "E-45": "unknown", "E-44": "rejected",
            "E-41": "confirmed", "E-43": "unknown",
        })

    def test_missing_or_mismatched_evidence_does_not_settle_an_action(self):
        for category in ("sent_unknown", "confirmed", "rejected"):
            with self.subTest(category=category):
                self.assertEqual(outcome(category, "missing"), "unknown")
                self.assertEqual(outcome(category, "receipt for another edit"), "unknown")
        self.assertEqual(outcome("sent_unknown", "matching receipt"), "confirmed")
        self.assertEqual(outcome("rejected", "explicit rejection"), "rejected")

    def test_board_change_or_access_loss_stops_further_review(self):
        for kwargs in ({"same_board": False}, {"read_access": False}):
            with self.subTest(**kwargs):
                self.assertEqual(outcome("sent_unknown", "matching receipt", **kwargs), "stop review")

    def test_same_object_keeps_separate_action_identities(self):
        self.assertEqual(self.actions["E-43"][0], self.actions["E-45"][0])
        self.assertNotEqual(self.actions["E-43"], self.actions["E-45"])
        self.assertEqual(outcome("sent_unknown", "none"), "unknown")

    def test_guide_links_save_guidance_and_safe_escalation(self):
        self.assertIn("../board-user-guide.md#save-and-history", self.text)
        self.assertRegex(self.text, r"(?i)do not include draft text")
        self.assertRegex(self.text, r"(?i)credentials, tokens")
        self.assertRegex(self.text, r"(?i)leave the outcome unresolved")
        self.assertIn("does not establish a recovery screen, local persistence, automatic retry", self.text)

    def test_answer_key_rejects_duplicate_or_incomplete_action_rows(self):
        row = next(line for line in self.text.splitlines() if line.startswith("| `E-41` |"))
        with self.assertRaises(ValueError):
            action_rows(self.text + "\n" + row)
        incomplete = row.replace("matching durable receipt for `E-41`", "")
        with self.assertRaises(ValueError):
            action_rows(self.text.replace(row, incomplete))


if __name__ == "__main__":
    unittest.main()
