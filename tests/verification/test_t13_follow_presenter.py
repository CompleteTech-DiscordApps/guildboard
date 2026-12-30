"""Check the local links and handoffs in an offline T13 presentation exercise."""
from pathlib import Path
import re
from urllib.parse import unquote
import unittest

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-follow-presenter.md'
EXPECTED = {
    'VIEWER-JOIN': 'PERSONAL VIEW; FOLLOW STATUS AVAILABLE',
    'UNFOLLOW': 'PERSONAL VIEW RESTORED',
    'PAN-AWAY': 'FOLLOWING ENDS; LOCAL PAN ONLY',
    'REJOIN': 'CURRENT PRESENTER VIEW; NO WRITE AUTHORITY IMPLIED',
    'PRESENTER-LOST': 'PRESENTATION ENDED OR CHANGED; REJOIN STATE REQUIRED',
    'VIEWER-EDIT': 'DENIED UNLESS CURRENT WRITE AUTHORITY EXISTS',
    'WRITER-EDIT': 'ALLOW ONLY WITH CURRENT WRITE AUTHORITY AND OPEN MODE',
    'MODE-INTERRUPTED': 'UNKNOWN TRANSITION; REFRESH BEFORE RETRY',
}


def links_broken(text):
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
                slug = re.sub(r'[^\w\- ]', '', heading.lower()).replace(' ', '-')
                headings.add(slug)
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


def handoff_rows(text):
    section = text.split('## Scenario handoffs', 1)[1].split('## Observation record', 1)[0]
    found = {}
    for line in section.splitlines():
        if line.startswith('| ') and not re.match(r'^\|\s*:?-{3,}', line):
            cells = [cell.strip() for cell in line.strip('|').split('|')]
            if cells and cells[0] in EXPECTED:
                if cells[0] in found:
                    raise ValueError('duplicate scenario: ' + cells[0])
                found[cells[0]] = cells[1]
    return found


class FollowPresenterExerciseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_links(self):
        self.assertEqual(links_broken(self.text), [])
        self.assertTrue(links_broken(self.text + '\n[bad](missing.md#nope)'))
        self.assertTrue(links_broken(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))

    def test_complete_scenario_handoffs(self):
        self.assertEqual(handoff_rows(self.text), EXPECTED)
        for key, outcome in EXPECTED.items():
            changed = self.text.replace(f'| {key} | {outcome} |', '', 1)
            with self.subTest(missing=key):
                self.assertNotEqual(handoff_rows(changed), EXPECTED)

    def test_observation_table_separates_channels(self):
        self.assertIn('| Scenario | Visible state | Focus | Spoken feedback | Accepted board effects |', self.text)
        for outcome in ('VIEWER-EDIT', 'WRITER-EDIT', 'MODE-INTERRUPTED'):
            self.assertIn(outcome, self.text)

    def test_t6_t7_limits_and_provisional_status(self):
        for anchor in ('#lock-and-modes', '#join-and-draw', '#accessible-options'):
            self.assertIn(anchor, self.text)
        normalized = ' '.join(self.text.lower().split())
        self.assertIn('not proven', normalized)
        self.assertIn('no successful assistive technology test', normalized)


if __name__ == '__main__':
    unittest.main()
