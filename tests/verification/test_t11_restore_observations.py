import unittest

from scripts.verification.t11_restore_observations import Inventory, Row, compare


SCOPE = ('guild', 'board', 'lineage')

def row(position, operation=None, scope=SCOPE, actor='actor'):
    return Row(*scope, actor, operation or f'op{position}', position)


def inventory(rows=(), through=10, board=('guild', 'board')):
    return Inventory(*board, through, tuple(rows))


class RestoreObservationsTest(unittest.TestCase):
    def test_presence_and_missing_with_complete_coverage(self):
        result = compare(SCOPE, 10, 6, 2, inventory([row(5), row(8)]), inventory([row(5)]))
        self.assertEqual(result.present, (row(5),))
        self.assertEqual(result.missing, (row(8),))
        self.assertEqual(result.loss, 'within_bound')
        self.assertEqual(result.gaps, ())

    def test_cut_and_post_cut_breach_remain_visible_with_unrelated_gap(self):
        for position, loss in [(6, 'at_or_before_cut'), (9, 'outside_bound')]:
            with self.subTest(position=position):
                result = compare(SCOPE, 10, 6, 2, inventory([row(position)], 8),
                                 inventory([], position))
                self.assertEqual(result.loss, loss)
                self.assertEqual(result.missing, (row(position),))
                self.assertTrue(result.gaps)

    def test_foreign_source_and_rows_cannot_establish_absence_or_presence(self):
        foreign = inventory([row(5)], board=('other', 'board'))
        result = compare(SCOPE, 10, 6, 2, inventory([row(5)]), foreign)
        self.assertEqual(result.missing, ())
        self.assertEqual(result.unresolved, (row(5),))
        self.assertTrue(result.gaps)
        result = compare(SCOPE, 10, 6, 2, foreign, inventory([row(5)]))
        self.assertEqual(result.present, ())
        self.assertTrue(result.gaps)
        foreign_row = row(5, scope=('guild', 'board', 'other'))
        result = compare(SCOPE, 10, 6, 2, inventory([row(5)]), inventory([foreign_row]))
        self.assertEqual(result.missing, (row(5),))

    def test_verified_row_establishes_presence_above_watermark(self):
        result = compare(SCOPE, 10, 6, 2, inventory([row(9)], 2), inventory([row(9)], 1))
        self.assertEqual(result.present, (row(9),))
        self.assertEqual(result.unresolved, ())
        self.assertTrue(result.gaps)
        self.assertEqual(result.loss, 'unknown')

    def test_identity_and_position_contradictions_across_sources(self):
        for other in (row(5, 'other'), row(6, 'op5')):
            with self.subTest(other=other):
                result = compare(SCOPE, 10, 6, 2, inventory([row(5)]), inventory([other]))
                self.assertTrue(result.contradictions)
                self.assertEqual(result.loss, 'contradictory')
                self.assertEqual(result.missing, ())
        result = compare(SCOPE, 10, 6, 2, inventory([row(5), row(6, 'op5')]), inventory())
        self.assertTrue(result.contradictions)

    def test_high_water_bounds_both_scoped_inventories(self):
        at_mark, above = row(10), row(11)
        for source in ('acknowledgments', 'recovered', 'both'):
            with self.subTest(source=source):
                acknowledgments = [at_mark, above] if source != 'recovered' else [at_mark]
                recovered = [above] if source != 'acknowledgments' else []
                result = compare(SCOPE, 10, 6, 2, inventory(acknowledgments, 11),
                                 inventory(recovered, 11))
                self.assertEqual(result.contradictions, (above,))
                self.assertEqual(result.loss, 'contradictory')
                self.assertEqual(result.missing, (at_mark,))
                self.assertNotIn(above, result.missing)
                self.assertNotIn(above, result.present)
                self.assertNotIn(above, result.unresolved)
        result = compare(SCOPE, 10, 6, 2, inventory([at_mark]), inventory([at_mark]))
        self.assertEqual(result.present, (at_mark,))
        self.assertEqual(result.contradictions, ())
        self.assertEqual(result.loss, 'none')
        foreign = row(11, scope=('guild', 'board', 'other'))
        result = compare(SCOPE, 10, 6, 2, inventory([foreign]), inventory([foreign]))
        self.assertEqual(result.contradictions, ())
        self.assertEqual(result.loss, 'none')

    def test_missing_bound_and_cut_are_unknown_but_conflict_still_reported(self):
        self.assertEqual(compare(SCOPE, 10, 6, None, inventory(), inventory()).loss, 'unknown')
        result = compare(SCOPE, 10, None, 2, inventory([row(5)]), inventory([row(6, 'op5')]))
        self.assertEqual(result.loss, 'contradictory')

    def test_invalid_inputs_fail_without_mutation(self):
        for kwargs in ({'high_water': True}, {'cut': 11}, {'bound': -1}, {'scope': ('', 'b', 'l')}):
            args = dict(scope=SCOPE, high_water=10, cut=6, bound=2,
                        acknowledgments=inventory([row(5)]), recovered=inventory())
            args.update(kwargs)
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                compare(**args)
        with self.assertRaises(ValueError):
            compare(SCOPE, 10, 6, 2, inventory([row(-1)]), inventory())


if __name__ == '__main__':
    unittest.main()
