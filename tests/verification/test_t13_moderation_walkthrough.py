"""Check the offline moderation exercise, not a running product."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-moderation-walkthrough.md'
EXPECTED = {
    'REFRESH-ALLOWED': 'CONFIRMED GRANT; CURRENT AUTHORITY REQUIRED',
    'REFRESH-DENIED': 'NO NEW AUTHORITY; STOP',
    'REFRESH-UNKNOWN': 'UNCONFIRMED; STOP',
    'EXPIRED': 'NO GRANT AUTHORITY; STOP',
    'LOCKDOWN': 'ORDINARY WRITES DENIED; STOP',
    'PRE-FENCE': 'ACCEPTED EDIT REMAINS ACCEPTED',
    'UNKNOWN-EDIT': 'OUTCOME UNKNOWN; NO FRESH COPY',
    'BOARD-B': 'BOARD A GRANT GIVES NO AUTHORITY',
}


def decisions(text):
    rows = re.findall(r'^\|\s*([A-Z][A-Z-]+)\s*\|\s*([^|]+?)\s*\|', text, re.M)
    found = {}
    for key, outcome in rows:
        if key in found:
            raise ValueError('duplicate decision: ' + key)
        found[key] = outcome.strip()
    return found


def valid_decisions(text):
    try:
        found = decisions(text)
    except ValueError:
        return False
    return all(found.get(key) == outcome for key, outcome in EXPECTED.items())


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


class ModerationWalkthrough(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_links(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing-file.md#missing)'))
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))

    def test_role_mapping_handoff(self):
        handoff = self.text.split('## Stop and handoff', 1)[1].split('## Local evidence', 1)[0]
        normalized = ' '.join(handoff.split())
        self.assertIn('../adr/0110-roles-permissions-onboarding.md#d1-role-mapping-and-capability-union', handoff)
        self.assertIn('mapped roles combine their capabilities by union', normalized)
        self.assertIn('current policy, restrictions and mode', normalized)
        self.assertIn('missing or stale role evidence', normalized.lower())
        self.assertIn('implementation and participant verification remain pending', normalized)
        self.assertNotRegex(normalized, r'(?i)(unknown|pending|escalate) role precedence')

    def test_scenario_decisions(self):
        self.assertTrue(valid_decisions(self.text))
        for key, outcome in EXPECTED.items():
            with self.subTest(missing=key):
                self.assertFalse(valid_decisions(self.text.replace(f'| {key} | {outcome} |', '', 1)))
        keys = list(EXPECTED)
        for i, first in enumerate(keys):
            for second in keys[i + 1:]:
                with self.subTest(swapped=(first, second)):
                    a, b = EXPECTED[first], EXPECTED[second]
                    changed = self.text.replace(f'| {first} | {a} |', f'| {first} | {b} |', 1)
                    changed = changed.replace(f'| {second} | {b} |', f'| {second} | {a} |', 1)
                    self.assertFalse(valid_decisions(changed))


if __name__ == '__main__':
    unittest.main()
