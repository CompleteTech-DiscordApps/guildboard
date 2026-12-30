import unittest

from scripts.verification.t11_restore_observations import Inventory, Row, compare


class MultiBoardRecoveryTest(unittest.TestCase):
    def test_colliding_labels_are_compared_per_board_and_lineage(self):
        # Every scope intentionally reuses actor, operation, and position labels.
        # Only the full guild/board/lineage scope can distinguish the rows.
        board_a = ("guild-a", "board", "current")
        board_b = ("guild-b", "board", "current")
        old_lineage = ("guild-b", "board", "earlier")
        a_row = Row(*board_a, "actor", "op", 6)
        b_row = Row(*board_b, "actor", "op", 6)
        old_row = Row(*old_lineage, "actor", "op", 6)

        def inv(guild, rows, through=6):
            return Inventory(guild, "board", through, tuple(rows))

        complete = compare(board_a, 6, 4, 2, inv("guild-a", (a_row,)),
                           inv("guild-a", (a_row,)))
        loss = compare(board_b, 6, 4, 2, inv("guild-b", (b_row,)),
                       inv("guild-b", ()))

        self.assertEqual(complete.present, (a_row,))
        self.assertEqual((complete.missing, complete.unresolved, complete.loss), ((), (), "none"))
        self.assertEqual(loss.present, ())
        self.assertEqual(loss.missing, (b_row,))
        self.assertEqual(loss.unresolved, ())
        self.assertEqual(loss.loss, "within_bound")

        # Reuse operation and position labels in an earlier lineage. It is not
        # evidence for the current lineage on board B.
        foreign_lineage = compare(board_b, 6, 4, 2, inv("guild-b", (b_row,)),
                                  inv("guild-b", (old_row,)))
        self.assertEqual(foreign_lineage.present, ())
        self.assertEqual(foreign_lineage.missing, (b_row,))
        self.assertEqual(foreign_lineage.unresolved, ())
        self.assertEqual(foreign_lineage.loss, "within_bound")

        # A foreign, short recovered inventory cannot establish absence. The
        # short acknowledgment prefix also reports its own coverage gap.
        incomplete_foreign = compare(
            board_b, 6, 4, 2, inv("guild-b", (b_row,), through=5),
            inv("guild-a", (a_row,), through=3),
        )
        self.assertEqual(incomplete_foreign.present, ())
        self.assertEqual(incomplete_foreign.missing, ())
        self.assertEqual(incomplete_foreign.unresolved, (b_row,))
        self.assertEqual(incomplete_foreign.gaps, (
            "acknowledgments: incomplete coverage",
            "recovered: foreign source",
            "recovered: absence not established for acknowledged rows",
        ))
        self.assertEqual(incomplete_foreign.loss, "unknown")

        # A pooled identity/position membership check sees board A's matching
        # labels and can falsely count board B as present.
        pooled_keys = {(row.actor, row.operation, row.position)
                       for row in complete.present + loss.present}
        self.assertIn((b_row.actor, b_row.operation, b_row.position), pooled_keys)
        self.assertEqual(len(complete.present) + len(loss.present), 1)
        self.assertEqual(len(loss.missing), 1)


if __name__ == "__main__":
    unittest.main()
