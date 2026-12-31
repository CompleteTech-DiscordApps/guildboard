"""Coverage and source-link checks for the paired cooperative-edit exercise."""
import re
import unittest
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / 'docs/verification/guide-cooperative-edit.md'
BOARD_GUIDE = ROOT / 'docs/board-user-guide.md'
REQUIRED_REFERENCES = (
    '../board-user-guide.md#join-and-draw',
    '../board-user-guide.md#save-and-history',
    '../adr/0200-realtime-protocol-and-contracts.md',
    '../workstreams/T7.md#versioned-state-and-errors',
    'https://github.com/CompleteTech-DiscordApps/guildboard/issues/435',
)
REQUIRED_SCENARIOS = (
    'different objects',
    'same object',
    'delayed response',
    'intervening deletion',
    'writer becomes read-only',
)


def local_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        if '://' in target or target.startswith('mailto:'):
            continue
        path, _, fragment = target.partition('#')
        destination = (GUIDE.parent / unquote(path)).resolve() if path else GUIDE
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            source = destination.read_text(encoding='utf-8')
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', source))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', source, re.M):
                slug = re.sub(r'[^\w\- ]', '', heading.lower()).replace(' ', '-')
                headings.add(slug)
            if unquote(fragment) not in anchors | headings:
                broken.append(target)
    return broken


class CooperativeEditGuide(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding='utf-8')

    def test_paired_roles_timeline_and_required_scenarios(self):
        for role in ('Writer-A', 'Writer-B', 'Viewer-V'):
            with self.subTest(role=role):
                self.assertIn(role, self.text)
        for scenario in REQUIRED_SCENARIOS:
            with self.subTest(scenario=scenario):
                self.assertIn(scenario, self.text.lower())
        self.assertIn('Shared timeline', self.text)
        self.assertIn('Writer-A instructions', self.text)
        self.assertIn('Writer-B instructions', self.text)
        self.assertIn('Viewer-V instructions', self.text)

    def test_distinguishes_preview_visible_change_and_saved_revision(self):
        for phrase in ('local preview', 'visible change', 'confirmed saved revision'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())
        self.assertIn('outcome is unknown', self.text.lower())

    def test_unresolved_conflict_and_stop_help_guidance(self):
        self.assertIn('unresolved', self.text.lower())
        self.assertIn('stop and seek help', self.text.lower())
        self.assertEqual(local_links(self.text), [])
        for reference in REQUIRED_REFERENCES:
            with self.subTest(reference=reference):
                self.assertIn(reference, self.text)
        board = BOARD_GUIDE.read_text(encoding='utf-8')
        self.assertIn('A conflict can prevent undo', board)
        self.assertIn('Treat it as saved only when the service confirms durable', board)


if __name__ == '__main__':
    unittest.main()
