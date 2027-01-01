"""Focused local checks for the note-obstruction paper rehearsal."""
import re
import unittest
from pathlib import Path
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/guide-touch-keyboard-obstruction.md"
CASES = {
    "Validation obscured": (
        "field and its error can be reviewed together",
        "otherwise the task is blocked",
    ),
    "Rotation during composition": (
        "preserve the local draft",
        "mark blocked",
    ),
    "Focus disappears": (
        "do not type into an unknown target",
        "is blocked",
    ),
    "Permission changes": (
        "withdraw protected board content when read access is lost",
        "mark the task blocked",
    ),
    "Save is unconfirmed": (
        "matching durable confirmation may be reported as saved",
        "remains unconfirmed",
    ),
    "Cancel safely": (
        "cancellation does not imply save",
        "independent confirmation",
    ),
}
REFERENCES = (
    "../board-user-guide.md#save-and-history",
    "t7-mobile-input.md",
)


def broken_local_links(text):
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        path, _, fragment = target.partition("#")
        if "://" in path or path.startswith("mailto:"):
            continue
        destination = (DOC.parent / unquote(path)).resolve() if path else DOC
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            content = destination.read_text(encoding="utf-8")
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*$", content, re.M):
                slug = re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
                headings.add(slug)
            if unquote(fragment) not in anchors | headings:
                broken.append(target)
    return broken


class TouchKeyboardObstructionGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding="utf-8")

    def test_local_links_resolve_and_missing_link_is_detected(self):
        self.assertEqual(broken_local_links(self.text), [])
        self.assertEqual(broken_local_links(self.text + "\n[bad](missing.md#absent)"),
                         ["missing.md#absent"])
        for reference in REFERENCES:
            with self.subTest(reference=reference):
                self.assertIn(reference, self.text)

    def test_cases_match_independent_expected_outcomes(self):
        table = self.text.split("## Cases and expected outcomes", 1)[1].split("\n## ", 1)[0]
        rows = {name: row.lower() for name, row in re.findall(r"^\| ([^|]+) \|([^\n]+)", table, re.M)}
        for name, phrases in CASES.items():
            with self.subTest(case=name):
                self.assertIn(name, rows)
                for phrase in phrases:
                    self.assertIn(phrase, rows[name])
                self.assertIn("|", rows[name])
        for name in CASES:
            with self.subTest(input_examples=name):
                row = next(line for line in table.splitlines() if line.startswith(f"| {name} |"))
                self.assertEqual(row.count("|"), 5)

    def test_draft_save_blocked_and_external_evidence_are_distinct(self):
        lowered = self.text.lower()
        for phrase in (
            "local note draft",
            "a cancellation is not a save",
            "matching durable confirmation",
            "stays unresolved",
            "does not imply product acceptance",
            "keep physical discord ios and android runs pending",
            "no running guildboard",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, lowered)

    def test_no_platform_specific_gesture_is_prescribed(self):
        self.assertIn("do not prescribe a gesture", self.text.lower())
        self.assertIn("using the available touch interaction", self.text.lower())
        self.assertIn("using available keyboard navigation", self.text.lower())


if __name__ == "__main__":
    unittest.main()
