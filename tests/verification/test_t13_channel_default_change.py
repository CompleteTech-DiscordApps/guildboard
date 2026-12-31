"""Check the offline channel-default rehearsal and its evidence boundaries."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-channel-default-change.md'
GUIDE = ROOT / 'docs/board-user-guide.md'
SCENARIOS = {
    'RESTRICTED-REPLACEMENT': ('manage-boards', 'permission-recovery'),
    'ARCHIVED-TARGET': ('manage-boards', 'permission-recovery'),
    'INTERRUPTED-CONFIRMATION': ('manage-boards', 'permission-recovery'),
    'RETURNING-PARTICIPANT': ('permission-recovery', 'join-and-draw'),
}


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


class ChannelDefaultChange(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_links_and_anchors(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing-file.md#missing)'))
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))

    def test_all_change_branches_have_guide_claim_anchors(self):
        for scenario, anchors in SCENARIOS.items():
            with self.subTest(scenario=scenario):
                row = next((line for line in self.text.splitlines() if f'| {scenario} |' in line), '')
                for anchor in anchors:
                    self.assertIn(f'../board-user-guide.md#{anchor}', row)
        self.assertIn('../board-user-guide.md#board-runtime-evidence', self.text)
        self.assertIn('../board-user-guide.md#manual-verification', self.text)

    def test_scenario_coverage_and_distinctions(self):
        for scenario in SCENARIOS:
            with self.subTest(scenario=scenario):
                self.assertEqual(self.text.count(f'| {scenario} |'), 1)
        for phrase in ('explicit board choice', 'current read access', 'channel default',
                       'restricted replacement', 'archived target', 'confirmation is interrupted',
                       'returning participant'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())
        for unsafe_assumption in ('redirects automatically', 'fallback priority is',
                                  'changes their permission automatically'):
            self.assertNotIn(unsafe_assumption, self.text.lower())

    def test_evidence_blanks_are_explicit_and_unfilled(self):
        evidence = self.text.split('## Evidence blanks', 1)[1].split('##', 1)[0]
        for label in ('Product revision', 'Discord/client evidence', 'Observed outcome',
                      'Feature owner review', 'Participant observation'):
            with self.subTest(label=label):
                self.assertRegex(evidence, rf'(?m)^- {re.escape(label)}: _+$')
        self.assertIn('leave these fields blank', evidence.lower())


if __name__ == '__main__':
    unittest.main()
