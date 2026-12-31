"""Check the provisional board-creation recovery walkthrough only."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-board-creation.md'
EXPECTED = {
    'CONFIRMED': 'Creation confirmed for that operation',
    'REFUSED': 'Creation refused',
    'UNKNOWN': 'Outcome unknown; do not repeat',
    'SAME-TITLE': 'Title match does not settle outcome',
    'EMPTY-LIST': 'Absence from list does not settle outcome',
    'INCOMPLETE-LIST': 'Incomplete list does not settle outcome',
    'GUILD-CHANGED': 'Do not recover in a different guild',
    'ACCESS-LOST': 'Outcome remains unknown; ask an authorized operator',
    'COVERAGE-UNKNOWN': 'Outcome remains unknown; do not create again',
}


def decision_rows(text):
    found = {}
    for line in text.splitlines():
        cells = [cell.strip() for cell in line.strip().strip('|').split('|')]
        if len(cells) >= 3 and cells[0] in EXPECTED:
            if cells[0] in found:
                raise ValueError('duplicate decision: ' + cells[0])
            found[cells[0]] = ' '.join(cells[1:])
    return found


def broken_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        path, _, fragment = target.partition('#')
        if '://' in path or path.startswith('mailto:'):
            continue
        destination = (DOCUMENT.parent / unquote(path)).resolve() if path else DOCUMENT
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            content = destination.read_text(encoding='utf-8')
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', content, re.M):
                slug = re.sub(r'[^\w\- ]', '', heading.lower()).replace(' ', '-')
                headings.add(slug)
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


class BoardCreationWalkthrough(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_links_and_required_synthetic_branches(self):
        self.assertEqual(broken_links(self.text), [])
        rows = decision_rows(self.text)
        self.assertEqual(set(rows), set(EXPECTED))
        for key, outcome in EXPECTED.items():
            with self.subTest(scenario=key):
                self.assertIn(outcome.lower(), rows[key].lower())

    def test_title_match_never_establishes_creation_or_licenses_duplicate(self):
        rows = decision_rows(self.text)
        same_title = rows['SAME-TITLE'].lower()
        self.assertIn('two', same_title)
        self.assertIn('title', same_title)
        self.assertRegex(same_title, r'(?:does not|cannot|never).{0,50}(?:prove|confirm|settle)')
        self.assertRegex(same_title, r"(?:do not|don't|never).{0,60}(?:duplicate|create again|repeat)")

        title_removed = self.text.replace('Title match does not settle outcome',
                                          'Result not established', 1)
        self.assertNotIn(EXPECTED['SAME-TITLE'].lower(), decision_rows(title_removed)['SAME-TITLE'].lower())
        missing_same_title = self.text.replace(next(
            line for line in self.text.splitlines() if line.startswith('| SAME-TITLE |')), '', 1)
        with self.assertRaises(AssertionError):
            self.assertEqual(set(decision_rows(missing_same_title)), set(EXPECTED))

    def test_incomplete_evidence_stays_unknown_and_requires_authorized_recovery(self):
        lowered = self.text.lower()
        for phrase in ('operation identity', 'current guild', 'current read', 'authoritative',
                       'do not infer', 'ask an authorized operator',
                       'no row describes an observed'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, lowered)
        self.assertIn('coverage', rows_text := ' '.join(decision_rows(self.text).values()).lower())
        self.assertIn('unknown', rows_text)


if __name__ == '__main__':
    unittest.main()
