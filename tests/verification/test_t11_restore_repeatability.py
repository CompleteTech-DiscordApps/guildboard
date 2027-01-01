import unittest

from scripts.verification.t11_restore_observations import Inventory, Row
from scripts.verification.t11_restore_repeatability import Restoration, compare_repeatability


SCOPE = ('guild', 'board', 'lineage')
GENERATION = 'generation-1'


def row(position, operation=None, actor='actor', scope=SCOPE):
    return Row(*scope, actor, operation or f'op{position}', position)


def inventory(rows=(), through=10, board=('guild', 'board')):
    return Inventory(*board, through, tuple(rows))


def restoration(rows=(), through=10, generation=GENERATION, scope=SCOPE, cut=6):
    return Restoration(generation, scope, cut, inventory(rows, through, scope[:2]))


def compare(acknowledged, first, second, cut=6, bound=2, generation=GENERATION,
            scope=SCOPE, high_water=10):
    return compare_repeatability(
        scope, high_water, cut, bound, generation, inventory(acknowledged), first, second
    )


class RestoreRepeatabilityTest(unittest.TestCase):
    def test_equal_incomplete_runs_remain_unresolved_with_both_gaps(self):
        acknowledged = row(8)
        result = compare(
            [acknowledged], restoration([], through=4), restoration([], through=4)
        )

        self.assertEqual(result.first.unresolved, (acknowledged,))
        self.assertEqual(result.second.unresolved, (acknowledged,))
        self.assertEqual(result.first.gaps, result.second.gaps)
        self.assertTrue(result.first.gaps)
        self.assertEqual(result.consistently_missing, ())
        self.assertEqual(result.unresolved, (acknowledged,))

    def test_equal_wrong_runs_are_consistently_missing_not_correct(self):
        acknowledged = row(5)
        result = compare(
            [acknowledged], restoration([], through=10), restoration([], through=10)
        )

        self.assertEqual(result.first.missing, (acknowledged,))
        self.assertEqual(result.second.missing, (acknowledged,))
        self.assertEqual(result.consistently_missing, (acknowledged,))
        self.assertEqual(result.newly_missing, ())

    def test_reordered_inventory_rows_produce_equal_aligned_results(self):
        acknowledged = (row(2), row(5), row(8))
        first = restoration([acknowledged[2], acknowledged[0], acknowledged[1]])
        second = restoration([acknowledged[1], acknowledged[2], acknowledged[0]])

        result = compare(acknowledged, first, second)

        self.assertEqual(result.first, result.second)
        self.assertEqual(result.consistently_missing, ())
        self.assertEqual(result.unresolved, ())

    def test_coincident_operation_ids_across_actors_remain_distinct(self):
        alice = row(3, operation='shared-op', actor='alice')
        bob = row(4, operation='shared-op', actor='bob')
        result = compare(
            [alice, bob], restoration([alice, bob]), restoration([alice])
        )

        self.assertEqual(result.first.present, (alice, bob))
        self.assertEqual(result.second.present, (alice,))
        self.assertEqual(result.newly_missing, (bob,))
        self.assertEqual(result.consistently_missing, ())

    def test_different_coverage_frontiers_keep_missing_and_unresolved_separate(self):
        acknowledged = row(8)
        result = compare(
            [acknowledged], restoration([], through=9), restoration([], through=4)
        )

        self.assertEqual(result.first.missing, (acknowledged,))
        self.assertEqual(result.second.unresolved, (acknowledged,))
        self.assertTrue(result.first.gaps)
        self.assertTrue(result.second.gaps)
        self.assertEqual(result.consistently_missing, ())
        self.assertEqual(result.unresolved, (acknowledged,))

    def test_divergence_at_approved_cut_is_newly_missing(self):
        at_cut = row(6)
        result = compare(
            [at_cut], restoration([at_cut]), restoration([], through=10), cut=6
        )

        self.assertEqual(result.first.present, (at_cut,))
        self.assertEqual(result.second.missing, (at_cut,))
        self.assertEqual(result.newly_missing, (at_cut,))
        self.assertEqual(result.consistently_missing, ())

    def test_cut_generation_and_scope_mismatches_are_rejected(self):
        baseline = restoration()
        mismatches = (
            restoration(generation='other-generation'),
            restoration(scope=('guild', 'other-board', 'lineage')),
            restoration(scope=('guild', 'board', 'other-lineage')),
            restoration(cut=7),
        )
        for bad in mismatches:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                compare([], baseline, bad)

    def test_each_comparison_preserves_its_own_contradictions(self):
        expected = row(5, operation='op')
        moved = row(7, operation='op')
        result = compare(
            [expected], restoration([moved]), restoration([expected])
        )

        self.assertEqual(result.first.contradictions, (expected, moved))
        self.assertEqual(result.second.contradictions, ())
        self.assertEqual(result.first.loss, 'contradictory')
        self.assertEqual(result.second.loss, 'none')
        self.assertEqual(len(result.inconsistently_positioned), 1)
        disagreement = result.inconsistently_positioned[0]
        self.assertEqual(disagreement.identity, expected.identity)
        self.assertEqual(disagreement.first, (expected, moved))
        self.assertEqual(disagreement.second, (expected,))


if __name__ == '__main__':
    unittest.main()
