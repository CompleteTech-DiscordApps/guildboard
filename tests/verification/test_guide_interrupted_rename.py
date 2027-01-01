"""Offline checks for the synthetic interrupted-rename rehearsal."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / 'docs/verification/guide-interrupted-rename.md'
GUIDE = ROOT / 'docs/board-user-guide.md'
SCENARIOS = (
    'Confirmed rename',
    'Denied rename',
    'Response lost',
    'Bo chooses another name',
    'Rin loses access before verification',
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


class InterruptedRenameGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding='utf-8')

    def test_local_guide_anchors_resolve(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing.md#nope)'))
        guide = GUIDE.read_text(encoding='utf-8')
        for anchor in ('manage-boards', 'permission-recovery'):
            with self.subTest(anchor=anchor):
                self.assertRegex(guide, rf'<a id="{re.escape(anchor)}"></a>')

    def test_each_interruption_scenario_has_safe_handling(self):
        table = self.text.split('## Walk-through', 1)[1].split('\n## ', 1)[0]
        for scenario in SCENARIOS:
            with self.subTest(scenario=scenario):
                self.assertIn(scenario.lower(), table.lower())
        for phrase in ('do not send the rename again', 'do not repeat the request',
                       'stop', 'current authorized', 'authoritative state'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, table.lower())

    def test_lost_response_requires_terminal_evidence_before_retry(self):
        table = self.text.split('## Walk-through', 1)[1].split('\n## ', 1)[0]
        response_lost = next(row for row in table.splitlines()
                             if '| Response lost |' in row)
        lower = response_lost.lower()
        for phrase in ('title readback alone', 'still in flight',
                       'later commits', 'another administrator',
                       'terminal result tied to ada\'s original request',
                       'ordering guarantee', 'keep it unresolved, stop',
                       'no further rename attempt'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, lower)
        self.assertNotIn('if it confirms launch notes, the first attempt did not take effect', lower)

    def test_keyboard_spoken_feedback_and_blank_evidence_are_present(self):
        for phrase in ('keyboard only', 'screen-reader user', 'spoken status',
                       'product observation was made in this offline rehearsal'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())
        sheet = self.text.split('## Unfilled evidence sheet', 1)[1]
        self.assertRegex(sheet, r'\|\s*Scenario\s*\|[^\n]*Candidate revision')
        self.assertIn('| Confirmed rename |  |  |', sheet)
        self.assertIn('| Access disappears before verification |  |  |', sheet)

    def test_synthetic_and_unresolved_boundaries_are_explicit(self):
        for phrase in ('synthetic offline rehearsal', 'role-to-action mapping',
                       'does not decide which administrator wins',
                       'does not test a running Guildboard'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), self.text.lower())


if __name__ == '__main__':
    unittest.main()
