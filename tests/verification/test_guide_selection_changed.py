"""Focused checks for the synthetic selection-changed rehearsal."""
import json
import re
import unittest
from pathlib import Path
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / 'docs/verification/guide-selection-changed.md'

# These expectations are maintained independently of the JSON's expected
# objects so an example cannot pass by merely restating its own contents.
EXPECTED = {
    'compound-rejected-selection-changed': {
        'outcome': 'rejected_compound',
        'accepted_changes': [],
        'next_step': 'inspect current board, reselect intended survivors, then make a deliberate new action',
    },
    'confirmation-outcome-unknown': {
        'outcome': 'unknown',
        'accepted_changes': 'unknown',
        'next_step': 'reconcile the original action and current board through the supported authorized path',
    },
    'write-access-lost-before-confirmation': {
        'outcome': 'not_confirmed',
        'accepted_changes': 'unknown if an earlier submission was already in flight; otherwise none',
        'next_step': 'stop writing, inspect only currently readable board state, and ask an authorized moderator to review access',
    },
    'read-access-lost-during-reconciliation': {
        'outcome': 'unknown',
        'accepted_changes': 'unknown',
        'next_step': 'stop inspecting and writing; request authorized help without probing or relying on the stale view',
    },
    'survivor-move-confirmed': {
        'outcome': 'confirmed',
        'accepted_changes': ['A moved'],
        'next_step': 'inspect the confirmed current board state',
    },
}


def local_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        if '://' in target or target.startswith('mailto:'):
            continue
        path, _, fragment = target.partition('#')
        destination = (DOC.parent / unquote(path)).resolve() if path else DOC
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


class SelectionChangedGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding='utf-8')
        match = re.search(r'```json\s*(.*?)\s*```', cls.text, re.S)
        if not match:
            raise AssertionError('machine-readable trace block is missing')
        cls.traces = json.loads(match.group(1))
        cls.by_id = {trace['id']: trace for trace in cls.traces}

    def test_references_and_required_contract_context(self):
        self.assertEqual(local_links(self.text), [])
        for phrase in ('join and draw', 'save and history', 'keyboard path',
                       'local preview', 'rejected compound', 'unknown outcome',
                       'durable confirmation', 'all changes or none'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text.lower())

    def test_pointer_and_keyboard_paths_are_paired_without_control_names(self):
        table = self.text.split('## Paired pointer and keyboard rehearsal', 1)[1].split('\n## ', 1)[0]
        for phrase in ('Pointer path', 'Keyboard path', 'inspect', 'prepare',
                       'collaborator changes board', 'confirm and observe'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), table.lower())
        self.assertIn('Do not guess control names or key bindings.', self.text)

    def test_examples_match_independent_expected_outcomes(self):
        self.assertEqual(set(self.by_id), set(EXPECTED))
        for trace_id, expected in EXPECTED.items():
            with self.subTest(trace=trace_id):
                trace = self.by_id[trace_id]
                self.assertEqual(trace['outcome'], expected['outcome'])
                for field in ('accepted_changes', 'next_step'):
                    self.assertEqual(trace['expected'][field], expected[field])
                self.assertFalse(trace['expected']['may_retry_uncertain_action'])

    def test_rejection_unknown_and_access_loss_stay_distinct(self):
        rejected = self.by_id['compound-rejected-selection-changed']
        unknown = self.by_id['confirmation-outcome-unknown']
        no_write = self.by_id['write-access-lost-before-confirmation']
        no_read = self.by_id['read-access-lost-during-reconciliation']
        confirmed = self.by_id['survivor-move-confirmed']
        self.assertEqual(rejected['expected']['accepted_changes'], [])
        self.assertEqual(unknown['expected']['accepted_changes'], 'unknown')
        self.assertFalse(no_write['write_access'])
        self.assertTrue(no_write['read_access'])
        self.assertFalse(no_read['read_access'])
        self.assertFalse(no_read['write_access'])
        self.assertEqual(no_read['expected']['accepted_changes'], 'unknown')
        self.assertEqual(confirmed['expected']['accepted_changes'], ['A moved'])

    def test_link_checker_catches_broken_local_targets(self):
        self.assertEqual(local_links(self.text + '\n[bad](missing.md#absent)'),
                         ['missing.md#absent'])


if __name__ == '__main__':
    unittest.main()
