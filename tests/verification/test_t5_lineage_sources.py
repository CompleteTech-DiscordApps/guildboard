"""Focused tests for synthetic lineage source inventory auditing."""

import unittest

from scripts.verification.t5_lineage_sources import (
    Board, Checkpoint, CheckpointRef, Lineage, LineageRef, audit_lineages,
)


class LineageSourceTests(unittest.TestCase):
    def codes(self, boards, lineages, checkpoints=()):
        return {finding.code for finding in audit_lineages(boards, lineages, checkpoints)}

    def test_forked_lineages_can_share_an_ancestor(self):
        root = Lineage("g", "b", "root", final_revision=8)
        checkpoint = Checkpoint("g", "b", "root", "cut-4", 4)
        left = Lineage("g", "b", "left", LineageRef("g", "b", "root"),
                       CheckpointRef("g", "b", "root", "cut-4", 4))
        right = Lineage("g", "b", "right", LineageRef("g", "b", "root"),
                        CheckpointRef("g", "b", "root", "cut-4", 4))
        self.assertEqual(self.codes([Board("g", "b", "left")],
                                    [root, left, right], [checkpoint]), set())

    def test_restore_can_source_checkpoint_from_another_lineage_in_same_board(self):
        parent = Lineage("g", "b", "former-active", final_revision=8)
        source = Lineage("g", "b", "retired-source", final_revision=6)
        checkpoint = Checkpoint("g", "b", "retired-source", "cp-4", 4)
        restored = Lineage("g", "b", "fresh", LineageRef("g", "b", "former-active"),
                           CheckpointRef("g", "b", "retired-source", "cp-4", 4))

        self.assertEqual(self.codes([Board("g", "b", "fresh")],
                                    [parent, source, restored], [checkpoint]), set())

    def test_absent_optional_provenance_is_valid(self):
        lineage = Lineage("g", "b", "fresh")
        self.assertEqual(self.codes([Board("g", "b", "fresh")], [lineage]), set())

    def test_active_pointer_must_resolve_exactly_once(self):
        board = Board("g", "b", "same")
        self.assertIn("active_lineage_missing", self.codes([board], []))
        self.assertIn("active_lineage_ambiguous", self.codes(
            [board], [Lineage("g", "b", "same"), Lineage("g", "b", "same")]))

    def test_repeated_ids_in_other_board_do_not_make_lookup_ambiguous(self):
        lineages = [Lineage("g", "b1", "repeat"), Lineage("g", "b2", "repeat")]
        boards = [Board("g", "b1", "repeat"), Board("g", "b2", "repeat")]
        self.assertEqual(self.codes(boards, lineages), set())

    def test_parent_and_checkpoint_scope_must_match(self):
        source = Lineage("g", "b", "source", final_revision=9)
        child = Lineage("g", "b", "child", LineageRef("g", "other", "source"),
                        CheckpointRef("foreign", "b", "source", "cp", 3))
        codes = self.codes([Board("g", "b", "child")], [source, child])
        self.assertIn("parent_scope_mismatch", codes)
        self.assertIn("checkpoint_scope_mismatch", codes)

    def test_unknown_parent_is_missing_evidence_not_a_cycle(self):
        child = Lineage("g", "b", "child", LineageRef("g", "b", "absent"))
        codes = self.codes([Board("g", "b", "child")], [child])
        self.assertIn("parent_missing", codes)
        self.assertNotIn("parent_cycle", codes)

    def test_two_node_and_self_cycles_are_proven(self):
        a = Lineage("g", "b", "a", LineageRef("g", "b", "b"))
        b = Lineage("g", "b", "b", LineageRef("g", "b", "a"))
        self.assertEqual(self.codes([], [a, b]), {"parent_cycle"})
        self.assertEqual(self.codes([], [Lineage("g", "b", "self",
                                                  LineageRef("g", "b", "self"))]),
                         {"parent_cycle"})

    def test_checkpoint_beyond_known_final_cut_is_rejected(self):
        source = Lineage("g", "b", "source", final_revision=5)
        child = Lineage("g", "b", "child", LineageRef("g", "b", "source"),
                        CheckpointRef("g", "b", "source", "cp", 6))
        checkpoint = Checkpoint("g", "b", "source", "cp", 6)
        self.assertIn("checkpoint_beyond_source_cut",
                      self.codes([Board("g", "b", "child")], [source, child], [checkpoint]))

    def test_checkpoint_revision_must_match_inventory_record(self):
        source = Lineage("g", "b", "source", final_revision=8)
        child = Lineage("g", "b", "child", LineageRef("g", "b", "source"),
                        CheckpointRef("g", "b", "source", "cp", 4))
        checkpoint = Checkpoint("g", "b", "source", "cp", 5)
        self.assertIn("checkpoint_revision_mismatch",
                      self.codes([Board("g", "b", "child")], [source, child], [checkpoint]))

    def test_deep_parent_chain_does_not_use_recursion(self):
        count = 2500
        lineages = [Lineage("g", "b", str(i),
                            LineageRef("g", "b", str(i - 1)) if i else None)
                    for i in range(count)]
        self.assertEqual(self.codes([Board("g", "b", str(count - 1))], lineages), set())


if __name__ == "__main__":
    unittest.main()
