"""Replay the paper exercise using only its synthetic observation cards."""

from itertools import zip_longest
from pathlib import Path
import re
import unittest


GUIDE = Path(__file__).resolve().parents[2] / "docs/verification/operator-storage-readonly.md"

# The observer checks each handoff in order. Edge and read controls are
# deliberately absent because neither supplies evidence for these gates.
GATES = (
    ("Mount", "writable"),
    ("Publication", "verified"),
    ("References", "consistent"),
    ("Receipts", "reconciled"),
    ("Checks", "passed"),
    ("Owner", "approved"),
)


def decision(observations):
    """Return the first unmet prerequisite, including an out-of-order handoff."""
    for required, observed in zip_longest(GATES, observations):
        if required is None:
            return "Hold for review"
        if required != observed:
            return "Hold at " + required[0]
    return "Simulated resume"


def table(document, first_column):
    """Read one named exercise table, keeping column and row order."""
    lines = document.splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith(f"| {first_column} |"))
    header = [cell.strip() for cell in lines[start].strip("|").split("|")]
    rows = {}
    for line in lines[start + 2:]:
        if not line.startswith("|"):
            break
        name, *values = (cell.strip() for cell in line.strip("|").split("|"))
        if name in rows or len(values) != len(header) - 1:
            raise ValueError(f"Duplicate or malformed row: {name}")
        rows[name] = values
    return header[1:], rows


class StorageReadOnlyExercise(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = GUIDE.read_text(encoding="utf-8")

    def test_timeline_preserves_independent_controls_through_the_fault(self):
        columns, rows = table(self.document, "Phase")
        self.assertEqual(columns, ["UTC", "Edge", "SQL read", "Unrelated read", "Asset evidence"])
        self.assertEqual(list(rows), ["Before", "During", "After"])
        times = [row[0] for row in rows.values()]
        self.assertLess(times[0], times[1])
        self.assertLess(times[1], times[2])
        for row in rows.values():
            self.assertEqual(row[1:4], ["green", "ok", "ok"])
        self.assertIn("read-only", rows["During"][-1])
        self.assertIn("DEPENDENCY_UNAVAILABLE", rows["During"][-1])
        self.assertIn("writable", rows["After"][-1])
        self.assertIn("unknown", rows["After"][-1])

    def test_walkthrough_and_handoff_cover_the_ordered_evidence(self):
        steps = self.document.split("## Evidence required before resuming", 1)[1]
        steps = steps.split("## Facilitator cards", 1)[0]
        self.assertEqual(
            re.findall(r"^(\d+)\. \*\*(\w+)\.\*\*", steps, re.M),
            [(str(i), name) for i, (name, _) in enumerate(GATES, 1)],
        )
        _, records = table(self.document, "Work")
        worksheet = self.document.split("## Handoff worksheet", 1)[1]
        _, fields = table(worksheet, "Record")
        self.assertEqual([row.split(",")[0] for row in records], ["P", "Q", "R"])
        for record in ("P", "Q", "R"):
            self.assertTrue(any(field.startswith(record + " ") for field in fields))
        for field in ("source SHA", "decision", "acknowledgment", "defects", "owner"):
            self.assertIn(field, " ".join(fields))

    def test_documented_branches_stop_at_first_unproven_gate(self):
        columns, cards = table(self.document, "Card")
        self.assertEqual(columns, [name for name, _ in GATES] + ["Decision"])
        expected = {
            "Green probe": "Hold at Mount",
            "Invalid configuration": "Hold at Mount",
            "Wrong generation": "Hold at Mount",
            "Writable again": "Hold at Publication",
            "Conflicting bytes": "Hold at Publication",
            "File only": "Hold at References",
            "Dangling reference": "Hold at References",
            "Lost ACK": "Hold at Receipts",
            "Other lineage": "Hold at Receipts",
            "Interrupted check": "Hold at Checks",
            "Denied read leaked": "Hold at Checks",
            "Awaiting decision": "Hold at Owner",
            "Complete": "Simulated resume",
        }
        self.assertEqual(set(cards), set(expected))
        for card, (*evidence, stated) in cards.items():
            with self.subTest(card=card):
                observed = list(zip(columns[:-1], evidence, strict=True))
                self.assertEqual(decision(observed), expected[card])
                self.assertEqual(stated, expected[card])

    def test_later_success_cannot_cover_a_gap_or_reorder_evidence(self):
        self.assertEqual(decision(GATES + (GATES[-1],)), "Hold for review")
        for index, (gate, _) in enumerate(GATES):
            before, after = GATES[:index], GATES[index + 1:]
            with self.subTest(gate=gate):
                hold = "Hold at " + gate
                self.assertEqual(decision(before), hold)
                self.assertEqual(decision(before + after), hold)
                for gap in ("unknown", "stale", "failed"):
                    self.assertEqual(decision(before + ((gate, gap),) + after), hold)
                if after:
                    swapped = before + (after[0], GATES[index]) + after[1:]
                    self.assertEqual(decision(swapped), hold)

    def test_local_sources_and_heading_targets(self):
        links = re.findall(r"\]\(([^)]+)\)", self.document)
        for source in ("../runbooks/README.md", "t5-private-assets.md", "t5-publication-handoff.md"):
            self.assertIn(source, [link.partition("#")[0] for link in links])
        for link in links:
            with self.subTest(link=link):
                path, _, anchor = link.partition("#")
                target = GUIDE.parent / path
                self.assertTrue(target.is_file())
                if anchor:
                    headings = re.findall(r"^#+ (.+)$", target.read_text(encoding="utf-8"), re.M)
                    slugs = [re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-") for h in headings]
                    self.assertIn(anchor, slugs)


if __name__ == "__main__":
    unittest.main()
