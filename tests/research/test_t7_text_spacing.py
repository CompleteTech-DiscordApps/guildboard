"""Cross-check the T7 text-spacing exercise against its shell and T12 rows."""
import json
from html.parser import HTMLParser
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/t7-text-spacing.md"
SHELL = ROOT / "research-fixtures/t7-shell/index.html"
MATRIX = ROOT / "docs/verification/t12-regression-matrix.json"


class Controls(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.by_id = {}
        self.text = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.by_id[attrs["id"]] = (tag, attrs)

    def handle_data(self, data):
        self.text.append(data)


class TextSpacingExerciseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")
        cls.parser = Controls()
        cls.parser.feed(SHELL.read_text(encoding="utf-8"))
        cls.matrix = json.loads(MATRIX.read_text(encoding="utf-8"))

    def test_guide_links_and_names_every_exercised_control(self):
        for identifier in (
            "note-text", "note-x", "save", "save-status", "save-error",
            "accept", "board-details", "details-dialog", "details-close",
        ):
            with self.subTest(control=identifier):
                self.assertIn(identifier, self.parser.by_id)
                self.assertIn(f"#{identifier}", self.guide)
        self.assertIn("Return accepted receipt", self.guide)
        self.assertIn("Waiting for a simulated receipt.", self.guide)
        self.assertIn("Enter 1 to 80 characters of note text.", self.guide)

    def test_required_spacing_values_and_reset_are_documented(self):
        for value in ("1.5", "2em", "0.12em", "0.16em"):
            with self.subTest(value=value):
                self.assertIn(value, self.guide)
        self.assertIn("remove the temporary style override", self.guide)
        self.assertIn("200%", self.guide)
        self.assertIn("320 CSS px", self.guide)

    def test_each_trial_records_expected_and_observed_accessibility_failures(self):
        for term in ("clipped content", "obscured focus", "inaccessible controls",
                     "Expected", "Observed", "pending human review"):
            with self.subTest(term=term):
                self.assertIn(term.lower(), self.guide.lower())
        for state in ("long valid note", "validation error", "pending save", "details dialog"):
            with self.subTest(state=state):
                self.assertIn(state.lower(), self.guide.lower())

    def test_t12_real_client_accessibility_rows_remain_blocked(self):
        rows = {row["id"]: row for row in self.matrix["rows"] if row["id"].startswith("accessibility-")}
        self.assertTrue(rows)
        self.assertIn("accessibility-chromium", rows)
        for row in rows.values():
            with self.subTest(row=row["id"]):
                self.assertEqual("real_discord", row["class"])
                self.assertEqual("blocked", row["status"])
                self.assertTrue({"keyboard", "manual-at", "screen-reader"}.issubset(row["cases"]))
                self.assertIn("qualifying receipt unavailable", row["limitation"])
        self.assertIn("T12", self.guide)
        self.assertIn("GB-T13.G3", self.guide)


if __name__ == "__main__":
    unittest.main()
