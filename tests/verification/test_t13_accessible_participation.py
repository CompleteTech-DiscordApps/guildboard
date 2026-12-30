"""Check the accessible participation rehearsal as documentation, not product UX."""

from pathlib import Path
import re
import unittest
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/verification/t13-accessible-participation.md"
FIXTURE = ROOT / "research-fixtures/t7-shell/shell.test.mjs"


def broken_links(text):
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        path, _, fragment = target.partition("#")
        if "://" in path or path.startswith("mailto:"):
            continue
        destination = (DOCUMENT.parent / unquote(path)).resolve() if path else DOCUMENT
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


class AccessibleParticipation(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding="utf-8")
        cls.lower = cls.text.casefold()

    def test_local_links_and_named_fixture_exist(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + "\n[bad](missing.md#missing)"))
        self.assertTrue(FIXTURE.is_file())
        self.assertIn("shell.test.mjs", self.text)

    def test_rehearsal_covers_participant_and_moderator_task(self):
        for alternatives in (
            ("participant", "reader"),
            ("moderator", "organizer"),
            ("current board", "intended board"),
            ("read status", "read access"),
            ("note", "object"),
            ("request",),
            ("outcome", "decision"),
            ("saved", "durable"),
        ):
            with self.subTest(coverage=alternatives):
                self.assertTrue(any(term in self.lower for term in alternatives), alternatives)

    def test_keyboard_and_screen_reader_observations_are_manual(self):
        for term in ("keyboard", "screen reader", "focus", "announce"):
            with self.subTest(term=term):
                self.assertIn(term, self.lower)
        self.assertIn("future manual run", self.lower)
        self.assertIn("not observed product behavior", self.lower)

    def test_access_loss_and_unsupported_drawing_have_safe_branches(self):
        for term in ("revok", "withdraw", "restricted", "accessible equivalent", "fallback"):
            with self.subTest(term=term):
                self.assertIn(term, self.lower)
        self.assertRegex(self.lower, r"(do not|don't|never).{0,100}(borrow|share).{0,60}(permission|access)")

    def test_help_request_protects_restricted_content(self):
        self.assertRegex(self.lower, r"(ask|request).{0,100}(help|assistance)")
        for term in ("board content", "restricted content", "credentials", "authorized channel"):
            with self.subTest(term=term):
                self.assertIn(term, self.lower)

    def test_synthetic_fixture_is_not_product_or_assistive_technology_proof(self):
        for term in ("synthetic", "simulated", "not observed", "not verified", "unrun"):
            with self.subTest(term=term):
                self.assertIn(term, self.lower)
        self.assertIn("synthetic fixture does not verify product behavior or screen-reader speech", self.lower)


if __name__ == "__main__":
    unittest.main()
