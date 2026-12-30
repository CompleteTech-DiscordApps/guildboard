"""Check the offline board-copy guide exercise, not a running product."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-board-copy.md'
BRANCHES = {
    'COPY_CONFIRMED',
    'SOURCE_ASSET_INACCESSIBLE',
    'DESTINATION_WRITE_WITHDRAWN',
    'AMBIGUOUS_RESULT',
    'SOURCE_ACCESS_LOST',
}
ROLES = ('source reader', 'destination administrator', 'viewer')


def broken_links(text):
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
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', content, re.M):
                heading = re.sub(r'[^\w\- ]', '', heading.lower())
                headings.add(heading.replace(' ', '-'))
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


def scenario_rows(text):
    rows = {}
    for line in text.splitlines():
        if not line.startswith('|'):
            continue
        cells = [cell.strip() for cell in line.strip('|').split('|')]
        if len(cells) != 4 or not re.fullmatch(r'`?[A-Z][A-Z_]+`?', cells[0]):
            continue
        key = cells[0].strip('`')
        if key in rows:
            raise ValueError('duplicate scenario: ' + key)
        rows[key] = tuple(cell for cell in cells[1:])
    return rows


class BoardCopyGuide(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_references(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing.md#missing)'))
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))
        self.assertIn('../board-user-guide.md', self.text)
        self.assertIn('../workstreams/T5.md', self.text)

    def test_roles_and_scenario_branches_are_covered(self):
        normalized = ' '.join(self.text.lower().split())
        for role in ROLES:
            with self.subTest(role=role):
                self.assertIn(role, normalized)
        rows = scenario_rows(self.text)
        self.assertTrue(BRANCHES <= set(rows), f'missing branches: {BRANCHES - set(rows)}')
        for branch in BRANCHES:
            with self.subTest(branch=branch):
                source_reader, destination_administrator, viewer = rows[branch]
                self.assertTrue(source_reader)
                self.assertTrue(destination_administrator)
                self.assertTrue(viewer)

    def test_copy_is_distinguished_from_default_and_restore(self):
        normalized = ' '.join(self.text.lower().split())
        for term in ('channel default', 'restore', 'board copy'):
            with self.subTest(term=term):
                self.assertIn(term, normalized)

    def test_real_client_verification_remains_pending(self):
        self.assertRegex(self.text, r'(?i)real (?:discord )?client[^.\n]*(?:pending|remain|unverified)')


if __name__ == '__main__':
    unittest.main()
