"""Synthetic documentation checks for the release correction rehearsal."""

import hashlib
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/releases/correction-rehearsal.md"


class CorrectionRehearsalTests(unittest.TestCase):
    def setUp(self):
        self.text = DOC.read_text(encoding="utf-8")

    def test_synthetic_before_and_after_payloads_have_different_digests(self):
        before = (
            b"Guide: docs/guide.md#retired-heading\n"
            b"Compatibility: all clients supported\n"
            b"Payload: synthetic-before\n"
        )
        after = (
            b"Guide: docs/guide.md#current-heading\n"
            b"Compatibility: legacy adapter not verified\n"
            b"Payload: synthetic-after\n"
        )
        before_digest = hashlib.sha256(before).hexdigest()
        after_digest = hashlib.sha256(after).hexdigest()
        self.assertNotEqual(before_digest, after_digest)
        self.assertIn(before_digest, self.text)
        self.assertIn(after_digest, self.text)
        self.assertIn("not the contract's artifact digest", self.text)

    def test_changed_published_artifact_keeps_original_history(self):
        published_section = self.text.split("## Example B:", 1)[1]
        self.assertIn("remain historical evidence", published_section)
        self.assertIn("Existing history is retained", published_section)
        self.assertIn("read-only retry", published_section)
        self.assertIn("possible commit blindly", published_section)

    def test_missing_approval_stays_pending_and_is_not_publication_authority(self):
        prepublication = self.text.split("## Example A:", 1)[1].split("## Example B:", 1)[0]
        self.assertIn("approval is pending", prepublication)
        self.assertIn("no publication is authorized", prepublication)
        self.assertIn("higher precedence alone is not approval", self.text)

    def test_all_document_local_links_resolve_to_local_files_and_headings(self):
        links = re.findall(r"\[[^\]]+\]\(([^)]+)\)", self.text)
        self.assertTrue(links)
        for target in links:
            with self.subTest(target=target):
                self.assertFalse(target.startswith(("http:", "https:", "//")))
                path_text, _, fragment = target.partition("#")
                path = (DOC.parent / path_text).resolve()
                self.assertTrue(path.is_relative_to(ROOT.resolve()))
                self.assertTrue(path.is_file())
                if fragment:
                    headings = {
                        re.sub(r"[^a-z0-9 -]", "", heading.lower()).strip().replace(" ", "-")
                        for heading in re.findall(r"^#{1,6} +(.+?)\s*#*\s*$", path.read_text(encoding="utf-8"), re.M)
                    }
                    self.assertIn(fragment, headings)


if __name__ == "__main__":
    unittest.main()
