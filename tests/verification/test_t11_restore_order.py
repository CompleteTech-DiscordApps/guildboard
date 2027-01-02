import unittest

from scripts.verification.t11_restore_observations import Inventory, Row
from scripts.verification.t11_restore_order import compare_order


SCOPE = ('guild', 'board', 'lineage')


def row(position, operation=None, scope=SCOPE, actor='actor'):
    return Row(*scope, actor, operation or f'op{position}', position)


def inventory(rows=(), through=10, board=('guild', 'board')):
    return Inventory(*board, through, tuple(rows))


class RestoreOrderTest(unittest.TestCase):
    def test_swapped_adjacent_operations_are_reordered_and_input_need_not_be_sorted(self):
        expected = [row(2), row(1)]
        recovered = [row(2, 'op1'), row(1, 'op2')]
        result = compare_order(SCOPE, inventory(expected), inventory(recovered))
        self.assertEqual(result.status, 'reordered')
        self.assertEqual(result.matched_prefix, 0)
        self.assertEqual(result.reordered_count, 2)
        self.assertEqual(result.safe_positions, (1, 2))

    def test_extra_restored_tail_follows_the_confirmed_prefix(self):
        expected = [row(1), row(2)]
        recovered = [row(3, 'tail'), row(2), row(1)]
        result = compare_order(SCOPE, inventory(expected), inventory(recovered))
        self.assertEqual(result.status, 'extra_restored_tail')
        self.assertEqual(result.matched_prefix, 2)
        self.assertEqual(result.extra_restored_count, 1)
        self.assertEqual(result.safe_positions, (3,))

    def test_duplicate_position_is_a_collision_not_a_reorder(self):
        result = compare_order(
            SCOPE,
            inventory([row(4), row(4, 'other')]),
            inventory([row(4)]),
        )
        self.assertEqual(result.status, 'position_collision')
        self.assertEqual(result.collision_count, 1)
        self.assertEqual(result.reordered_count, 0)
        self.assertEqual(result.matched_prefix, 0)
        self.assertEqual(result.safe_positions, (4,))

    def test_identical_operation_labels_from_different_actors_differ(self):
        expected = row(5, 'same', actor='actor-one')
        recovered = row(5, 'same', actor='actor-two')
        result = compare_order(SCOPE, inventory([expected]), inventory([recovered]))
        self.assertEqual(result.status, 'different_at_position')
        self.assertEqual(result.different_count, 1)
        self.assertEqual(result.safe_positions, (5,))

    def test_lineage_change_is_not_compared_as_the_same_operation(self):
        expected = row(6, 'same')
        other_lineage = row(6, 'same', scope=('guild', 'board', 'another-lineage'))
        result = compare_order(SCOPE, inventory([expected]), inventory([other_lineage]))
        self.assertEqual(result.status, 'missing_coverage')
        self.assertEqual(result.missing_coverage_count, 1)
        self.assertEqual(result.matched_prefix, 0)
        self.assertEqual(result.reordered_count, 0)

    def test_unequal_coverage_is_reported_while_overlap_is_compared(self):
        result = compare_order(
            SCOPE,
            inventory([row(2)], through=5),
            inventory([row(2)], through=3),
        )
        self.assertEqual(result.status, 'missing_coverage')
        self.assertEqual(result.missing_coverage_count, 1)
        self.assertEqual(result.matched_prefix, 1)

    def test_result_is_bounded_and_contains_only_safe_positions(self):
        expected = [row(position) for position in range(1, 3)]
        recovered = expected + [row(position, f'tail{position}') for position in range(3, 111)]
        result = compare_order(SCOPE, inventory(expected, through=110),
                               inventory(recovered, through=110))
        self.assertEqual(result.extra_restored_count, 108)
        self.assertEqual(len(result.safe_positions), 100)
        self.assertEqual(result.safe_positions, tuple(range(3, 103)))
        self.assertFalse(hasattr(result, 'board'))
        self.assertFalse(hasattr(result, 'operation'))

    def test_invalid_scope_is_rejected(self):
        with self.assertRaises(ValueError):
            compare_order(('guild', '', 'lineage'), inventory(), inventory())


if __name__ == '__main__':
    unittest.main()
