import unittest

from scripts.verification.t11_restore_readback import BoardState, Observation, compare


def state(guild='g1', board='b1', lineage='l1', revision=4, digest='sha256:state', assets=()):
    return BoardState(guild, board, lineage, revision, digest, tuple(assets))


def read(reader, **changes):
    values = dict(guild='g1', board='b1', lineage='l1', reader=reader,
                  revision=4, digest='sha256:state', assets=())
    values.update(changes)
    return Observation(**values)


class RestoreReadbackTest(unittest.TestCase):
    def test_independent_matching_reads_are_clean(self):
        result = compare([state(assets=(('asset-a', 'v2'),))],
                         [read('reader-one', assets=(('asset-a', 'v2'),))],
                         [read('reader-two', assets=(('asset-a', 'v2'),))])
        self.assertEqual(result.transient, ())
        self.assertEqual(result.persistent, ())
        self.assertEqual(result.gaps, ())

    def test_stale_fresh_read_makes_initially_correct_board_persistently_wrong(self):
        expected = state()
        first = read('reader-one')
        fresh = read('reader-two', revision=3, digest='sha256:stale')
        result = compare([expected], [first], [fresh])
        self.assertEqual({m.field for m in result.persistent}, {'revision', 'digest'})
        self.assertEqual(result.transient, ())

    def test_initial_mismatch_repaired_by_fresh_read_is_transient(self):
        result = compare([state()], [read('reader-one', revision=3)], [read('reader-two')])
        self.assertEqual([(m.field, m.scope) for m in result.transient], [('revision', ('g1', 'b1', 'l1'))])
        self.assertEqual(result.persistent, ())

    def test_asset_inventory_mismatch_is_independent_of_matching_digest(self):
        expected = state(assets=(('asset-a', 'v2'), ('asset-b', 'v7')))
        result = compare([expected],
                         [read('reader-one', assets=expected.assets)],
                         [read('reader-two', assets=(('asset-a', 'v2'),))])
        self.assertEqual([(m.field, m.expected, m.fresh) for m in result.persistent],
                         [('assets', expected.assets, (('asset-a', 'v2'),))])

    def test_asset_inventory_order_does_not_change_the_result(self):
        expected = state(assets=(('asset-b', 'v7'), ('asset-a', 'v2')))
        result = compare([expected],
                         [read('reader-one', assets=expected.assets)],
                         [read('reader-two', assets=tuple(reversed(expected.assets)))])
        self.assertEqual(result.persistent, ())

    def test_replaying_first_observation_does_not_count_as_fresh_read(self):
        original = read('same-reader', revision=3)
        result = compare([state()], [original], [original])
        self.assertEqual(result.missing_second_reads, (('g1', 'b1', 'l1'),))
        self.assertIn('reader_not_independent', {gap.code for gap in result.gaps})
        self.assertEqual(result.transient, ())
        self.assertEqual(result.persistent, ())

    def test_conflicting_first_reads_still_exclude_their_readers(self):
        result = compare(
            [state()],
            [read('reader-one', revision=3), read('reader-two')],
            [read('reader-one', revision=3)],
        )
        self.assertEqual(result.missing_second_reads, (('g1', 'b1', 'l1'),))
        self.assertIn('reader_not_independent', {gap.code for gap in result.gaps})

    def test_missing_second_read_is_reported(self):
        result = compare([state()], [read('reader-one')], [])
        self.assertEqual(result.missing_second_reads, (('g1', 'b1', 'l1'),))
        self.assertIn('missing_second_read', {gap.code for gap in result.gaps})

    def test_unexpected_board_is_reported_by_full_tenant_scope(self):
        extra = read('reader-two', guild='g2', board='b1', lineage='l1')
        result = compare([state()], [read('reader-one')], [read('reader-two'), extra])
        self.assertEqual(result.unexpected, (('g2', 'b1', 'l1'),))

    def test_colliding_board_ids_in_different_guilds_remain_distinct(self):
        expected = [state('g1', 'shared', revision=1), state('g2', 'shared', revision=9)]
        first = [read('r1', guild='g1', board='shared', revision=1),
                 read('r2', guild='g2', board='shared', revision=9)]
        fresh = [read('r3', guild='g1', board='shared', revision=1),
                 read('r4', guild='g2', board='shared', revision=9)]
        result = compare(expected, first, fresh)
        self.assertEqual(result.transient, ())
        self.assertEqual(result.persistent, ())
        self.assertEqual(result.gaps, ())

    def test_conflicting_duplicates_create_a_gap_and_are_not_chosen(self):
        result = compare([state()], [read('reader-one')],
                         [read('reader-two'), read('reader-two', digest='sha256:other')])
        self.assertEqual(len(result.conflicts), 1)
        self.assertEqual(result.missing_second_reads, (('g1', 'b1', 'l1'),))
        self.assertIn('conflicting_duplicate', {gap.code for gap in result.gaps})

    def test_invalid_scope_and_duplicate_asset_names_are_rejected(self):
        with self.assertRaises(ValueError):
            compare([state(revision=True)], [], [])
        with self.assertRaises(ValueError):
            compare([state(assets=(('a', '1'), ('a', '2')))], [], [])
        with self.assertRaises(ValueError):
            compare([state(), state()], [], [])


if __name__ == '__main__':
    unittest.main()
