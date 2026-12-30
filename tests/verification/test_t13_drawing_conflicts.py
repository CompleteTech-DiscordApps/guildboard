"""Check the local two-editor walkthrough and its linked guide claims."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/verification/t13-drawing-conflicts.md"
GUIDE = ROOT / "docs/board-user-guide.md"
BRANCHES = (
    "## Peer edit arrives before acceptance",
    "## Peer edit arrives after acceptance",
    "## Peer deletes the selected object",
)


def local_links(text, source):
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        path, _, fragment = target.partition("#")
        if "://" in path or path.startswith("mailto:"):
            continue
        destination = (source.parent / unquote(path)).resolve() if path else source
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            content = destination.read_text(encoding="utf-8")
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*$", content, re.M):
                slug = re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
                headings.add(slug)
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


def table_rows(section):
    rows = []
    for line in section.splitlines():
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if len(cells) == 4 and not all(set(cell) <= {"-", ":", " "} for cell in cells):
            rows.append(cells)
    return rows


class DrawingConflicts(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding="utf-8")
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def test_links_resolve_and_claims_are_linked(self):
        self.assertEqual(local_links(self.text, DOCUMENT), [])
        self.assertIn("[join-and-draw](../board-user-guide.md#join-and-draw)", self.text)
        self.assertIn("[save-and-history](../board-user-guide.md#save-and-history)", self.text)
        self.assertIn("| [join-and-draw](#join-and-draw) | unresolved |", self.guide)
        self.assertIn("| [save-and-history](#save-and-history) | planned |", self.guide)
        self.assertTrue(local_links(self.text + "\n[bad](../board-user-guide.md#not-a-claim)", DOCUMENT))

    def test_each_scenario_has_input_observation_and_recovery(self):
        sections = {}
        for index, heading in enumerate(BRANCHES):
            start = self.text.index(heading) + len(heading)
            end = min((self.text.find(next_heading, start) for next_heading in BRANCHES[index + 1:]
                       if self.text.find(next_heading, start) >= 0), default=len(self.text))
            sections[heading] = self.text[start:end]

        for heading, section in sections.items():
            with self.subTest(branch=heading):
                rows = table_rows(section)
                self.assertGreaterEqual(len(rows), 2)
                for row in rows:
                    if row[0] == "Step":
                        continue
                    self.assertTrue(all(row), row)
                    self.assertGreater(len(row[1]), 20, row)
                    self.assertGreater(len(row[2]), 20, row)
                    self.assertGreater(len(row[3]), 20, row)

    def test_conflict_unknown_and_deletion_recovery_are_distinct(self):
        normalized = " ".join(self.text.split()).lower()
        self.assertIn("confirmed conflict", normalized)
        self.assertIn("outcome is unknown", normalized)
        self.assertIn("does not submit a fresh copy", normalized)
        self.assertIn("tombstone remains", normalized)
        self.assertIn("must not assume an automatic merge", normalized)
        self.assertIn("no ui behavior was observed", normalized)


if __name__ == "__main__":
    unittest.main()
