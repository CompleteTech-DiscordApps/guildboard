import unittest

from scripts.verification.t5_restore_final_cut import (
    Audit,
    Board,
    Capture,
    ExpectedRestore,
    Lifecycle,
    Lineage,
    Outbox,
    Receipt,
    compare,
)


SCOPE = ("guild", "board")
OTHER = ("guild", "other-board")


def board(scope=SCOPE, lineage="old", revision=4, generation=7, projection=(("x", "old"),)):
    return Board(scope, lineage, revision, generation, projection)


def capture(target=None, *, lineages=None, events=(), receipts=(), outbox=(), audits=(), other=None):
    target = target or board()
    boards = (target,) + ((other,) if other is not None else ())
    if lineages is None:
        lineages = (Lineage(target.scope, target.active_lineage, None, 0, None,
                            projection=target.projection),)
    return Capture(boards, tuple(lineages), tuple(events), tuple(receipts), tuple(outbox), tuple(audits))


def committed(before=None, *, operation="restore-1", new="fresh-1", source="checkpoint-1",
              projection=(("x", "restored"),), revision=5, generation=8,
              include_audit=True, include_outbox=True, event_source=None,
              receipt_copies=1, other=None):
    before = before or capture(other=other)
    old = before.boards[0]
    after_board = Board(SCOPE, new, 0, generation, projection)
    records = [Lineage(SCOPE, "old", None, 0, revision, projection=old.projection),
               Lineage(SCOPE, new, "old", 0, None, source, projection)]
    event = Lifecycle(SCOPE, operation, source if event_source is None else event_source,
                      old.active_lineage, new, revision)
    receipt = Receipt(SCOPE, operation, old.active_lineage, revision, new)
    outbox = Outbox(SCOPE, operation, old.active_lineage, revision, new)
    audit = Audit(SCOPE, operation, old.active_lineage, revision, new, "document_restore")
    return capture(after_board, lineages=records, events=(event,),
                   receipts=(receipt,) * receipt_copies,
                   outbox=(outbox,) if include_outbox else (),
                   audits=(audit,) if include_audit else (), other=other)


class RestoreFinalCutTests(unittest.TestCase):
    def expected(self, operation="restore-1", source="checkpoint-1", projection=(("x", "restored"),)):
        return ExpectedRestore(SCOPE, operation, source, projection)

    def test_restore_records_exact_old_cut_and_fresh_active_projection(self):
        before = capture(other=board(OTHER, "control", 9, 3, (("keep", "same"),)))
        after = committed(before, other=before.boards[1])
        result = compare(before, after, self.expected())
        self.assertEqual(result.status, "verified")
        self.assertEqual(result.findings, ())

    def test_two_successive_restores_each_close_the_current_lineage_once(self):
        before = capture()
        middle = committed(before)
        second_before = Capture((middle.boards[0],), middle.lineages, middle.events,
                                middle.receipts, middle.outbox, middle.audits)
        final_board = Board(SCOPE, "fresh-2", 0, 9, (("x", "restored-again"),))
        second = Lifecycle(SCOPE, "restore-2", "checkpoint-2", "fresh-1", "fresh-2", 1)
        final = Capture(
            (final_board,),
            tuple(Lineage(row.scope, row.lineage, row.parent, row.initial_revision,
                          1 if row.lineage == "fresh-1" else row.final_revision,
                          row.source_checkpoint, row.projection)
                  for row in middle.lineages) +
            (Lineage(SCOPE, "fresh-2", "fresh-1", 0, None, "checkpoint-2", (("x", "restored-again"),)),),
            middle.events + (second,),
            middle.receipts + (Receipt(SCOPE, "restore-2", "fresh-1", 1, "fresh-2"),),
            middle.outbox + (Outbox(SCOPE, "restore-2", "fresh-1", 1, "fresh-2"),),
            middle.audits + (Audit(SCOPE, "restore-2", "fresh-1", 1, "fresh-2", "document_restore"),),
        )
        first_result = compare(before, middle, self.expected())
        second_result = compare(second_before, final,
                                self.expected("restore-2", "checkpoint-2", (("x", "restored-again"),)))
        self.assertEqual((first_result.status, second_result.status), ("verified", "verified"))

    def test_missing_audit_or_outbox_is_unresolved(self):
        before = capture()
        for after in (committed(before, include_audit=False), committed(before, include_outbox=False)):
            with self.subTest(after=after):
                self.assertEqual(compare(before, after, self.expected()).status, "unresolved")

    def test_mismatched_source_checkpoint_is_contradictory(self):
        result = compare(capture(), committed(event_source="different-checkpoint"), self.expected())
        self.assertEqual(result.status, "contradictory")
        self.assertTrue(result.findings)

    def test_reused_operation_observed_twice_is_not_counted_as_two_acceptances(self):
        result = compare(capture(), committed(receipt_copies=2), self.expected())
        self.assertEqual(result.status, "contradictory")
        self.assertIn("operation identity observed more than once", result.findings)

    def test_proven_rollback_preserves_old_head_without_acceptance_records(self):
        before = capture()
        result = compare(before, before, self.expected(), outcome="rolled_back")
        self.assertEqual(result.status, "rolled_back")

    def test_uncertain_outcome_stays_unresolved_even_with_no_visible_delta(self):
        before = capture()
        result = compare(before, before, self.expected(), outcome="uncertain")
        self.assertEqual(result.status, "unresolved")

    def test_unrelated_board_control_must_remain_unchanged(self):
        before = capture(other=board(OTHER, "control", 9, 3, (("keep", "same"),)))
        after = committed(before, other=board(OTHER, "control", 10, 3, (("keep", "changed"),)))
        result = compare(before, after, self.expected())
        self.assertEqual(result.status, "contradictory")
        self.assertIn("unrelated board changed", result.findings)

    def test_invalid_or_unbounded_captures_fail_closed(self):
        with self.assertRaises(ValueError):
            compare(capture(), capture(), self.expected(), outcome="maybe")
        malformed = Capture((), (), (), (), (), ())
        with self.assertRaises(ValueError):
            compare(malformed, malformed, self.expected())


if __name__ == "__main__":
    unittest.main()
