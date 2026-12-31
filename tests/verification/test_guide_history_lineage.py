"""Check the paper exercise against its own evidence, without a board service."""

import re
import unittest
from pathlib import Path
from typing import NamedTuple


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/guide-history-lineage.md"


class Evidence(NamedTuple):
    receipt: str
    read: str
    board: str
    lineage: str
    later: str


def decision(facts):
    """Only positive evidence supports a more specific answer."""
    if facts.read == "denied":
        return "Stop disclosure"
    if facts.read != "complete":
        return "Wait for rejoin"
    if facts.board != "A":
        return "Check destination"
    if facts.receipt != "matched":
        return "Acceptance unknown"
    if facts.lineage == "new":
        return "Separate histories"
    if facts.lineage != "original":
        return "Verify lineage"
    if facts.later == "authorized deletion":
        return "Deletion explains absence"
    if facts.later == "unchanged through 15":
        return "Escalate suspected loss"
    return "Cause unknown"


def read_cases(text):
    rows = [line for line in text.splitlines() if line.startswith("|")]
    header = "| Case | Original receipt | Current read | Board | Lineage | Later evidence | Decision |"
    if not rows or rows[0] != header:
        raise ValueError("Missing or reordered evidence columns")
    cases = {}
    for row in rows[2:]:
        cells = [cell.strip() for cell in row.split("|")[1:-1]]
        if len(cells) != 7 or not all(cells):
            raise ValueError(f"Incomplete case: {row}")
        name, *fields, answer = cells
        if name in cases:
            raise ValueError(f"Duplicate case: {name}")
        cases[name] = (Evidence(*fields), answer)
    return cases


def valid_reference(target):
    path, _, anchor = target.partition("#")
    source = (GUIDE.parent / path).resolve() if path else GUIDE
    if not source.is_relative_to(ROOT) or not source.is_file():
        return False
    if not anchor:
        return True
    text = source.read_text(encoding="utf-8")
    anchors = set(re.findall(r'<a id="([^"]+)">', text))
    for title in re.findall(r"^#{1,6} (.+)$", text, re.MULTILINE):
        anchors.add(re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-"))
    return anchor in anchors


class HistoryLineageTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")
        cls.cases = read_cases(cls.text)

    def test_distinct_cases_and_decisions(self):
        expected = {
            "Removed": "Deletion explains absence",
            "Gap": "Cause unknown",
            "Namesake": "Check destination",
            "Restored": "Separate histories",
            "Discrepancy": "Escalate suspected loss",
            "Interrupted": "Wait for rejoin",
            "Revoked": "Stop disclosure",
            "Unconfirmed": "Acceptance unknown",
            "Unclear": "Verify lineage",
        }
        self.assertEqual(self.cases.keys(), expected.keys())
        for name, (facts, answer) in self.cases.items():
            with self.subTest(case=name):
                self.assertEqual(answer, expected[name])
                self.assertEqual(decision(facts), answer)

    def test_scope_and_unavailable_results(self):
        for name, (facts, _) in self.cases.items():
            with self.subTest(case=name):
                self.assertEqual(facts.receipt, "missing" if name == "Unconfirmed" else "matched")
        self.assertEqual(self.cases["Namesake"][0][2:], ("B", "unknown", "unknown"))
        self.assertEqual(self.cases["Restored"][0].later, "earlier checkpoint")
        self.assertEqual(self.cases["Gap"][0].later, "incomplete")
        self.assertEqual(self.cases["Unclear"][0].lineage, "unknown")
        for name, status in (("Revoked", "denied"), ("Interrupted", "partial")):
            facts, _ = self.cases[name]
            self.assertEqual(facts.read, status)
            self.assertEqual(facts[2:], ("unknown",) * 3)

    def test_losing_evidence_invalidates_a_conclusion(self):
        for name in ("Removed", "Discrepancy"):
            facts, _ = self.cases[name]
            for field, fallback in (
                ("receipt", "Acceptance unknown"),
                ("read", "Wait for rejoin"),
                ("board", "Check destination"),
                ("lineage", "Verify lineage"),
                ("later", "Cause unknown"),
            ):
                with self.subTest(case=name, missing=field):
                    self.assertEqual(decision(facts._replace(**{field: "unknown"})), fallback)
            self.assertEqual(decision(facts._replace(read="denied")), "Stop disclosure")
            self.assertEqual(decision(facts._replace(lineage="new")), "Separate histories")

    def test_case_rows_cannot_be_duplicated_or_silently_emptied(self):
        row = next(line for line in self.text.splitlines() if line.startswith("| Removed |"))
        for altered in (
            self.text + "\n" + row,
            self.text.replace(row, row.replace("authorized deletion", "")),
            self.text.replace(row, row.replace("matched |", "")),
        ):
            with self.assertRaises(ValueError):
                read_cases(altered)

    def test_local_sources_and_anchors(self):
        references = set(re.findall(r"\]\(([^)]+)\)", self.text))
        required = {
            "../board-user-guide.md#save-and-history",
            "../board-user-guide.md#accessible-options",
            "../board-user-guide.md#permission-recovery",
            "../board-user-guide.md#manual-verification",
            "../specifications/GB-T0-S1-system-contract.md#5-ordering-conflict-idempotency-and-save-semantics",
            "../specifications/GB-T5-S1-persistence-recovery-contract.md#5-distinct-recovery-boundaries",
            "../adr/0300-database-storage-and-recovery.md#d4-snapshots-checkpoints-and-compaction",
            "../adr/0302-observability-backup-and-recovery.md",
            "t13-board-disambiguation.md",
            "t13-save-after-restore.md",
            "operator-restore-rejoin.md#escalation-handoff",
            "../../SECURITY.md",
        }
        self.assertFalse(required - references)
        for target in references:
            with self.subTest(target=target):
                self.assertTrue(valid_reference(target))
        self.assertFalse(valid_reference("../board-user-guide.md#missing-history-control"))
        self.assertFalse(valid_reference("missing-guide.md"))


if __name__ == "__main__":
    unittest.main()
