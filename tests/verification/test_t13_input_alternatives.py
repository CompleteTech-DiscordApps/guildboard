from html.parser import HTMLParser
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/t13_input_alternatives.md"
SHELL = ROOT / "research-fixtures/t7-shell/index.html"
OUTLINE = ROOT / "docs/research/t7-outline-prototype.html"


class Controls(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.ids = set()
        self.labels = {}
        self._label_for = None
        self._label_text = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if attrs.get("id"):
            self.ids.add(attrs["id"])
        if tag == "label":
            self._label_for = attrs.get("for")
            self._label_text = []

    def handle_data(self, data):
        if self._label_for is not None:
            self._label_text.append(data)

    def handle_endtag(self, tag):
        if tag == "label" and self._label_for is not None:
            self.labels[self._label_for] = " ".join("".join(self._label_text).split())
            self._label_for = None


def parse_controls(source):
    parser = Controls()
    parser.feed(source)
    parser.close()
    return parser


class InputAlternativesTests(unittest.TestCase):
    def test_guide_names_resolve_to_fixture_controls_and_labels(self):
        guide = GUIDE.read_text()
        shell = parse_controls(SHELL.read_text())
        outline = parse_controls(OUTLINE.read_text())
        for control_id in ("note-text", "note-x", "save", "accept", "interrupt", "reconnect", "details-close"):
            with self.subTest(fixture="T7 shell", control=control_id):
                self.assertIn(control_id, guide)
                self.assertIn(control_id, shell.ids)
        for field_id, label in (("note-text", "Note text"), ("note-x", "Horizontal position")):
            self.assertEqual(shell.labels.get(field_id), label)
            self.assertIn(label, guide)
        for control_id in ("object-text", "object-x", "object-y", "queue", "accept", "reject", "revoke", "disconnect", "reconnect", "verify"):
            with self.subTest(fixture="outline", control=control_id):
                self.assertIn(control_id, guide)
                self.assertIn(control_id, outline.ids)
        for field_id, label in (("object-text", "Object text"), ("object-x", "Horizontal position"), ("object-y", "Vertical position")):
            self.assertEqual(outline.labels.get(field_id), label)
            self.assertIn(label, guide)

    def test_renamed_control_is_reported_as_missing(self):
        source = SHELL.read_text().replace('id="note-x"', 'id="position-x"', 1)
        parsed = parse_controls(source)
        self.assertNotIn("note-x", parsed.ids)
        self.assertIn("position-x", parsed.ids)
        self.assertEqual(parsed.labels.get("note-x"), "Horizontal position")
        self.assertNotIn("position-x", GUIDE.read_text())

    def test_guide_keeps_fixture_and_unrun_boundaries_explicit(self):
        guide = GUIDE.read_text().lower()
        for phrase in ("synthetic", "planned application behavior", "not run", "safe stopping point", "accepted", "draft"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, guide)


if __name__ == "__main__":
    unittest.main()
