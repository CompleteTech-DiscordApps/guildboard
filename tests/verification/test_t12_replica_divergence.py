"""Content-free synthetic replica projection comparisons."""
import unittest

from scripts.verification.t12_replica_divergence import Checkpoint, Element, compare


def point(peer, revision, elements, *, board='b', lineage='l'):
    return Checkpoint(peer, board, lineage, revision, elements)


class ReplicaDivergence(unittest.TestCase):
    def setUp(self):
        self.same = (Element('e1', 'value', ('asset-a',)), Element('e2', 'v2'))

    def kind(self, left, right):
        return compare((left, right))['mismatch']['kind']

    def test_staggered_samples_compare_only_identical_scope_and_revision(self):
        rows = (point('a', 1, self.same), point('a', 2, self.same),
                point('b', 2, self.same), point('b', 3, (Element('e3', 'other'),)))
        result = compare(rows)
        self.assertEqual(result['status'], 'comparable')
        self.assertEqual(result['comparedScopes'], 3)

    def test_missing_shared_observation_in_declared_peer_set(self):
        rows = (point('a', 7, self.same), point('b', 7, self.same))
        result = compare(rows, expected_peers=('a', 'b', 'c'))
        self.assertEqual(result['mismatch']['kind'], 'missing_observation')
        self.assertEqual((result['mismatch']['revision'], result['mismatch']['rightPeer']), (7, 'c'))

    def test_order_values_and_asset_references_are_distinct(self):
        self.assertEqual(self.kind(point('a', 1, self.same),
                                   point('b', 1, self.same[::-1])), 'ordered_element_list')
        self.assertEqual(self.kind(point('a', 1, self.same), point('b', 1,
            (Element('e1', 'changed', ('asset-a',)), Element('e2', 'v2')))), 'element_values')
        self.assertEqual(self.kind(point('a', 1, self.same), point('b', 1,
            (Element('e1', 'value', ('asset-b',)), Element('e2', 'v2')))), 'asset_references')

    def test_earliest_transient_drift_survives_later_convergence(self):
        rows = (point('a', 4, self.same), point('b', 4, (Element('e1', 'drift', ('asset-a',)),
                Element('e2', 'v2'))), point('a', 5, self.same), point('b', 5, self.same))
        result = compare(rows)
        self.assertEqual(result['mismatch']['revision'], 4)
        self.assertEqual(result['mismatch']['kind'], 'element_values')

    def test_lineages_do_not_cross_compare_and_third_peer_is_unaffected(self):
        rows = (point('a', 1, self.same), point('b', 1, self.same, lineage='restored'),
                point('c', 1, self.same))
        self.assertEqual(compare(rows)['status'], 'comparable')
        rows = (point('a', 2, self.same), point('b', 2, (Element('different', 'x'),)),
                point('c', 2, self.same))
        result = compare(rows)
        self.assertEqual(result['mismatch']['kind'], 'ordered_element_list')
        self.assertEqual((result['mismatch']['leftPeer'], result['mismatch']['rightPeer']), ('a', 'b'))

    def test_exact_duplicates_are_bounded_and_conflicting_duplicates_are_reported(self):
        row = point('a', 1, self.same)
        result = compare((row, row, point('b', 1, self.same)))
        self.assertEqual(result['duplicateCount'], 1)
        self.assertEqual(result['status'], 'comparable')
        conflict = compare((row, point('a', 1, (Element('other', 'x'),))))
        self.assertEqual(conflict['mismatch']['kind'], 'duplicate_observation')

    def test_invalid_and_oversized_inputs_do_not_expose_content(self):
        secret = 'SENSITIVE BOARD CONTENT'
        result = compare((point('a', 1, (Element('e', secret),)), object()))
        self.assertEqual(result['status'], 'invalid_input')
        self.assertNotIn(secret, repr(result))
        self.assertEqual(compare((point('a', 1, self.same),), max_observations=0)['status'],
                         'invalid_input')


if __name__ == '__main__':
    unittest.main()
