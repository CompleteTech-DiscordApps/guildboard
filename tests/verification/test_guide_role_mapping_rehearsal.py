"""Coverage and source-link checks for the provisional paper rehearsal."""
import json
import re
import unittest
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / 'docs/verification/guide-role-mapping-rehearsal.md'
CLAIMS = ROOT / 'docs/evidence/GB-T13-02-02-T1-guide-claims.json'
SOURCE_GUIDE = ROOT / 'docs/board-user-guide.md'
REQUIRED_SCENARIOS = (
    'Confirmed change while connected',
    'Refused change',
    'Membership information unavailable',
    'Response interrupted',
)
REQUIRED_REFERENCES = (
    '../board-user-guide.md#map-roles',
    '../adr/0100-identity-membership-sessions.md',
    '../adr/0110-roles-permissions-onboarding.md',
    'https://github.com/CompleteTech-DiscordApps/guildboard/issues/435',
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


class RoleMappingRehearsal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding='utf-8')
        cls.claims = json.loads(CLAIMS.read_text(encoding='utf-8'))

    def test_scenarios_accounts_boards_and_observation_fields(self):
        for scenario in REQUIRED_SCENARIOS:
            with self.subTest(scenario=scenario):
                self.assertIn('| ' + scenario + ' |', self.text)
        for label in ('Admin-A', 'Participant-P', 'Observer-O', 'Board-A', 'Board-B'):
            with self.subTest(label=label):
                self.assertIn(label, self.text)
        header = '| Scenario | Account | Board | Before: visible state | After: visible state | Expected outcome met? | Evidence gap | Next owner | Observer notes / candidate revision |'
        self.assertIn(header, self.text)
        self.assertIn('Before repeating an uncertain action', self.text)
        self.assertIn('current authority', self.text.lower())
        self.assertIn('current mapping', self.text.lower())

    def test_links_and_existing_map_roles_claim(self):
        self.assertEqual(local_links(self.text), [])
        for reference in REQUIRED_REFERENCES:
            with self.subTest(reference=reference):
                self.assertIn(reference, self.text)
        claims = [entry for entry in self.claims['guides']
                  if entry.get('claimId') == 'map-roles']
        self.assertEqual(len(claims), 1)
        claim = claims[0]
        self.assertEqual(claim['path'], 'docs/board-user-guide.md')
        self.assertEqual(claim['claimStatus'], 'planned')
        self.assertEqual(claim['evidenceIds'], [])
        self.assertIn('<a id="map-roles"></a>', SOURCE_GUIDE.read_text(encoding='utf-8'))

    def test_no_unapproved_controls_or_decisions(self):
        forbidden = (
            r'(?i)\b(?:click|press|select)\s+(?:the\s+)?(?:portal|dashboard|settings)',
            r'(?i)\b(?:command|slash command)\s*`?/',
            r'(?i)\b(?:precedence|first administrator selection)\s+(?:is|uses|should|must)',
        )
        for pattern in forbidden:
            with self.subTest(pattern=pattern):
                self.assertIsNone(re.search(pattern, self.text))
        self.assertIn('all outcomes below are provisional', self.text.lower())
        self.assertIn('does not\nrun a Guildboard application', self.text)


if __name__ == '__main__':
    unittest.main()
