"""Synthetic mapping comparisons, including routes absent from every sample."""
import copy
import itertools
import unittest

from scripts.verification import t1_mapping_changes, t1_mapping_domains as domains


def other(prefix, target='extra'):
    return {'kind': 'other', 'prefix': prefix, 'target': 'fixture.example.test/' + target}


def environment(*extra, base='', label='trial'):
    required = [
        {'kind': kind, 'prefix': base + suffix or '/', 'target': 'fixture.example.test/' + kind}
        for kind, suffix in (('api', '/api'), ('asset', '/asset'), ('wss', '/ws'), ('fallback', ''))
    ]
    return {
        'label': label,
        'mappings': [*extra, *required],
        'samples': [{'path': m['prefix'], 'target': m['target']} for m in required],
    }


def fixture(*environments):
    return {'environments': list(environments)}


def row(before=None, after=None, environments=(0, 0)):
    result = {'before_environment': environments[0], 'after_environment': environments[1]}
    if before is not None:
        result['before_mapping'] = before
    if after is not None:
        result['after_mapping'] = after
    return result


class MappingDomainsTests(unittest.TestCase):
    def test_unsampled_child_changes_both_kind_and_target(self):
        before = fixture(environment())
        after = fixture(environment(other('/api/quiet')))
        self.assertEqual(t1_mapping_changes.compare(before, after)['changed'], [])
        self.assertEqual(domains.compare(before, after), {
            'added_environments': [], 'removed_environments': [], 'reordered': [],
            'changed': [row(0, 0)], 'added_coverage': [], 'lost_coverage': [],
            'counts': {
                'added_environments': 0, 'removed_environments': 0, 'reordered': 0,
                'changed': 1, 'added_coverage': 0, 'lost_coverage': 0,
                'regions': 5, 'kind_changes': 1, 'target_changes': 1,
            },
        })

    def test_target_only_and_kind_only_at_distinct_boundaries(self):
        before = fixture(environment(other('/api/quiet', 'first')))
        after = fixture(environment(other('/api/quiet', 'second'), other('/asset/v2', 'asset')))
        result = domains.compare(before, after)
        self.assertEqual(result['changed'], [row(0, 0), row(2, 1)])
        self.assertEqual(result['counts']['kind_changes'], 1)
        self.assertEqual(result['counts']['target_changes'], 1)
        self.assertEqual(result['reordered'], [])

    def test_expanding_nested_fallback_gains_only_the_root_region(self):
        narrow = fixture(environment(base='/app'))
        wide = copy.deepcopy(narrow)
        wide['environments'][0]['mappings'][-1]['prefix'] = '/'
        for before, after, gained, lost in (
            (narrow, wide, [row(after=3)], []),
            (wide, narrow, [], [row(before=3)]),
        ):
            result = domains.compare(before, after)
            self.assertEqual(result['added_coverage'], gained)
            self.assertEqual(result['lost_coverage'], lost)
            self.assertEqual(result['changed'], [])
            self.assertEqual(result['counts']['regions'], 5)

    def test_segment_siblings_and_root_uncovered_on_both_sides(self):
        before = fixture(environment(other('/app/api/x'), other('/apple'), base='/app'))
        after = fixture(environment(other('/app/apis'), other('/application'), base='/app'))
        result = domains.compare(before, after)
        self.assertEqual(result['changed'], [row(0, 2), row(5, 0)])
        self.assertEqual(result['lost_coverage'], [row(before=1)])
        self.assertEqual(result['added_coverage'], [row(after=1)])
        self.assertEqual(result['counts']['regions'], 9)

    def test_equivalent_child_and_sample_edits_do_not_change_routing_or_order(self):
        before = fixture(environment(other('/aux')))
        after = fixture(environment(other('/aux/item'), other('/aux')))
        after['environments'][0]['samples'].reverse()
        for left, right in ((before, after), (after, before)):
            result = domains.compare(left, right)
            self.assertEqual(result['counts']['regions'], 6)
            for name in ('changed', 'added_coverage', 'lost_coverage', 'reordered'):
                self.assertEqual(result[name], [])

    def test_only_reordering_common_rules_is_reported_separately(self):
        before = fixture(environment())
        reordered = environment()
        mappings = reordered['mappings']
        mappings[0], mappings[1] = mappings[1], mappings[0]
        result = domains.compare(before, fixture(reordered))
        self.assertEqual(result['reordered'], [row()])
        self.assertEqual(result['changed'], [])
        self.assertEqual(result['added_coverage'], [])
        self.assertEqual(result['lost_coverage'], [])

    def test_maximum_length_boundary_and_reorder_in_the_same_pair(self):
        prefix = '/' + 'x' * 255
        before = environment(other(prefix, 'first'))
        after = environment(other(prefix, 'second'))
        mappings = after['mappings']
        mappings[1], mappings[2] = mappings[2], mappings[1]
        result = domains.compare(fixture(before), fixture(after))
        self.assertEqual(result['reordered'], [row()])
        self.assertEqual(result['changed'], [row(0, 0)])
        self.assertEqual(result['counts']['kind_changes'], 0)
        self.assertEqual(result['counts']['target_changes'], 1)

    def test_label_pairing_and_deterministic_indices_without_input_mutation(self):
        before = fixture(environment(label='goneZ'), environment(label='b'),
                         environment(label='goneA'), environment(label='a'))
        after = fixture(environment(other('/api/new'), label='a'), environment(label='newZ'),
                        environment(label='newA'), environment(other('/ws/new'), label='b'))
        original = copy.deepcopy((before, after))
        result = domains.compare(before, after)
        self.assertEqual(result['added_environments'], [1, 2])
        self.assertEqual(result['removed_environments'], [0, 2])
        self.assertEqual(result['changed'], [row(2, 0, (1, 3)), row(0, 0, (3, 0))])
        self.assertEqual(result['counts']['regions'], 10)
        self.assertEqual(result['counts']['added_environments'], 2)
        self.assertEqual(result['counts']['removed_environments'], 2)
        self.assertEqual(result, domains.compare(before, after))
        self.assertEqual((before, after), original)

    def test_invalid_inputs_including_unmatched_environments_fail_preflight(self):
        valid = fixture(environment())
        bad_sample = environment(label='unmatched')
        bad_sample['samples'][0]['target'] = 'wrong.example.test'
        for bad in (None, fixture(), fixture(environment(), environment()),
                    fixture(environment(other('/api/'))),
                    fixture(environment(other('/api'))),
                    fixture(environment(other('/'), base='/app')),
                    fixture(environment(), bad_sample)):
            for left, right in ((bad, valid), (valid, bad)):
                with self.subTest(bad=bad, first=left is bad):
                    with self.assertRaises(domains.Invalid):
                        domains.compare(left, right)

    def test_generated_tables_against_direct_path_enumeration(self):
        # Include every segment used below, a fresh segment and one level
        # beyond the deepest rule. The oracle compares tuples of whole segments.
        alphabet = ('app', 'api', 'asset', 'ws', 'q', 'qq', 'fresh')
        paths = [p for depth in range(4) for p in itertools.product(alphabet, repeat=depth)]

        def enumerate_winners(mappings):
            prefixes = [tuple(m['prefix'].split('/')[1:]) if m['prefix'] != '/' else ()
                        for m in mappings]
            return [next((i for i, prefix in enumerate(prefixes)
                          if path[:len(prefix)] == prefix), None) for path in paths]

        tables = []
        for base, child, parent, sibling in itertools.product(('', '/app'), (0, 1), (0, 1), (0, 1)):
            extras = [other(prefix, 'nested' if base else 'extra') for prefix, include in
                      (('/q/q', child), ('/q', parent), ('/qq', sibling)) if include]
            env = environment(*extras, base=base)
            tables.append((env, enumerate_winners(env['mappings'])))

        for (before, old), (after, new) in itertools.product(tables, repeat=2):
            with self.subTest(before=before['mappings'], after=after['mappings']):
                result = domains.compare(fixture(before), fixture(after))
                pairs = set(zip(old, new))
                self.assertEqual(result['counts']['regions'], len(pairs))
                expected = {'added_coverage': [], 'lost_coverage': [], 'changed': []}
                kinds = targets = 0
                for i, j in pairs:
                    if i is None and j is not None:
                        expected['added_coverage'].append(row(after=j))
                    elif j is None and i is not None:
                        expected['lost_coverage'].append(row(before=i))
                    elif i is not None and j is not None:
                        a, b = before['mappings'][i], after['mappings'][j]
                        kinds += a['kind'] != b['kind']
                        targets += a['target'] != b['target']
                        if (a['kind'], a['target']) != (b['kind'], b['target']):
                            expected['changed'].append(row(i, j))
                self.assertEqual(result['counts']['kind_changes'], kinds)
                self.assertEqual(result['counts']['target_changes'], targets)
                for category, rows in expected.items():
                    self.assertCountEqual(result[category], rows)
                    self.assertEqual(result['counts'][category], len(rows))


if __name__ == '__main__':
    unittest.main()
