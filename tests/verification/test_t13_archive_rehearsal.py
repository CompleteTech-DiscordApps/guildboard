"""Check the archive rehearsal's guide references and documentary safeguards."""
import json
import re
import unittest
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13_archive_rehearsal.md'
GUIDE = ROOT / 'docs/board-user-guide.md'
CLAIMS = ROOT / 'docs/evidence/GB-T13-02-02-T1-guide-claims.json'
SCENARIOS = (
    'ARCHIVE-CONFIRMED',
    'CONFIRMATION-MISSING',
    'ACCESS-LOST',
    'RECOVERY-AUTHORIZED',
)


def broken_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        if '://' in target or target.startswith('mailto:'):
            continue
        path, _, fragment = target.partition('#')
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


class ArchiveRehearsal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')
        cls.guide = GUIDE.read_text(encoding='utf-8')
        cls.claims = json.loads(CLAIMS.read_text(encoding='utf-8'))

    def test_references_resolve_to_board_management_claim(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertIn('<a id="manage-boards"></a>', self.guide)
        entries = [item for item in self.claims['guides']
                   if item.get('claimId') == 'manage-boards']
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]['claimStatus'], 'planned')
        self.assertEqual(entries[0]['evidenceIds'], [])

    def test_four_branches_keep_scope_authority_and_evidence_limits(self):
        rows = {}
        for line in self.text.splitlines():
            cells = [cell.strip() for cell in line.strip().strip('|').split('|')]
            if len(cells) == 4 and cells[0] in SCENARIOS:
                value = tuple(cells[1:])
                if cells[0] not in rows or len(' '.join(value)) > len(' '.join(rows[cells[0]])):
                    rows[cells[0]] = value
        self.assertEqual(set(SCENARIOS), set(rows) & set(SCENARIOS))
        required = {
            'ARCHIVE-CONFIRMED': ('authority', 'guild-a', 'board-a', 'audit', 'unrun'),
            'CONFIRMATION-MISSING': ('stop', 'no mutation', 'inspect', 'unrun'),
            'ACCESS-LOST': ('unknown', 'do not retry', 'authority', 'unrun'),
            'RECOVERY-AUTHORIZED': ('authorized', 'lifecycle', 'document contents', 'unrun'),
        }
        for scenario, terms in required.items():
            body = ' '.join(rows[scenario]).lower()
            for term in terms:
                with self.subTest(scenario=scenario, term=term):
                    self.assertIn(term, body)

    def test_default_policy_and_cross_scope_limits_are_explicit(self):
        lowered = self.text.lower()
        for term in ('policy remains unsettled', 'channel default', 'board-b', 'guild-z',
                     'do not prove product behavior', 'unrun'):
            with self.subTest(term=term):
                self.assertIn(term, lowered)
        self.assertRegex(lowered, r'(?i)(?:archive|recovery).{0,120}(?:does not|cannot).{0,100}(?:delete|revert)')


if __name__ == '__main__':
    unittest.main()
