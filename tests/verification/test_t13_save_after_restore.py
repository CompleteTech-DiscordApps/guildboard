"""Check the provisional save-after-restore tabletop, not a running product."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-save-after-restore.md'
EXPECTED = {
    'RECEIPT': 'OLD EDIT COMMITTED; CURRENT BOARD NOT SETTLED',
    'UNKNOWN': 'OUTCOME UNRESOLVED; KEEP ORIGINAL IDENTITY',
    'READ-DENIED': 'NO PROTECTED RESULT; OUTCOME STILL UNRESOLVED',
    'OLD-NO-RECEIPT': 'LINEAGE CHANGED; NO REPLAY',
    'BOARD-B': 'BOARD A RESULT DOES NOT SETTLE BOARD B',
}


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


def safe_replay_advice(text):
    affirmative = re.search(r'(?i)(?:^|[.!?]\s+)automatically replay\b', text)
    return 'Do not automatically replay' in text and affirmative is None


class SaveAfterRestore(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_local_links(self):
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](missing-file.md#missing)'))
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))

    def test_outcomes_are_distinct(self):
        self.assertTrue(valid_decisions(self.text))
        self.assertEqual(len(set(EXPECTED.values())), len(EXPECTED))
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

    def test_no_automatic_replay_advice(self):
        self.assertTrue(safe_replay_advice(self.text))
        changed = self.text.replace('Do not automatically replay', 'Automatically replay', 1)
        self.assertFalse(safe_replay_advice(changed))


if __name__ == '__main__':
    unittest.main()
