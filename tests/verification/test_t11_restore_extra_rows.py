"""Synthetic committed and restored inventories for one recovery cut."""

import unittest
from dataclasses import FrozenInstanceError, replace

from scripts.verification.t11_restore_extra_rows import PositionMismatch, compare_extra_rows
from scripts.verification.t11_restore_observations import Inventory, Row, compare as compare_loss


SCOPE = ('guild', 'board', 'current')


def row(position, operation, actor='actor'):
    return Row(*SCOPE, actor, operation, position)


def inventory(*rows, through=10):
    return Inventory(*SCOPE[:2], through, rows)


def compare(source, restored, *, committed_through=10, restored_through=10, cut=8):
    return compare_extra_rows(SCOPE, source, restored, cut=cut,
                              committed_through=committed_through,
                              restored_through=restored_through)


class RestoreExtraRowsTest(unittest.TestCase):
    def test_matching_commits_include_an_operation_whose_ack_was_lost(self):
        first, last = row(0, 'first'), row(8, 'lost-ack')
        restored = inventory(row(8, 'lost-ack'), row(0, 'first'))
        loss = compare_loss(SCOPE, 10, 8, 0, inventory(first), restored)
        self.assertEqual(loss.present, (first,))
        result = compare(inventory(first, last), restored)
        self.assertEqual(result.compared_through, 8)
        self.assertEqual(result.matched, (first, last))
        self.assertEqual(result.unexpected, ())
        self.assertEqual(result.misplaced, ())
        self.assertEqual(result.ambiguous, ())
        self.assertEqual(result.gaps, ())
        with self.assertRaises(FrozenInstanceError):
            result.unexpected = (first,)

    def test_extra_identities_and_moved_operations_are_distinct_from_loss(self):
        original = row(1, 'moved')
        moved = replace(original, position=3)
        other_actor = row(1, 'moved', actor='other')
        extra = row(5, 'restored-only')
        source = inventory(original, row(7, 'source-only'))
        result = compare(source, inventory(extra, other_actor, moved))
        self.assertEqual(result.unexpected, (extra, other_actor))
        self.assertEqual(result.misplaced, (PositionMismatch(original, moved),))
        self.assertEqual(result.ambiguous, ())
        self.assertEqual(result.matched, ())

    def test_reused_positions_and_identities_are_scoped_before_comparison(self):
        current, extra = row(1, 'same'), row(2, 'extra')
        for change in ({'lineage': 'earlier'}, {'guild': 'other'}, {'board': 'other'}):
            with self.subTest(change=change):
                foreign = replace(extra, **change)
                collision = replace(current, operation='unrelated', **change)
                result = compare(inventory(current, foreign, collision),
                                 inventory(current, extra, foreign, collision))
                self.assertEqual(result, compare(inventory(current), inventory(current, extra)))
                self.assertEqual(result.unexpected, (extra,))

    def test_foreign_inventory_cannot_supply_even_matching_rows_or_coverage(self):
        local = inventory(row(2, 'local'))
        for foreign in (replace(local, guild='other'), replace(local, board='other')):
            for pair in ((foreign, local), (local, foreign)):
                with self.subTest(pair=pair), self.assertRaisesRegex(ValueError, 'scope'):
                    compare(*pair)

    def test_cut_takes_precedence_and_complete_prefixes_are_inclusive(self):
        zero, edge, beyond, cut, after = (row(i, f'op{i}') for i in (0, 4, 5, 8, 9))
        restored = inventory(after, cut, beyond, edge, zero)
        result = compare(inventory(through=4), restored)
        self.assertEqual(result.compared_through, 4)
        self.assertEqual(result.unexpected, (zero, edge))
        self.assertEqual(result.beyond_source, (beyond, cut))
        self.assertEqual(result.outside_cut, (after,))
        self.assertEqual(result.gaps, ('source',))
        self.assertEqual(result, compare(inventory(), restored, committed_through=4))
        full = compare(inventory(), restored)
        self.assertIn(cut, full.unexpected)
        self.assertEqual(full.outside_cut, (after,))

    def test_no_complete_commit_reference_cannot_prove_even_a_single_extra(self):
        observed = row(0, 'no-ack')
        result = compare(inventory(), inventory(observed), committed_through=None, cut=0)
        self.assertIsNone(result.compared_through)
        self.assertEqual(result.gaps, ('source',))
        self.assertEqual(result.unexpected, ())
        self.assertEqual(result.beyond_source, (observed,))
        self.assertEqual(compare(inventory(), inventory(observed), committed_through=0,
                                 cut=0).unexpected, (observed,))

    def test_restored_coverage_is_independent_and_gaps_survive_empty_inputs(self):
        scoped, later, past_both = row(2, 'a'), row(3, 'b'), row(7, 'c')
        source = inventory(through=6)
        restored = inventory(scoped, later, past_both)
        result = compare(source, restored, restored_through=2)
        self.assertEqual(result, compare(source, replace(restored, covered_through=2)))
        self.assertEqual(result.compared_through, 2)
        self.assertEqual(result.unexpected, (scoped,))
        self.assertEqual(result.beyond_restored, (later,))
        self.assertEqual(result.beyond_source, (past_both,))
        self.assertEqual(result.gaps, ('source', 'restored'))
        empty = compare(source, inventory(), restored_through=None)
        self.assertIsNone(empty.compared_through)
        self.assertEqual(empty.gaps, result.gaps)

    def test_positive_source_observation_above_watermark_prevents_false_extra(self):
        original, moved = row(9, 'known'), row(3, 'known')
        result = compare(inventory(original, through=3), inventory(moved))
        self.assertEqual(result.unexpected, ())
        self.assertEqual(result.misplaced, (PositionMismatch(original, moved),))

    def test_duplicates_on_either_side_do_not_pick_a_winner(self):
        a, b = row(1, 'a'), row(2, 'b')
        for duplicate in (a, replace(a, position=3), replace(a, operation='other')):
            with self.subTest(duplicate=duplicate):
                disputed = inventory(a, duplicate, b)
                source_conflict = compare(disputed, inventory(a, b))
                self.assertEqual(source_conflict.ambiguous, (a,))
                self.assertEqual(source_conflict.matched, (b,))
                restored_conflict = compare(inventory(b), disputed)
                self.assertEqual(restored_conflict.ambiguous, tuple(sorted((a, duplicate))))
                self.assertEqual(restored_conflict.matched, (b,))
                for result in (source_conflict, restored_conflict):
                    self.assertEqual(result.misplaced, ())
                    self.assertEqual(result.unexpected, ())

    def test_source_position_collision_disputes_both_identity_and_slot(self):
        one, two = row(1, 'a'), row(1, 'b')
        moved, replacement = row(2, 'a'), row(1, 'c')
        extra = row(4, 'extra')
        restored = inventory(replacement, extra, moved)
        for source in (inventory(one, two), inventory(two, one)):
            result = compare(source, restored)
            self.assertEqual(result.ambiguous, (moved, replacement))
            self.assertEqual(result.unexpected, (extra,))
            self.assertEqual(result.misplaced, ())

    def test_mixed_diagnostics_are_independent_of_both_input_orders(self):
        a, b, c = row(1, 'a'), row(2, 'b'), row(3, 'c')
        source = inventory(a, b, c, replace(c, position=4), through=6)
        restored = inventory(row(5, 'z'), replace(b, position=4), a, c, row(6, 'd'),
                             row(7, 'gap'), row(9, 'outside'))
        result = compare(source, restored)
        self.assertEqual(result.unexpected, (row(6, 'd'), row(5, 'z')))
        self.assertEqual(result.ambiguous, (c,))
        self.assertEqual(result.misplaced, (PositionMismatch(b, replace(b, position=4)),))
        classified = (result.matched + result.unexpected + result.ambiguous
                      + tuple(pair.restored for pair in result.misplaced)
                      + result.beyond_source + result.beyond_restored + result.outside_cut)
        self.assertCountEqual(classified, restored.rows)
        for left in (source, replace(source, rows=source.rows[::-1])):
            for right in (restored, replace(restored, rows=restored.rows[::-1])):
                self.assertEqual(compare(left, right), result)

    def test_invalid_limits_scope_and_inputs_are_rejected_without_mutation(self):
        source, restored = inventory(), inventory(row(1, 'a'))
        for name in ('cut', 'committed_through', 'restored_through'):
            for invalid in (True, -1, 2**63, 1.5, '1'):
                with self.subTest(name=name, invalid=invalid), self.assertRaises(ValueError):
                    compare(source, restored, **{name: invalid})
        with self.assertRaises(ValueError):
            compare(source, restored, cut=None)
        with self.assertRaises(ValueError):
            compare(source, source)
        with self.assertRaises(ValueError):
            compare_extra_rows(('guild', 'board', ''), source, restored,
                               committed_through=8, restored_through=8, cut=8)
        for invalid in (inventory(row(-1, 'bad')), inventory(row(1, '')),
                        inventory(through=True), replace(source, rows=(row(1, 'a'),) * 100001)):
            with self.assertRaises(ValueError):
                compare(invalid, restored)
            with self.assertRaises(ValueError):
                compare(source, invalid)
        self.assertEqual(source, inventory())
        self.assertEqual(restored, inventory(row(1, 'a')))


if __name__ == '__main__':
    unittest.main()
