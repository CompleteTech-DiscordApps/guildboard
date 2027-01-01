"""Regression checks for the synthetic moderator self-check worksheet."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/guide-moderator-self-check.md'
REQUIRED_BRANCHES = (
    'Independent review available',
    'No second reviewer',
    'Same display name, wrong identity',
    'Board mismatch',
    'Reviewer capability lost',
    'Decision outcome unknown',
)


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


class ModeratorSelfCheck(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')
        cls.normalized = ' '.join(cls.text.split()).lower()

    def test_local_links_and_broken_link_detection(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing.md#anchor)'))
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#not-an-anchor)'))

    def test_all_two_person_branches_are_present(self):
        for branch in REQUIRED_BRANCHES:
            with self.subTest(branch=branch):
                self.assertIn(branch.lower(), self.normalized)
        self.assertIn('both stop', self.normalized)
        self.assertIn('requester does not decide their own request', self.normalized)

    def test_requester_eligibility_matches_moderated_submission_contract(self):
        self.assertIn('requester (reader without moderator authority)', self.normalized)
        self.assertIn('`request.submit` is for a reader without moderator authority', self.normalized)
        self.assertIn('a moderator cannot submit a request to draw', self.normalized)
        self.assertIn('grants are issued and used only in that mode', self.normalized)
        self.assertIn('a moderator who needs a temporary grant must receive a direct grant from another authorized moderator in `moderated` mode', self.normalized)
        self.assertIn('a moderator with both mapped board moderation and edit capabilities can edit in `moderated` mode without a grant', self.normalized)
        self.assertIn('in `open` mode, a member with mapped edit capability can edit and grants are inactive', self.normalized)
        self.assertIn('other policy checks still apply', self.normalized)
        self.assertIn('a moderator who needs a grant follows the direct-grant rule above', self.normalized)
        self.assertNotIn('a moderator who wants drawing access must receive a direct grant', self.normalized)
        self.assertNotIn('a moderator seeking drawing access follows the direct-grant rule', self.normalized)
        self.assertNotIn('requester/moderator', self.normalized)
        self.assertNotIn('ask to draw as a moderator', self.normalized)

    def test_same_name_is_disambiguated_by_identity_and_board_reference(self):
        self.assertIn('same display name', self.normalized)
        self.assertIn('user-fern-12', self.normalized)
        self.assertIn('user-fern-39', self.normalized)
        self.assertIn('board-studio-17', self.normalized)
        self.assertIn('board-studio-71', self.normalized)
        self.assertIn('do not use a name match', self.normalized)

    def test_nonvisual_prompts_and_blank_evidence_record(self):
        prompts = self.text.split('## Nonvisual identification prompts', 1)[1].split('## Blank evidence record', 1)[0]
        self.assertGreaterEqual(len(re.findall(r'^\d+\.', prompts, re.M)), 4)
        evidence = self.text.split('## Blank evidence record', 1)[1].split('## Limits and handoff', 1)[0]
        for field in ('Synthetic guild reference', 'Request reference', 'Source for current independent reviewer capability', 'Outcome: NOT RUN'):
            with self.subTest(field=field):
                self.assertIn(field, evidence)

    def test_unknown_or_lost_authority_stops_without_claim_or_retry(self):
        self.assertIn('reviewer loses moderation capability', self.normalized)
        self.assertIn('response was interrupted', self.normalized)
        self.assertIn('do not send a fresh decision', self.normalized)
        self.assertIn('do not claim approval, denial, grant, or rollback', self.normalized)

    def test_limits_remain_explicit(self):
        for phrase in ('exact role precedence', 'escalation contacts', 'actual interface behavior', 'discord behavior'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.normalized)
        self.assertIn('does not prove', self.normalized)


if __name__ == '__main__':
    unittest.main()
