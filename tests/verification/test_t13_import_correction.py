"""Check the provisional import correction walkthrough against local fixture evidence."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-import-correction.md'
FIXTURE = ROOT / 'research-fixtures/canvas/import-review.mjs'
FIXTURE_TEST = ROOT / 'research-fixtures/canvas/import-review.test.mjs'
PARSER = ROOT / 'packages/canvas/src/import-content.ts'
BOUNDS_TEST = ROOT / 'tests/engineering/import-unicode-bounds.test.mjs'
T5 = ROOT / 'docs/specifications/GB-T5-S1-persistence-recovery-contract.md'

DECISIONS = {
    'UNSUPPORTED': ('preserve', 'original'),
    'ASSETS': ('unresolved', 'asset'),
    'OVER-BUDGET': ('payload_too_large', 'copy'),
    'ACCESS-LOST': ('access', 'preview'),
    'UNKNOWN-ATTEMPT': ('unknown', 'retry'),
}


def local_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        path, _, fragment = target.partition('#')
        if '://' in path or path.startswith('mailto:'):
            continue
        dest = (DOCUMENT.parent / unquote(path)).resolve() if path else DOCUMENT
        if not dest.is_file():
            broken.append(target)
            continue
        if fragment:
            content = dest.read_text(encoding='utf-8')
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = {
                re.sub(r'[^\w\- ]', '', heading.lower()).replace(' ', '-')
                for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', content, re.M)
            }
            if unquote(fragment) not in anchors | headings:
                broken.append(target)
    return broken


def decision_rows(text):
    rows = {}
    for key, decision, stop in re.findall(
        r'^\|\s*(UNSUPPORTED|ASSETS|OVER-BUDGET|ACCESS-LOST|UNKNOWN-ATTEMPT)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$',
        text,
        re.M,
    ):
        if key in rows:
            raise ValueError(f'duplicate decision: {key}')
        rows[key] = (decision.strip(), stop.strip())
    return rows


class ImportCorrection(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_references_resolve_to_the_review_fixture_and_contract(self):
        self.assertEqual(local_links(self.text), [])
        for phrase in ('import-review.mjs', 'board-user-guide.md',
                       'GB-T5-S1-persistence-recovery-contract.md'):
            with self.subTest(reference=phrase):
                self.assertIn(phrase, self.text)
        self.assertIn('projectImportReview', FIXTURE.read_text(encoding='utf-8'))
        self.assertIn('unresolvedAssets', FIXTURE.read_text(encoding='utf-8'))
        self.assertIn('UNSUPPORTED_VERSION', FIXTURE_TEST.read_text(encoding='utf-8'))
        self.assertIn('PAYLOAD_TOO_LARGE', PARSER.read_text(encoding='utf-8'))
        self.assertIn('exact UTF-8 byte limit', BOUNDS_TEST.read_text(encoding='utf-8'))
        self.assertIn('Status: proposed', T5.read_text(encoding='utf-8'))

    def test_decision_table_separates_the_five_refusal_cases(self):
        rows = decision_rows(self.text)
        self.assertEqual(set(rows), set(DECISIONS))
        for case, required in DECISIONS.items():
            with self.subTest(case=case):
                combined = ' '.join(rows[case]).lower()
                for word in required:
                    self.assertIn(word, combined)
        self.assertTrue(all(rows.values()))

    def test_walkthrough_preserves_original_and_checks_destination(self):
        for phrase in ('original', 'destination', 'separate copy', 'same content'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())
        self.assertIn('Do not retry', self.text)
        self.assertIn('unknown', self.text.lower())

    def test_accessible_alternative_and_privacy_safe_handoff(self):
        for phrase in ('text summary', 'alternative for understanding', 'screen-reader',
                       'private route', 'credentials', 'account or guild identifiers'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())

    def test_walkthrough_does_not_claim_product_support_or_repair_tools(self):
        normalized = ' '.join(self.text.lower().split())
        for phrase in ('provisional', 'does not document a shipped import flow', 'no runnable application',
                       'does not prove that any particular file format is supported'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, normalized)
        self.assertNotRegex(normalized, r'guildboard supports? (?:\.\w+|json|png|jpeg) imports')


if __name__ == '__main__':
    unittest.main()
