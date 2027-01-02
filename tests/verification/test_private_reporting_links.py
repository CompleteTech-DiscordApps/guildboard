"""Offline checks for the repository's private security reporting entry points."""

import re
import unittest
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[2]
POLICY = ROOT / 'SECURITY.md'
CANONICAL_POLICY = 'https://github.com/CompleteTech-DiscordApps/guildboard/security/policy'


def one(pattern, text):
    matches = re.findall(pattern, text, flags=re.MULTILINE | re.IGNORECASE)
    if len(matches) != 1:
        raise ValueError('expected exactly one matching entry')
    return matches[0]


def check_relative_link(source, destination):
    parts = urlsplit(destination)
    if parts.scheme or parts.netloc or parts.query or parts.fragment or not parts.path:
        return False
    return (ROOT / source).parent.joinpath(parts.path).resolve() == POLICY.resolve() and POLICY.is_file()


def readme_link(text):
    return one(r'^- \[Security reporting\]\(([^)]+)\)\s*$', text)


def runbook_link(text):
    one(r'\[private reporting policy\]\[security\]', text)
    return one(r'^\[security\]:\s*(\S+)\s*$', text)


def security_contact(text):
    # The checked-in YAML uses a simple list of unquoted, single-line scalars.
    block = one(r'^  - name: Security reporting\s*\n((?:    [^\n]+\n?)*)', text)
    url = one(r'^    url:\s*(\S+)\s*$', block)
    about = one(r'^    about:\s*(.+?)\s*$', block)
    return url == CANONICAL_POLICY and bool(re.search(r'\breport vulnerabilities privately\b', about, re.I))


def profiles_match(policy, conduct):
    profile = one(r'GitHub profile\s+(https://github\.com/([A-Za-z0-9-]+))\b', policy)[1]
    maintainer = one(r'^Maintainer:\s*@([A-Za-z0-9-]+)\.', conduct)
    return profile.casefold() == maintainer.casefold()


class PrivateReportingLinksTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.readme = (ROOT / 'README.md').read_text(encoding='utf-8')
        cls.runbook = (ROOT / 'docs/runbooks/security-incident-and-post-release-care.md').read_text(encoding='utf-8')
        cls.config = (ROOT / '.github/ISSUE_TEMPLATE/config.yml').read_text(encoding='utf-8')
        cls.policy = POLICY.read_text(encoding='utf-8')
        cls.conduct = (ROOT / 'CODE_OF_CONDUCT.md').read_text(encoding='utf-8')

    def test_markdown_entry_points_resolve_to_root_policy(self):
        for source, target in (
            ('README.md', readme_link(self.readme)),
            ('docs/runbooks/security-incident-and-post-release-care.md', runbook_link(self.runbook)),
        ):
            with self.subTest(source=source):
                self.assertTrue(check_relative_link(source, target))
                self.assertFalse(check_relative_link(source, 'missing/SECURITY.md'))

    def test_security_contact_is_canonical_and_private(self):
        self.assertTrue(security_contact(self.config))
        for url in (CANONICAL_POLICY.replace('guildboard/', 'other/'),
                    CANONICAL_POLICY.replace('/security/policy', '/issues/new')):
            with self.subTest(url=url):
                self.assertFalse(security_contact(self.config.replace(CANONICAL_POLICY, url)))
        self.assertFalse(security_contact(self.config.replace('Report vulnerabilities privately', 'Report vulnerabilities publicly')))

    def test_fallback_profile_is_conduct_maintainer(self):
        self.assertTrue(profiles_match(self.policy, self.conduct))
        self.assertFalse(profiles_match(self.policy.replace('github.com/CompleteDotTech', 'github.com/SomeoneElse'), self.conduct))


if __name__ == '__main__':
    unittest.main()
