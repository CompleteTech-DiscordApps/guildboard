"""Offline partition checks for caller-supplied synthetic recovery evidence."""

import unittest
from dataclasses import FrozenInstanceError

from scripts.verification.t11_restore_observations import Comparison, Inventory, Row, compare


SCOPE = ('guild', 'board', 'lineage')
FOREIGN = ('guild', 'board', 'other-lineage')


def row(actor, operation, position, scope=SCOPE):
    return Row(*scope, actor, operation, position)


def inventory(rows, through):
    return Inventory('guild', 'board', through, tuple(rows))


class RestorePartitionsTest(unittest.TestCase):
    def test_mixed_evidence_keeps_undisputed_partitions_with_conflict_priority(self):
        first = row('a', 'shared', 2)
        second = row('a', 'shared', 4)
        collision = row('b', 'other', 4)
        present_a = row('z', 'present-a', 1)
        present_b = row('z', 'present-b', 7)
        missing_a = row('z', 'missing-a', 3)
        missing_b = row('z', 'missing-b', 8)
        unresolved = row('z', 'unresolved', 11)
        acknowledged = [second, present_b, missing_b, first, unresolved, present_a, missing_a]
        recovered = [collision, present_b, second, present_a]
        expected = Comparison(
            present=(present_a, present_b),
            missing=(missing_a, missing_b),
            unresolved=(unresolved,),
            gaps=('recovered: incomplete coverage',
                  'recovered: absence not established for acknowledged rows'),
            contradictions=(first, second, collision),
            loss='contradictory',
        )

        result = compare(SCOPE, 12, 5, 1, inventory(acknowledged, 12),
                         inventory(recovered, 9))
        self.assertEqual(result, expected)
        repeated = compare(SCOPE, 12, 5, 1,
                           inventory(list(reversed(acknowledged)) + acknowledged, 12),
                           inventory(list(reversed(recovered)) + recovered, 9))
        self.assertEqual(repeated, expected)
        self.assertEqual(repeated, result)
        with self.assertRaises(FrozenInstanceError):
            result.loss = 'none'
        with self.assertRaises(FrozenInstanceError):
            result.present[0].position = 99

    def test_actor_scoped_operation_and_foreign_lineage_collisions_are_clean(self):
        alice = row('alice', 'same-operation', 2)
        bob = row('bob', 'same-operation', 4)
        foreign_alice = row('alice', 'same-operation', 4, FOREIGN)
        foreign_bob = row('bob', 'different-operation', 2, FOREIGN)
        acknowledgments = [bob, foreign_alice, alice, foreign_bob]
        recovered = [foreign_bob, alice, foreign_alice, bob]
        expected = Comparison(present=(alice, bob), missing=(), unresolved=(), gaps=(),
                              contradictions=(), loss='none')

        result = compare(SCOPE, 10, 5, 1, inventory(acknowledgments, 10),
                         inventory(recovered, 10))
        self.assertEqual(result, expected)
        repeated = compare(SCOPE, 10, 5, 1,
                           inventory(list(reversed(acknowledgments)) + acknowledgments, 10),
                           inventory(list(reversed(recovered)) + recovered, 10))
        self.assertEqual(repeated, expected)
        self.assertEqual(repeated, result)


if __name__ == '__main__':
    unittest.main()
