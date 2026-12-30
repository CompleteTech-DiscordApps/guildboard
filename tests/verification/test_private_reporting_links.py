"""Offline checks for the repository's private security reporting entry points."""

import re
import unittest
from pathlib import Path
from urllib.parse import urlsplit

from markdown_it import MarkdownIt
from markdown_it.tree import SyntaxTreeNode


ROOT = Path(__file__).resolve().parents[2]
POLICY = ROOT / 'SECURITY.md'
CANONICAL_POLICY = 'https://github.com/CompleteTech-DiscordApps/guildboard/security/policy'


def one(pattern, text, flags=0):
    matches = re.findall(pattern, text, flags=re.MULTILINE | flags)
    if len(matches) != 1:
        raise ValueError('expected exactly one matching entry')
    return matches[0]


def check_relative_link(source, destination):
    if any(char.isspace() for char in destination):
        return False
    parts = urlsplit(destination)
    if (parts.scheme or parts.netloc or parts.query or parts.fragment or not parts.path
            or parts.path.endswith('/') or parts.path.rsplit('/', 1)[-1] in ('.', '..')):
        return False
    return (ROOT / source).parent.joinpath(parts.path).resolve() == POLICY.resolve() and POLICY.is_file()


def markdown_links(text):
    env = {}
    parser = MarkdownIt('commonmark', {'store_labels': True})
    document = SyntaxTreeNode(parser.parse(text, env))
    if any(ref['label'] == 'SECURITY' for ref in env.get('duplicate_refs', [])):
        raise ValueError('duplicate security definition')

    def active_links(node):
        # Image descriptions render as alt text, including any nested links.
        if node.type == 'image':
            return
        if node.type == 'link':
            yield node
        for child in node.children:
            yield from active_links(child)

    return list(active_links(document))


def policy_link(links, label, reference=None):
    matches = [
        link for link in links
        if len(link.children) == 1 and link.children[0].type == 'text'
        and link.children[0].content.casefold() == label.casefold()
    ]
    if len(matches) != 1 or matches[0].meta.get('label') != reference:
        raise ValueError(f'expected one active policy link for {label}')
    return matches[0].attrs['href']


def readme_link(text):
    raw = one(r'^- \[Security reporting\]\(([^\s)]+)\)[ \t]*$', text)
    if policy_link(markdown_links(text), 'Security reporting') != raw:
        raise ValueError('unexpected README destination')
    return raw


def runbook_link(text):
    links = markdown_links(text)
    private = policy_link(links, 'private reporting policy', 'SECURITY')
    if policy_link(links, 'Security policy', 'SECURITY') != private:
        raise ValueError('inconsistent policy destinations')
    return private


def security_contact(text):
    # The checked-in YAML uses a simple list of unquoted, single-line scalars.
    # Consume the whole config so a comment cannot hide later list items.
    if any(not char.isprintable() and char not in '\n\t' for char in text):
        raise ValueError('unexpected control character in contact config')
    lines = [line for line in text.split('\n')
             if line.strip(' \t') and not line.lstrip(' \t').startswith('#')]
    if lines and re.fullmatch(r'blank_issues_enabled: +(?:true|false) *', lines[0]):
        lines.pop(0)
    if not lines or lines[0].rstrip(' \t') != 'contact_links:':
        return False
    entries = []
    for line in lines[1:]:
        field = re.fullmatch(r'(  - |    )(name|url|about):[ \t]+(\S.*)', line)
        if not field:
            raise ValueError('expected single-line contact fields')
        if field[1] == '  - ':
            entries.append({})
        if not entries or field[2] in entries[-1]:
            raise ValueError('expected unique contact fields')
        # Require a word initial to exclude YAML indicators. A colon may
        # occur inside a URL, but cannot end a plain scalar or precede space.
        value = field[3].rstrip(' \t')
        scalar = re.split(r'[ \t]#', value, maxsplit=1)[0].rstrip(' \t')
        if not re.match(r'\w', scalar) or re.search(r':(?:[ \t]|$)', scalar):
            raise ValueError('expected a plain contact value')
        entries[-1][field[2]] = scalar if field[2] == 'about' else value

    contacts = []
    for entry in entries:
        if entry.keys() != {'name', 'url', 'about'}:
            raise ValueError('missing contact field')
        # Reject quoted, tagged and commented names outside this plain YAML subset.
        if not re.fullmatch(r'\w[\w .-]*', entry['name']):
            raise ValueError('expected a plain contact name')
        if ' '.join(entry['name'].split()).casefold() == 'security reporting':
            contacts.append(entry)
    if len(contacts) != 1:
        raise ValueError('expected one security contact')
    fields = contacts[0]
    url = fields['url']
    about = fields['about']
    return url == CANONICAL_POLICY and bool(re.search(r'\breport vulnerabilities privately\b', about, re.I))


