"""Check the provisional export and deletion walkthrough against its sources."""

from pathlib import Path
import re
import unittest
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/verification/t13-export-privacy.md"
PRIVACY = ROOT / "docs/privacy-disclosure-draft.md"
T9 = ROOT / "docs/specifications/GB-T9-S1-security-privacy-contract.md"


def broken_links(text):
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        path, _, fragment = target.partition("#")
        if "://" in path or path.startswith("mailto:"):
            continue
        dest = (DOCUMENT.parent / unquote(path)).resolve() if path else DOCUMENT
        if not dest.is_file():
            broken.append(target)
            continue
        if fragment:
            content = dest.read_text(encoding="utf-8")
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*$", content, re.M):
                # GitHub heading anchors remove punctuation (including dots in
                # GB IDs), then join whitespace with hyphens.
                heading = re.sub(r"[^\w\- ]", "", heading.lower())
                headings.add(re.sub(r"\s+", "-", heading.strip()))
            if unquote(fragment) not in anchors | headings:
                broken.append(target)
    return broken


class ExportPrivacyWalkthroughTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = DOCUMENT.read_text(encoding="utf-8")
        cls.privacy = PRIVACY.read_text(encoding="utf-8")
        cls.t9 = T9.read_text(encoding="utf-8")

    def test_source_links_resolve(self):
        self.assertEqual(broken_links(self.document), [])
        self.assertTrue(broken_links(self.document + "\n[bad](missing.md#missing)"))

    def test_walkthrough_names_the_three_sources_and_evidence_status(self):
        for source in ("../board-user-guide.md", "../privacy-disclosure-draft.md", "../workstreams/T9.md"):
            with self.subTest(source=source):
                self.assertIn(source, self.document)
        normalized = " ".join(self.document.split()).casefold()
        self.assertIn("synthetic", normalized)
        self.assertIn("product verification: pending", normalized)
        self.assertIn("not establish", normalized)

    def test_lifecycle_rows_follow_privacy_and_t9_source_rules(self):
        rows = {}
        for key, situation, outcome, next_step in re.findall(
            r"^\| `([A-Z-]+)` \| (.*?) \| (.*?) \| (.*?) \|$", self.document, re.M
        ):
            rows[key] = " ".join((situation, outcome, next_step)).casefold()
        self.assertEqual(set(rows), {"PENDING-EXPORT", "ACCESS-LOST", "DELIVERED-COPY", "RETAINED-BACKUP"})
        checks = {
            "PENDING-EXPORT": ("not yet a completed external copy", "does not prove success or failure"),
            "ACCESS-LOST": ("interrupted download", "cannot establish whether all earlier bytes arrived"),
            "DELIVERED-COPY": ("outside guildboard's control", "cannot remove a copy already delivered"),
            "RETAINED-BACKUP": ("remain isolated", "no retention duration"),
        }
        for key, phrases in checks.items():
            for phrase in phrases:
                with self.subTest(key=key, phrase=phrase):
                    self.assertIn(phrase, rows[key])

    def test_lifecycle_scenarios_match_documented_distinctions(self):
        normalized = " ".join(self.document.split()).casefold()
        for terms in (
            ("pending", "temporary", "export"),
            ("interrupted", "access"),
            ("external", "copy"),
            ("backup", "retained"),
        ):
            with self.subTest(distinction=terms):
                self.assertTrue(all(term in normalized for term in terms))

        privacy = " ".join(self.privacy.split()).casefold()
        t9 = " ".join(self.t9.split()).casefold()
        self.assertIn("already downloaded or otherwise delivered", privacy)
        self.assertIn("outside guildboard's control", privacy)
        self.assertIn("temporary exports", t9)
        self.assertIn("external copies already delivered", t9)
        self.assertIn("restricted restore access", t9)
        self.assertIn("isolated", normalized)

    def test_example_does_not_settle_unknown_export_or_delete_policy(self):
        normalized = " ".join(self.document.split()).casefold()
        for group in (("request route", "request channel"), ("retention period", "retention"), ("label", "status")):
            with self.subTest(undecided=group):
                self.assertTrue(any(term in normalized for term in group))
        self.assertIn("undecided", normalized)
        self.assertIn("remain pending", normalized)
        self.assertIn("request route", " ".join(self.privacy.split()).casefold())
        self.assertIn("retention periods", " ".join(self.privacy.split()).casefold())

    def test_keyboard_checks_and_safe_escalation_are_present(self):
        normalized = " ".join(self.document.split()).casefold()
        for term in ("keyboard", "focus", "credentials", "private reporting route"):
            with self.subTest(term=term):
                self.assertIn(term, normalized)
        self.assertIn("minimum redacted facts", normalized)
        self.assertIn("board content", normalized)
        self.assertIn("credentials", normalized)


if __name__ == "__main__":
    unittest.main()
