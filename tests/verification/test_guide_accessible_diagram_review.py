"""Offline checks for the synthetic accessible diagram review worksheet."""

from pathlib import Path
import re
import unittest
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/guide-accessible-diagram-review.md"
OBJECTS = ("OBJ-17", "OBJ-42", "IMG-08", "REL-09")


def broken_links(text):
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        path, _, fragment = target.partition("#")
        if "://" in path or path.startswith("mailto:"):
            continue
        dest = (DOC.parent / unquote(path)).resolve() if path else DOC
        if not dest.is_file():
            broken.append(target)
            continue
        if fragment:
            content = dest.read_text(encoding="utf-8")
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*$", content, re.M):
                heading = re.sub(r"[^\w\- ]", "", heading.lower())
                headings.add(heading.replace(" ", "-"))
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


class AccessibleDiagramReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding="utf-8")

    def test_object_references_are_unique_and_unambiguous(self):
        table = self.text.split("## Synthetic diagram record", 1)[1].split("\n## ", 1)[0]
        for ref in OBJECTS:
            with self.subTest(reference=ref):
                rows = [line for line in table.splitlines() if line.startswith(f"| `{ref}`")]
                self.assertEqual(len(rows), 1)
        self.assertIn("Intake valve", table)
        self.assertIn("Intake valves", table)
        self.assertIn("Receives water from the north pipe", table)
        self.assertIn("Pair of reserve valves for maintenance", table)

    def test_authored_image_description_and_missing_relation_meaning_are_explicit(self):
        record = self.text.split("## Synthetic diagram record", 1)[1].split("\n## ", 1)[0]
        self.assertIn("Authored description:", record)
        relation = next(line for line in record.splitlines() if "`REL-09`" in line)
        self.assertIn("`OBJ-17` → endpoint `OBJ-42`", relation)
        self.assertIn("Meaning missing", relation)
        self.assertIn("does not say whether", relation)

    def test_author_and_reader_have_distinct_outcome_tasks(self):
        author = self.text.split("## Author task", 1)[1].split("\n## ", 1)[0]
        reader = self.text.split("## Reader task", 1)[1].split("\n## ", 1)[0]
        self.assertIn("Work from source knowledge", author)
        self.assertIn("Without looking at coordinates", reader)
        self.assertIn("leave it unresolved", author)
        self.assertIn("mark this task unresolved", reader)
        self.assertIn("OBJ-17` → `OBJ-42", author)
        self.assertIn("OBJ-17` → `OBJ-42", reader)
        self.assertIn("missing non-spatial alternative", reader)

    def test_outcome_table_and_non_equivalence_limits(self):
        outcomes = self.text.split("## Expected exercise outcomes", 1)[1].split("\n## ", 1)[0]
        for phrase in ("Correct similar-name object", "Relation direction", "Relation meaning",
                       "Image description", "Missing alternative"):
            with self.subTest(outcome=phrase):
                self.assertIn(phrase, outcomes)
        self.assertIn("does not establish", self.text)
        self.assertIn("no equivalence claim is made", self.text)

    def test_links_to_board_guide_and_t7_research_resolve_locally(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + "\n[broken](missing.md#nope)"))
        self.assertIn("../board-user-guide.md#accessible-options", self.text)
        self.assertIn("../research/t7-accessibility-research.md#practical-accessible-alternatives", self.text)


if __name__ == "__main__":
    unittest.main()
