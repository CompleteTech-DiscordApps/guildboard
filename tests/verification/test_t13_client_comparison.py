"""Check the offline Discord client comparison exercise and T12 traceability."""
from pathlib import Path
import json
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-client-comparison.md'
GUIDE = ROOT / 'docs/discord-developer-guide.md'
MATRIX = ROOT / 'docs/research/t12-validation-matrix.json'
REGRESSION = ROOT / 'docs/verification/t12-regression-matrix.json'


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


class ClientComparison(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')
        cls.matrix = json.loads(MATRIX.read_text(encoding='utf-8'))
        cls.regression = json.loads(REGRESSION.read_text(encoding='utf-8'))
        cls.guide = GUIDE.read_text(encoding='utf-8')

    def test_local_links_and_guide_references(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertIn('../discord-developer-guide.md#discord-registration-mappings', self.text)
        self.assertIn('../discord-developer-guide.md#discord-http-wss-contract', self.text)
        for url in (
            'https://docs.discord.com/developers/activities/development-guides/networking',
            'https://docs.discord.com/developers/developer-tools/embedded-app-sdk',
            'https://docs.discord.com/developers/topics/oauth2',
        ):
            with self.subTest(url=url):
                self.assertIn(url, self.guide)
                self.assertIn(url, self.text)
        self.assertTrue(broken_links(self.text + '\n[bad](../missing.md#missing)'))

    def test_distinguishes_shell_proxy_and_membership_outcomes(self):
        lower = self.text.lower()
        normalized = ' '.join(lower.split())
        for phrase in (
            'shell loaded', 'mapped wss', 'upgrade', 'membership',
            'unverified', 'unknown', 'not a confirmed denial', 'mark a platform check passed',
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, normalized)
        self.assertRegex(lower, r'(?s)report a.*?https.*?mapped wss.*?report b.*?transport.*?membership')
        self.assertIn('t1', lower)
        self.assertIn('t8', lower)
        self.assertIn('t10', lower)

    def test_preview_and_fake_evidence_cannot_qualify_stable_clients(self):
        rows = {row['id']: row for row in self.matrix['external_rows']}
        self.assertEqual(rows['discord-previews']['status'], 'not-run')
        for client_id in ('discord-win', 'discord-mac', 'discord-ios', 'discord-android'):
            with self.subTest(client=client_id):
                self.assertEqual(rows[client_id]['status'], 'not-run')
                self.assertIn('trace-hash-date', rows[client_id]['required_evidence'])
        normalized = ' '.join(self.text.lower().split())
        self.assertIn('preview', normalized)
        self.assertIn('local fake', normalized)
        self.assertIn('stable', normalized)
        self.assertIn('cannot establish', normalized)

    def test_t12_rows_and_evidence_fields_are_named_exactly(self):
        rows = self.regression['rows']
        expected = {
            ('production-discord', 'discord-android'): {'activity-startup', 'mapped-proxy', 'upgrade'},
            ('discord-startup', 'discord-ios'): {'activity-startup', 'authenticated-guild'},
            ('deployed-client-smoke', 'discord-mac'): {'deployed-client-journey', 'mapped-proxy', 'verified-build'},
        }
        for (row_id, environment), required in expected.items():
            matches = [row for row in rows if row['id'] == row_id and row['environment'] == environment]
            self.assertEqual(len(matches), 1, (row_id, environment))
            self.assertTrue(required <= set(matches[0]['cases']))
        clients = {row['id']: row for row in self.matrix['external_rows']}
        self.assertTrue({'app-build-sdk', 'discord-os-at-device-builds', 'supported-platform-setting', 'trace-hash-date'} <= set(clients['discord-android']['required_evidence']))
        self.assertTrue({'safe-area-rotation-soft-keyboard', 'background-foreground-reconnect', 'trace-hash-date'} <= set(clients['discord-ios']['required_evidence']))
        self.assertIn('exact-client-build-channel', clients['discord-previews']['required_evidence'])
        self.assertIn('separate-from-stable-gate', clients['discord-previews']['required_evidence'])
        self.assertEqual({clients[key]['status'] for key in ('discord-android', 'discord-ios', 'discord-mac', 'discord-previews')}, {'not-run'})

    def test_redacted_comparison_form_is_blank_and_covers_environment(self):
        self.assertIn('## Blank redacted comparison form', self.text)
        form = self.text.split('## Blank redacted comparison form', 1)[1].split('## Local evidence', 1)[0]
        self.assertRegex(form, r'(?m)^\| App build / exact commit \|\s*\|$')
        self.assertRegex(form, r'(?m)^\| Discord client build and channel \|\s*\|$')
        self.assertRegex(form, r'(?m)^\| Membership evidence source and observation time \|\s*\|$')
        self.assertRegex(form, r'(?m)^\| Redacted artifact digest and date \|\s*\|$')
        self.assertNotRegex(form, r'(?i)(token|secret|credential)\s*\|\s*[^|\s]')


if __name__ == '__main__':
    unittest.main()
