"""Regression checks for the provisional moderator handoff exercise."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-moderator-handoff.md'
EXPECTED = {
    'INTERRUPTED': 'STOP UNTIL CURRENT STATE IS VERIFIED.',
    'RECORDED': 'PASS ON CONFIRMED OUTCOME.',
    'STALE': 'DISCARD STALE OBSERVATION.',
    'SELF-APPROVAL': 'DENY.',
    'BOARD-MISMATCH': 'STOP ON BOARD MISMATCH.',
    'EXPIRED': 'NO ACTIVE GRANT.',
    'LOCKDOWN': 'ORDINARY WRITES DENIED.',
    'FINAL-UNKNOWN': 'LEAVE UNRESOLVED.',
}


def decision_rows(text):
    rows = re.findall(r'^\|\s*([A-Z][A-Z-]*)\s*\|[^|]*\|\s*([^|]+?)\s*\|', text, re.M)
    found = {}
    for key, outcome in rows:
        if key in found:
            raise ValueError('duplicate checkpoint: ' + key)
        found[key] = outcome.strip()
    return found


def valid_decisions(text):
    try:
        found = decision_rows(text)
    except ValueError:
        return False
    return all(found.get(key, '').startswith(outcome) for key, outcome in EXPECTED.items())


def replace_outcome(text, key, outcome):
    pattern = re.compile(r'^(\|\s*' + re.escape(key) + r'\s*\|[^|]*\|)\s*[^|]+(\|.*)$', re.M)
    return pattern.sub(lambda match: match.group(1) + ' ' + outcome + match.group(2), text, count=1)


def remove_row(text, key):
    return re.sub(r'^\|\s*' + re.escape(key) + r'\s*\|.*\n?', '', text, count=1, flags=re.M)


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


class ModeratorHandoff(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_guide_links(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing.md#anchor)'))
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))

    def test_scenario_checkpoints_and_outcomes(self):
        self.assertTrue(valid_decisions(self.text))
        for key, outcome in EXPECTED.items():
            with self.subTest(missing=key):
                self.assertFalse(valid_decisions(remove_row(self.text, key)))
        keys = list(EXPECTED)
        for index, first in enumerate(keys):
            for second in keys[index + 1:]:
                with self.subTest(swapped=(first, second)):
                    a, b = EXPECTED[first], EXPECTED[second]
                    changed = replace_outcome(self.text, first, b)
                    changed = replace_outcome(changed, second, a)
                    self.assertFalse(valid_decisions(changed))

    def test_incoming_moderator_checks_current_board_and_permission(self):
        normalized = ' '.join(self.text.split()).lower()
        self.assertIn('confirms the intended guild and current board', normalized)
        self.assertIn('current server-confirmed moderation permission and the current request state', normalized)
        self.assertIn('current server-confirmed write permission for studio', normalized)
        self.assertIn('do not transfer request state or grant authority across boards', normalized)

    def test_privacy_note_limits_handoff_content(self):
        note = self.text.split('## Privacy-preserving handoff note', 1)[1].split('## Stop and evidence limits', 1)[0]
        normalized = ' '.join(note.split()).lower()
        self.assertIn('approval result was not confirmed', normalized)
        for omitted in ('board content', 'user or guild ids', 'role ids', 'credentials', 'screenshots'):
            with self.subTest(omitted=omitted):
                self.assertIn(omitted, normalized)
        self.assertIn('never use the note itself as proof of permission or outcome', normalized)

    def test_provisional_and_no_live_claim(self):
        normalized = ' '.join(self.text.split()).lower()
        self.assertIn('offline, fictional exercise', normalized)
        self.assertIn('proves no runtime control', normalized)
        self.assertIn('does not settle them or assume a control', normalized)


if __name__ == '__main__':
    unittest.main()
