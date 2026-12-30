"""Focused checks for the editable T13 release-notes body worksheet."""

from pathlib import Path
import re
import unittest

from scripts.release import stage_candidate


ROOT = Path(__file__).resolve().parents[2]
WORKBOOK = ROOT / "docs/releases/notes-review-workbook.md"


def example_body(raw):
    start = b"<!-- example-body:start -->"
    end = b"<!-- example-body:end -->"
    if raw.count(start) != 1 or raw.count(end) != 1:
        raise AssertionError("workbook must have one marked example body")
    body = raw.split(start, 1)[1].split(end, 1)[0]
    # The markers are on their own lines; keep the body bytes, including final LF.
    if body.startswith(b"\n"):
        body = body[1:]
    if body.endswith(b"\n"):
        body = body[:-1]
    return body


class NotesWorkbookTests(unittest.TestCase):
    def setUp(self):
        self.raw = WORKBOOK.read_bytes()
        self.body = example_body(self.raw)

    def test_example_body_is_accepted_and_header_is_generated_separately(self):
        stage_candidate.utf8_notes(self.body)
        self.assertFalse(self.body.startswith(b"Version: "))
        with self.assertRaisesRegex(stage_candidate.Invalid, "^notes$"):
            stage_candidate.utf8_notes(b"\xff")
        with self.assertRaisesRegex(stage_candidate.Invalid, "^notes$"):
            stage_candidate.utf8_notes(self.body + b"\x00")

    def test_local_markdown_references_resolve(self):
        text = self.raw.decode("utf-8")
        links = re.findall(r"\[[^\]]*\]\(([^)]+)\)", text)
        self.assertTrue(links, "workbook should cite local evidence or guidance")
        for target in links:
            with self.subTest(target=target):
                if target.startswith(("https://", "http://", "mailto:")):
                    continue
                path_text, _, fragment = target.partition("#")
                path = (WORKBOOK.parent / path_text).resolve()
                self.assertTrue(path.is_file(), f"missing local reference: {target}")
                if fragment:
                    referenced = path.read_text(encoding="utf-8")
                    anchors = set(re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", referenced, re.M))
                    slug = re.sub(r"[^a-z0-9 -]", "", fragment.lower()).replace(" ", "-")
                    self.assertIn(slug, {a.lower().replace(" ", "-") for a in anchors},
                                  f"missing heading anchor for {target}")


if __name__ == "__main__":
    unittest.main()
