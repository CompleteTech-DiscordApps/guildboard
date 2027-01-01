"""Check the synthetic overlapping-object exercise against an independent oracle."""
import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / 'docs/verification/guide-overlapping-objects.md'

# These values are deliberately separate from the trace's claimed decisions.
# They reconstruct live visible order from fixture indices and state the target
# and accessibility facts the worked round is expected to respect.
EXPECTED = {
    'initial-inspection': {
        'order': ['obj-a', 'obj-b', 'obj-c'],
        'target': 'obj-c',
        'chosen': 'obj-c',
        'label': 'Q3 forecast — right panel',
        'write_allowed': True,
    },
    'intervening-reorder': {
        'order': ['obj-b', 'obj-c', 'obj-a'],
        'target': 'obj-c',
        'chosen': 'obj-c',
        'label': 'Q3 forecast — right panel',
        'write_allowed': True,
    },
    'target-disappeared': {
        'order': ['obj-a', 'obj-b'],
        'target': 'obj-c',
        'chosen': None,
        'label': None,
        'write_allowed': False,
    },
    'permission-lost-reviewer-helps': {
        'order': ['obj-a', 'obj-b', 'obj-c'],
        'target': 'obj-b',
        'chosen': 'obj-b',
        'label': 'Q3 forecast — center panel',
        'write_allowed': False,
    },
    'ambiguous-labels': {
        'order': ['obj-a', 'obj-b'],
        'target': 'obj-b',
        'chosen': None,
        'label': None,
        'write_allowed': False,
    },
    'outline-unavailable': {
        'order': ['obj-a', 'obj-b'],
        'target': 'obj-b',
        'chosen': None,
        'label': None,
        'write_allowed': False,
    },
}


def visible_order(elements):
    """Independently sort live objects back-to-front by fixture layer and ID."""
    live = [element for element in elements if not element['deleted']]
    return [element['id'] for element in sorted(live, key=lambda item: (item['index'], item['id']))]


class OverlappingObjectsGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        text = DOC.read_text(encoding='utf-8')
        cls.text = text
        blocks = text.split('```json')
        if len(blocks) < 2:
            raise AssertionError('machine-readable exercise trace is missing')
        cls.traces = json.loads(blocks[1].split('```', 1)[0])
        cls.by_id = {trace['id']: trace for trace in cls.traces}

    def test_trace_covers_all_worked_decisions(self):
        self.assertEqual(set(self.by_id), set(EXPECTED))

    def test_decisions_match_reconstructed_visible_order_and_accessible_targets(self):
        for trace_id, expected in EXPECTED.items():
            with self.subTest(trace=trace_id):
                trace = self.by_id[trace_id]
                order = visible_order(trace['elements'])
                hit_order = [object_id for object_id in order if object_id in trace['hits']]
                self.assertEqual(order, expected['order'])
                self.assertEqual(trace['target'], expected['target'])
                decision = trace['decision']
                self.assertEqual(decision['target_id'], expected['chosen'])

                if expected['chosen'] is None:
                    self.assertIn(expected['target'], trace['hits'])
                    if trace_id == 'target-disappeared':
                        self.assertNotIn(expected['target'], hit_order)
                        self.assertIn(hit_order[-1], trace['hits'])
                        self.assertNotEqual(decision['target_id'], hit_order[-1])
                    else:
                        self.assertIsNone(decision['target_id'])
                    continue

                self.assertIn(expected['chosen'], hit_order)
                self.assertTrue(trace['accessible']['available'])
                labels = trace['accessible']['labels']
                label = labels.get(expected['chosen'])
                self.assertEqual(label, expected['label'])
                self.assertEqual(sum(value == label for value in labels.values()), 1)

    def test_unavailable_or_ambiguous_accessible_information_requires_stop(self):
        for trace_id in ('ambiguous-labels', 'outline-unavailable'):
            with self.subTest(trace=trace_id):
                trace = self.by_id[trace_id]
                self.assertIsNone(trace['decision']['target_id'])
                if trace_id == 'outline-unavailable':
                    self.assertFalse(trace['accessible']['available'])
                    self.assertEqual(trace['accessible']['labels'], {})
                else:
                    labels = [trace['accessible']['labels'][object_id] for object_id in trace['hits']]
                    self.assertEqual(len(set(labels)), 1)

    def test_lost_permission_keeps_reviewer_read_only(self):
        trace = self.by_id['permission-lost-reviewer-helps']
        self.assertEqual(trace['decision']['target_id'], 'obj-b')
        self.assertIn('cannot edit', trace['decision']['write'])
        self.assertIn('cannot grant permission', trace['decision']['write'])

    def test_guide_marks_controls_as_proposed_and_avoids_shortcut_promises(self):
        lower = self.text.lower()
        self.assertIn('proposed alternative', lower)
        self.assertIn('not a confirmed shortcut', lower)
        self.assertIn('no shortcut, key binding', lower)
        self.assertIn('stop.', lower)


if __name__ == '__main__':
    unittest.main()
