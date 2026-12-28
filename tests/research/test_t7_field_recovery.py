"""Keep the manual recovery walkthrough aligned with the local shell fixture."""
from html.parser import HTMLParser
from pathlib import Path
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
                                           (), ("`35`",), ("`Planning note`", "`20`"),
                                           ("`0.5`",), ("`0`", "`100`"))):
        row = next(line for line in rows if line.startswith(marker))
        if not all(example in row for example in examples):
            raise ValueError(f"missing example in {marker}")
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