def bare_prose(text):
    # Only direct paragraph text can carry these bare declarations. Raw HTML
    # can wrap text in an anchor even across paragraph boundaries.
    document = SyntaxTreeNode(MarkdownIt('commonmark').parse(text))
    if any(node.type in ('html_inline', 'html_block') for node in document.walk()):
        return ''
    return '\n'.join(
        child.content
        for paragraph in document.children if paragraph.type == 'paragraph'
        for inline in paragraph.children
        for child in inline.children if child.type == 'text'
    )


def profiles_match(policy, conduct):
    url = one(r'GitHub profile[ \t]+(\S+)', policy)
    maintainer = one(r'^Maintainer:\s*@([A-Za-z0-9-]+)\.', conduct)
    fallback = ('If unavailable, contact the maintainer through the contact method '
                f'published on the actual GitHub profile {url} before disclosing details.')
    if fallback not in bare_prose(policy) or f'Maintainer: @{maintainer}.' not in bare_prose(conduct):
        return False
    profile = re.fullmatch(r'https://github\.com/([A-Za-z0-9-]+)/?', url, re.IGNORECASE)
    return profile is not None and profile.group(1).casefold() == maintainer.casefold()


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

    def test_t0_documents_prepared_offline_interpreter(self):
        handoff = (ROOT / 'docs/workstreams/T0.md').read_text(encoding='utf-8')
        self.assertIn('pip download --require-hashes --only-binary=:all:', handoff)
        self.assertIn('pip install --no-index --find-links=/path/to/wheelhouse --require-hashes', handoff)
        self.assertIn('"$VERIFICATION_PYTHON" -m unittest discover -s tests/verification -v', handoff)
        self.assertIn("\"$VERIFICATION_PYTHON\" -I -B - <<'PY'", handoff)

    def test_entry_points_reject_directory_style_destinations(self):
        for source, text, extract, original in (
            ('README.md', self.readme, readme_link, 'SECURITY.md'),
            ('docs/runbooks/security-incident-and-post-release-care.md', self.runbook,
             runbook_link, '../../SECURITY.md'),
        ):
            for suffix in ('/', '/.', '/..'):
                with self.subTest(source=source, suffix=suffix):
                    changed = text.replace(original, original + suffix)
                    self.assertFalse(check_relative_link(source, extract(changed)))

    def test_readme_rejects_whitespace_and_inactive_links(self):
        for separator in ('\n', '\t', ' '):
            with self.subTest(separator=separator):
                target = f'SECUR{separator}ITY.md'
                self.assertFalse(check_relative_link('README.md', target))
                with self.assertRaises(ValueError):
                    readme_link(self.readme.replace('SECURITY.md', target))
        with self.assertRaises(ValueError):
            readme_link(f'```\n{self.readme}\n```')

    def test_runbook_requires_active_policy_links(self):
        for label in ('private reporting policy', 'Security policy'):
            link = f'[{label}][security]'
            for inactive in (f'`{link}`', f'<!-- {link} -->', f'!{link}', '\\' + link):
                with self.subTest(inactive=inactive), self.assertRaises(ValueError):
                    runbook_link(self.runbook.replace(link, inactive))

    def test_runbook_rejects_policy_references_in_badges(self):
        public = CANONICAL_POLICY.replace('/security/policy', '/issues/new')
        for label in ('private reporting policy', 'Security policy'):
            link = f'[{label}][security]'
            badge = f'[![{link}](badge.png)]({public})'
            with self.subTest(label=label), self.assertRaises(ValueError):
                runbook_link(self.runbook.replace(link, badge))

    def test_runbook_rejects_public_links_and_duplicate_definitions(self):
        public = 'https://github.com/CompleteTech-DiscordApps/guildboard/issues/new'
        for label in ('private reporting policy', 'Security policy'):
            with self.subTest(label=label):
                changed = self.runbook.replace(f'[{label}][security]', f'[{label}]({public})')
                with self.assertRaises(ValueError):
                    runbook_link(changed)
        for reference in (' security ', '\tSECURITY ', '\nSecurity\n'):
            with self.subTest(reference=reference):
                changed = self.runbook.replace('[security]:', f'[{reference}]: {public}\n[security]:')
                with self.assertRaises(ValueError):
                    runbook_link(changed)
        for container in ('> ', '- ', '> 1. '):
            with self.subTest(container=container), self.assertRaises(ValueError):
                runbook_link(f'{container}[security]: {public}\n\n{self.runbook}')
        for indent in range(4):
            with self.subTest(indent=indent):
                changed = self.runbook.replace('[security]:', ' ' * indent + f'[security]: {public}\n[security]:')
                with self.assertRaises(ValueError):
                    runbook_link(changed)

    def test_security_contact_is_canonical_and_private(self):
        self.assertTrue(security_contact(self.config))
        for key in ('name', 'url', 'about'):
            with self.subTest(key=key):
                changed = self.config.replace(f'{key}:', f'{key.upper()}:')
                with self.assertRaises(ValueError):
                    security_contact(changed)
        self.assertFalse(security_contact(self.config.replace('contact_links:', 'contact_link:')))
        self.assertFalse(security_contact(self.config.replace('contact_links:', 'other:\n  contact_links:')))
        for url in (CANONICAL_POLICY.replace('guildboard/', 'other/'),
                    CANONICAL_POLICY.replace('/security/policy', '/issues/new')):
            with self.subTest(url=url):
                self.assertFalse(security_contact(self.config.replace(CANONICAL_POLICY, url)))
        self.assertFalse(security_contact(self.config.replace('Report vulnerabilities privately', 'Report vulnerabilities publicly')))

    def test_contact_requires_plain_yaml_values(self):
        for value in ('Security: Report vulnerabilities privately.',
                      'Report vulnerabilities privately:\tplease.',
                      'Report vulnerabilities privately:',
                      'Report vulnerabilities privately.\x00',
                      '"Report vulnerabilities privately.'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                security_contact(re.sub(r'about: .*', 'about: ' + value, self.config))
        other = self.config.split('contact_links:\n')[1].replace('Security reporting', 'Help')
        with self.assertRaises(ValueError):
            security_contact(self.config + other.replace('url: ', 'url: Help: '))

    def test_duplicate_security_names_ignore_case_and_spacing(self):
        public = self.config.split('contact_links:\n')[1].replace('/security/policy', '/issues/new')
        for name in ('Security  reporting', 'SECURITY Reporting', 'security   REPORTING'):
            with self.subTest(name=name):
                self.assertTrue(security_contact(self.config.replace('Security reporting', name)))
            with self.subTest(name=name), self.assertRaises(ValueError):
                security_contact(self.config + public.replace('Security reporting', name))

    def test_contact_privacy_instruction_cannot_be_a_comment(self):
        changed = self.config.replace('about: ', 'about: Open a public issue. # ')
        self.assertFalse(security_contact(changed))

    def test_contact_order_and_uniqueness(self):
        public = CANONICAL_POLICY.replace('/security/policy', '/issues/new')
        entry = (f'  - url: {CANONICAL_POLICY}\n'
                 '    name: Security reporting\n'
                 '    about: Report vulnerabilities privately.\n')
        header = 'contact_links:\n'
        with self.subTest('URL first'):
            self.assertTrue(security_contact(header + entry))
            self.assertFalse(security_contact(header + entry.replace(CANONICAL_POLICY, public)))
        self.assertTrue(security_contact(self.config + entry.replace('Security reporting', 'Help')))
        for duplicate in (entry.replace(CANONICAL_POLICY, public),
                          entry.replace('Security reporting', '"Security reporting"'),
                          entry.replace('Security reporting', 'Security reporting # private')):
            with self.subTest(duplicate=duplicate), self.assertRaises(ValueError):
                security_contact(self.config.replace(header, header + duplicate))

    def test_contact_list_continues_across_comments(self):
        entry = self.config.split('contact_links:\n')[1]
        public = entry.replace('/security/policy', '/issues/new')
        for comment in ('# Additional contacts\n', '  # More\n\n# Contacts\n'):
            with self.subTest(comment=comment):
                with self.assertRaises(ValueError):
                    security_contact(self.config + comment + public)
                self.assertTrue(security_contact(self.config + comment + entry.replace('Security reporting', 'Help')))
        with self.assertRaises(ValueError):
            security_contact(self.config + '"contact_links":\n' + public)

    def test_full_suite_guides_use_prepared_python(self):
        for path in ('workstreams/T0.md', 'workstreams/T9.md',
                     'verification/t12-harness.md', 'license-supply-chain-policy.md'):
            with self.subTest(path=path):
                guide = (ROOT / 'docs' / path).read_text(encoding='utf-8')
                self.assertIn('#operator-and-contributor-steps', guide)
                self.assertIn('"$VERIFICATION_PYTHON" -m unittest discover -s tests/verification -v', guide)
                self.assertNotRegex(guide, r'python3 (?:-B )?-m unittest discover -s tests/verification -v')

    def test_contact_requires_single_line_fields(self):
        for key in ('url', 'about'):
            for separator in ('', '\n      '):
                with self.subTest(key=key, separator=separator):
                    with self.assertRaises(ValueError):
                        security_contact(self.config.replace(f'{key}: ', f'{key}:{separator}'))
            for continuation in ('\n      /extra', '\n\n      /extra'):
                with self.subTest(key=key, continuation=continuation):
                    changed = re.sub(rf'    {key}: .*', lambda m: m[0] + continuation, self.config)
                    with self.assertRaises(ValueError):
                        security_contact(changed)

    def test_fallback_requires_visible_bare_profile(self):
        profile = 'actual GitHub profile https://github.com/CompleteDotTech'
        public = CANONICAL_POLICY.replace('/security/policy', '/issues/new')
        for replacement in (f'[{profile} (contact)]({public})',
                            f'[{profile} (contact)][public]',
                            f'<a href="{public}">{profile} (contact)</a>'):
            with self.subTest(replacement=replacement):
                policy = self.policy.replace(profile, replacement) + f'\n[public]: {public}\n'
                self.assertFalse(profiles_match(policy, self.conduct))
        fallback = re.search(r'If unavailable, .*?before disclosing details\.', self.policy)[0]
        for hidden in (f'<!-- {fallback} -->', f'`{fallback}`', f'\n\n~~~\n{fallback}\n~~~\n\n'):
            with self.subTest(hidden=hidden):
                self.assertFalse(profiles_match(self.policy.replace(fallback, hidden), self.conduct))

    def test_maintainer_requires_visible_prose(self):
        self.assertFalse(profiles_match(self.policy, f'<!--\n{self.conduct}\n-->'))

    def test_fallback_profile_is_conduct_maintainer(self):
        self.assertTrue(profiles_match(self.policy, self.conduct))
        self.assertTrue(profiles_match(self.policy.replace('github.com/CompleteDotTech', 'github.com/CompleteDotTech/'), self.conduct))
        for suffix in ('/example/issues/new', '?tab=repositories', '#contact'):
            with self.subTest(suffix=suffix):
                self.assertFalse(profiles_match(self.policy.replace('github.com/CompleteDotTech', 'github.com/CompleteDotTech' + suffix), self.conduct))
        self.assertFalse(profiles_match(self.policy.replace('github.com/CompleteDotTech', 'github.com/SomeoneElse'), self.conduct))


if __name__ == '__main__':
    unittest.main()
