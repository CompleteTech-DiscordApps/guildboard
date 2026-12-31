"""Local consistency checks for the temporary grant expiry rehearsal."""
import re
import unittest
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
WORKSHEET = ROOT / 'docs/verification/guide-expiring-pen.md'
BOARD_GUIDE = ROOT / 'docs/board-user-guide.md'

REQUIRED_REFERENCES = (
    '../board-user-guide.md#drawing-requests',
    '../board-user-guide.md#save-and-history',
    '../board-user-guide.md#permission-recovery',
)

TIMING_CASES = (
    'expiry before submission',
    'previously acknowledged change',
    'uncertain submission crossing the deadline',
)


def local_link_errors(text):
    errors = []
    for target in re.findall(r'\[[^\]]+\]\(([^)]+)\)', text):
        if '://' in target or target.startswith('mailto:'):
            continue
        relative, _, fragment = target.partition('#')
        destination = (WORKSHEET.parent / unquote(relative)).resolve() if relative else WORKSHEET
        if not destination.is_file():
            errors.append(f'missing file: {target}')
            continue
        if fragment:
            source = destination.read_text(encoding='utf-8')
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', source))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', source, re.M):
                slug = re.sub(r'[^\w\- ]', '', heading.lower()).replace(' ', '-')
                headings.add(slug)
            if unquote(fragment) not in anchors | headings:
                errors.append(f'missing anchor: {target}')
    return errors


class ExpiringPenGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = WORKSHEET.read_text(encoding='utf-8')
        cls.folded = ' '.join(cls.text.lower().split())

    def test_scenario_table_covers_each_timing_case_and_both_roles(self):
        tables = [block for block in re.findall(
            r'(?m)(?:^\|.*\|\n?)+', self.text
        ) if all(case in block.lower() for case in TIMING_CASES)]
        self.assertTrue(tables, 'one scenario table must contain all timing cases')
        table = ' '.join(tables[0].lower().split())
        for role in ('moderator', 'participant'):
            with self.subTest(role=role):
                self.assertIn(role, table)
        for case in TIMING_CASES:
            with self.subTest(case=case):
                self.assertIn(case, table)

    def test_countdown_is_not_current_authority_and_refresh_precedes_new_grant(self):
        self.assertIn('countdown', self.folded)
        self.assertRegex(self.folded, r'countdown.{0,180}(?:not|does not|cannot).{0,100}(?:authority|permission|grant)')
        self.assertIn('refresh', self.folded)
        for phrase in ('current mode', 'current permission', 'request status'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.folded)

    def test_keyboard_route_is_task_based_and_unresolved_controls_are_named(self):
        self.assertIn('keyboard', self.folded)
        self.assertIn('task', self.folded)
        self.assertIn('unresolved', self.folded)
        self.assertIn('control', self.folded)

    def test_evidence_limits_are_explicit(self):
        for phrase in ('synthetic', 'not run', 'not proven', 'no actual'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.folded)

    def test_required_guide_claims_and_all_local_references_are_valid(self):
        for reference in REQUIRED_REFERENCES:
            with self.subTest(reference=reference):
                self.assertIn(reference, self.text)
        guide = BOARD_GUIDE.read_text(encoding='utf-8')
        for anchor in ('drawing-requests', 'save-and-history', 'permission-recovery'):
            with self.subTest(anchor=anchor):
                self.assertIn(f'<a id="{anchor}"></a>', guide)
        self.assertEqual(local_link_errors(self.text), [])


if __name__ == '__main__':
    unittest.main()
