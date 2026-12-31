"""Offline checks for the synthetic duplicate-name board rehearsal."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / 'docs/verification/t13-board-disambiguation.md'
GUIDE = ROOT / 'docs/board-user-guide.md'
SCENARIOS = (
    'CONFIRMED-EXPLICIT-BOARD',
    'CONFIRMED-CHANGED-DEFAULT',
    'CONFIRMED-RENAMED-BOARD',
    'UNAVAILABLE-FORMER-SELECTION',
    'AMBIGUOUS-CURRENT-CONTEXT',
)


def broken_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        path, _, fragment = target.partition('#')
        if '://' in path or path.startswith('mailto:'):
            continue
        dest = (DOC.parent / unquote(path)).resolve() if path else DOC
        if not dest.is_file():
            broken.append(target)
            continue
        if fragment:
            content = dest.read_text(encoding='utf-8')
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', content, re.M):
                heading = re.sub(r'[^\w\- ]', '', heading.lower())
                headings.add(heading.replace(' ', '-'))
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


class BoardDisambiguationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding='utf-8')

    def test_scenario_table_has_unique_destinations_or_explicit_stop(self):
        table = self.text.split('## Scenario outcomes', 1)[1].split('\n## ', 1)[0]
        for scenario in SCENARIOS:
            with self.subTest(scenario=scenario):
                rows = [line for line in table.splitlines() if f'| {scenario} |' in line]
                self.assertEqual(len(rows), 1)
                row = rows[0]
                self.assertIn('Expected destination:', row)
                if scenario.startswith('UNAVAILABLE') or scenario.startswith('AMBIGUOUS'):
                    self.assertIn('NO WRITE', row)
                    self.assertRegex(row, r'(?i)unresolved|stop')
                else:
                    self.assertRegex(row, r'board record `[^`]+`')
        self.assertIn('#studio', table)
        self.assertIn('#review', table)

    def test_rehearsal_covers_duplicate_names_and_lifecycle_changes(self):
        for phrase in ('same display name', 'default changed', 'renamed board',
                       'former selection', 'current authorized context'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())

    def test_accessibility_checkpoints_and_redacted_example(self):
        for phrase in ('keyboard checkpoint', 'spoken-label checkpoint',
                       'redacted support example', 'screen reader'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())
        self.assertIn('[redacted]', self.text)

    def test_guide_links_resolve(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing.md#nope)'))
        for anchor in ('manage-boards', 'permission-recovery', 'join-and-draw',
                       'manual-verification'):
            with self.subTest(anchor=anchor):
                self.assertRegex(GUIDE.read_text(encoding='utf-8'),
                                 rf'<a id="{re.escape(anchor)}"></a>')

    def test_wording_is_illustrative_and_policy_registers_untouched(self):
        self.assertIn('illustrative', self.text.lower())
        self.assertIn('does not set routing policy', self.text.lower())
        self.assertNotIn('GB-T13-02-02-T1-guide-claims.json', self.text)


if __name__ == '__main__':
    unittest.main()
