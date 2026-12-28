"""Keep the manual recovery walkthrough aligned with the local shell fixture."""
from html.parser import HTMLParser
from pathlib import Path
import json
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "research-fixtures/t7-shell/index.html"
GUIDE = ROOT / "docs/verification/t7-field-recovery.md"


class Elements(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.ids = {}
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids[attrs["id"]] = (tag, attrs)


def validate_guide(guide, fixture):
    """Validate the ordered, reviewable fixture references and examples."""
    elements = Elements(fixture).ids
    for ident in ("note-text", "note-x", "save", "save-error", "accepted-revision"):
        if ident not in elements or f"`{ident}`" not in guide:
            raise ValueError(f"missing fixture reference: {ident}")
    x = elements["note-x"][1]
    if (x.get("type"), x.get("min"), x.get("max"), x.get("step")) != ("number", "0", "100", "1"):
        raise ValueError("position constraints changed")
    if elements["save-error"][1].get("role") != "alert":
        raise ValueError("alert changed")
    for message in ("Enter 1 to 80 characters of note text.",
                    "Enter a whole-number position from 0 to 100."):
        if message not in fixture or message not in guide:
            raise ValueError("error message changed")
    expected = [
        "| 1 | Set both |", "| 2 | Submit both invalid |",
        "| 3 | Correct text only |", "| 4 | Submit position invalid |",
        "| 5 | Correct position |", "| 6 | Restore originals |",
        "| 7 | Fractional control |", "| 8 | Endpoint controls |",
    ]
    offsets = [guide.find(row) for row in expected]
    if -1 in offsets or offsets != sorted(offsets) or len(set(offsets)) != len(offsets):
        raise ValueError("recovery sequence changed")
    rows = [line for line in guide.splitlines() if line.startswith("| ")]
    for marker, examples in zip(expected, (("`101`",), (), ("`Review note`", "`101`"),
                                           (), ("`35`",), (), ("`0.5`",), ())):
        row = next(line for line in rows if line.startswith(marker))
        if not all(example in row for example in examples):
            raise ValueError(f"missing example in {marker}")
    initial = re.search(r'let accepted = \{ text: ("(?:[^"\\]|\\.)*"), x: (-?\d+), revision: "[^" ]+" \};', fixture)
    if not initial:
        raise ValueError("initial accepted values changed")
    text = json.loads(initial.group(1))
    position = initial.group(2)
    actions = (
        (expected[5], f"Restore text to `{text}` and position to `{position}`."),
        (expected[6], f"Restore position to `{position}`;"),
        (expected[7], f"each endpoint `{x['min']}` and `{x['max']}`."),
    )
    for marker, action in actions:
        row = next(line for line in rows if line.startswith(marker))
        if action not in row:
            raise ValueError(f"incorrect action in {marker}")
    for fragment in ('Number.isInteger(x)', 'x < 0 || x > 100',
                     'input.setAttribute("aria-describedby", error.id)',
                     'input.removeAttribute("aria-invalid")',
                     'input.removeAttribute("aria-describedby")'):
        if fragment not in fixture:
            raise ValueError("fixture validation changed")


class FieldRecoveryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = FIXTURE.read_text(encoding="utf-8")
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def test_documented_sequence_matches_fixture(self):
        validate_guide(self.guide, self.fixture)

    def test_wrong_recovery_examples_are_rejected(self):
        stale_guides = (
            self.guide.replace("each endpoint `0` and `100`", "each endpoint `1` and `100`"),
            self.guide.replace("each endpoint `0` and `100`", "each endpoint `0` and `99`"),
            self.guide.replace("position to `20`. Focus", "position to `21`. Focus"),
            self.guide.replace("Restore position to `20`;", "Restore position to `21`;"),
            self.guide.replace("Restore text to `Planning note`", "Restore text to `Other note`"),
        )
        for index, stale in enumerate(stale_guides):
            with self.subTest(case=index), self.assertRaises(ValueError):
                validate_guide(stale, self.fixture)
        for index, stale in enumerate((self.fixture.replace('x: 20, revision:', 'x: 21, revision:'),
                                       self.fixture.replace('text: "Planning note", x:', 'text: "Other note", x:'))):
            with self.subTest(case=index), self.assertRaises(ValueError):
                validate_guide(self.guide, stale)

    def test_stale_references_are_rejected(self):
        stale_guides = (
            self.guide.replace("`note-x`", "`object-x`"),
            self.guide.replace("Enter a whole-number position from 0 to 100.", "Enter a position."),
            self.guide.replace("| 4 | Submit position invalid |", "| 4 | Submit |"),
        )
        for stale in stale_guides:
            with self.subTest(stale=stale[:100]), self.assertRaises(ValueError):
                validate_guide(stale, self.fixture)
        for stale in (self.fixture.replace('max="100"', 'max="99"'),
                      self.fixture.replace('step="1"', 'step="any"')):
            with self.subTest(stale=stale[:100]), self.assertRaises(ValueError):
                validate_guide(self.guide, stale)


if __name__ == "__main__":
    unittest.main()
