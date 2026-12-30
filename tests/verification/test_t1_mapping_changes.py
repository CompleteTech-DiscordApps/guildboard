"""Value-free comparisons of ordered synthetic Activity mapping fixtures."""
import copy
import unittest

from scripts.verification import t1_mapping_changes


def environment(label='test', host='one.example.test'):
    return {
        'label': label,
        'mappings': [
            {'kind': 'api', 'prefix': '/api', 'target': host + '/api'},
            {'kind': 'asset', 'prefix': '/assets/private', 'target': host + '/assets'},
            {'kind': 'wss', 'prefix': '/socket', 'target': host + '/socket'},
            {'kind': 'fallback', 'prefix': '/', 'target': host},
        ],
        'samples': [
            {'path': '/api/boards', 'target': host + '/api'},
            {'path': '/assets/private/a', 'target': host + '/assets'},
            {'path': '/socket/connect', 'target': host + '/socket'},
            {'path': '/home', 'target': host},
        ],
    }


def fixture(*environments):
    return {'environments': list(environments)}


class MappingChangesTests(unittest.TestCase):
    def test_removed_sample_is_not_lost_when_after_mapping_still_covers_it(self):
        before = environment()
        before['samples'].append({'path': '/api/extra', 'target': 'one.example.test/api'})
        after = copy.deepcopy(before)
        after['samples'].pop()

        result = t1_mapping_changes.compare(fixture(before), fixture(after))

        self.assertEqual(result['lost_coverage'], [])
        self.assertEqual(result['added_coverage'], [])
        self.assertEqual(result['changed'], [])

    def test_one_sided_sample_reports_winner_change_across_both_mappings(self):
        before = environment()
        after = copy.deepcopy(before)
        after['mappings'].insert(0, {
            'kind': 'other', 'prefix': '/api/private', 'target': 'new.example.test/private'})
        after['samples'].append({
            'path': '/api/private/item', 'target': 'new.example.test/private'})

        result = t1_mapping_changes.compare(fixture(before), fixture(after))

        self.assertEqual(result['changed'], [{
            'before_environment': 0, 'after_environment': 0,
            'before_sample': None, 'after_sample': 4,
            'before_kind': 'api', 'after_kind': 'other', 'target_changed': True}])
        self.assertEqual(result['lost_coverage'], [])
        self.assertEqual(result['added_coverage'], [])

    def test_reports_newly_shadowed_union_sample_by_indices(self):
        before = environment()
        before['samples'].append({'path': '/api/private/item',
                                  'target': 'one.example.test/api'})
        after = copy.deepcopy(before)
        after['mappings'].insert(0, {
            'kind': 'other', 'prefix': '/api/private', 'target': 'new.example.test/private'})
        after['samples'][4]['target'] = 'new.example.test/private'
        result = t1_mapping_changes.compare(fixture(before), fixture(after))
        self.assertEqual(result['changed'], [{
            'before_environment': 0, 'after_environment': 0,
            'before_sample': 4, 'after_sample': 4,
            'before_kind': 'api', 'after_kind': 'other', 'target_changed': True}])
        self.assertEqual(result['lost_coverage'], [])
        self.assertEqual(result['added_coverage'], [])

    def test_reports_same_kind_target_change_without_target_values(self):
        before = environment()
        after = copy.deepcopy(before)
        after['mappings'][0]['target'] = 'two.example.test/api'
        for sample in after['samples']:
            if sample['path'] == '/api/boards':
                sample['target'] = 'two.example.test/api'
        result = t1_mapping_changes.compare(fixture(before), fixture(after))
        self.assertEqual(result['changed'], [{
            'before_environment': 0, 'after_environment': 0,
            'before_sample': 0, 'after_sample': 0,
            'before_kind': 'api', 'after_kind': 'api', 'target_changed': True}])
        self.assertNotIn('example.test', repr(result))
        self.assertNotIn('/api', repr(result))

    def test_reordering_unrelated_mappings_is_harmless(self):
        before = environment()
        after = copy.deepcopy(before)
        after['mappings'][0], after['mappings'][1] = after['mappings'][1], after['mappings'][0]
        # The disjoint api and asset prefixes do not cover each other's samples.
        self.assertEqual(t1_mapping_changes.compare(fixture(before), fixture(after))['changed'], [])

    def test_environment_add_remove_and_lost_union_coverage(self):
        before = environment('kept')
        removed = environment('removed', 'two.example.test')
        after = copy.deepcopy(before)
        after['mappings'][0]['prefix'] = '/app/api'
        after['mappings'][1]['prefix'] = '/app/assets/private'
        after['mappings'][2]['prefix'] = '/app/socket'
        after['mappings'][3]['prefix'] = '/app'
        after['samples'] = [
            {'path': '/app/api/boards', 'target': 'one.example.test/api'},
            {'path': '/app/assets/private/a', 'target': 'one.example.test/assets'},
            {'path': '/app/socket/connect', 'target': 'one.example.test/socket'},
            {'path': '/app/home', 'target': 'one.example.test'},
        ]
        added = environment('added', 'three.example.test')
        result = t1_mapping_changes.compare(fixture(before, removed), fixture(after, added))
        self.assertEqual(result['removed_environments'], [1])
        self.assertEqual(result['added_environments'], [1])
        self.assertEqual(result['lost_coverage'], [
            {'before_environment': 0, 'after_environment': 0,
             'before_sample': index, 'after_sample': None}
            for index in range(4)])

    def test_malformed_before_or_after_is_rejected_by_preflight(self):
        valid = fixture(environment())
        malformed = fixture(environment())
        malformed['environments'][0]['mappings'][0]['prefix'] = '/api/'
        for before, after in ((malformed, valid), (valid, malformed)):
            with self.subTest(before=before is malformed):
                with self.assertRaises(t1_mapping_changes.Invalid):
                    t1_mapping_changes.compare(before, after)


if __name__ == '__main__':
    unittest.main()
