"""Synthetic archive/restore fence exercise; this is not product authorization."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "research-fixtures" / "t5-lifecycle"))

from archive import (
    MAX_COUNTER,
    Board,
    LifecycleModel,
    PendingEdit,
)


GUILD = "guild-a"
BOARD = "board-a"
SIBLING = "board-b"
LINEAGE = "lineage-a"


class ArchiveLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.model = LifecycleModel(
            [
                Board(GUILD, BOARD, LINEAGE, content=("before",)),
                Board(GUILD, SIBLING, "lineage-b", content=("sibling",)),
            ]
        )

    def test_archive_resume_does_not_accept_edit_from_old_fence(self):
        before = self.model.view(GUILD, BOARD)
        pending = PendingEdit(GUILD, BOARD, before.lineage, before.fence, before.revision, "late")

        archived = self.model.archive(GUILD, BOARD, allowed=True, confirmed_fence=0, audit_ok=True)
        self.assertEqual(archived, "ARCHIVED")
        during = self.model.view(GUILD, BOARD)
        self.assertEqual((during.lifecycle, during.fence, during.lineage), ("archived", 1, LINEAGE))
        self.assertEqual(during.content, before.content)
        self.assertEqual(during.receipts, before.receipts)
        self.assertEqual(during.audit, before.audit + ("archived",))

        reopened = self.model.reopen(GUILD, BOARD, allowed=True, confirmed_fence=1, audit_ok=True)
        self.assertEqual(reopened, "REOPENED")
        active = self.model.view(GUILD, BOARD)
        self.assertEqual((active.lifecycle, active.fence, active.lineage), ("active", 2, LINEAGE))
        self.assertEqual(active.content, before.content)
        self.assertEqual(active.receipts, before.receipts)
        self.assertEqual(active.audit, before.audit + ("archived", "reopened"))
        self.assertEqual(self.model.resume_edit(pending, allowed=True), "FENCE_CHANGED")
        after = self.model.view(GUILD, BOARD)
        self.assertEqual(after.content, before.content)
        self.assertEqual(after.revision, before.revision)
        self.assertEqual(after.receipts, before.receipts)
        self.assertEqual(after.observers, before.observers + ("archived", "reopened"))
        self.assertEqual(after.audit, active.audit)

    def test_denied_archive_and_audit_failure_have_no_effects(self):
        baseline = self.model.view(GUILD, BOARD)
        self.assertEqual(
            self.model.archive(GUILD, BOARD, allowed=False, confirmed_fence=0, audit_ok=True),
            "FORBIDDEN",
        )
        self.assertEqual(self.model.view(GUILD, BOARD), baseline)
        self.assertEqual(
            self.model.archive(GUILD, BOARD, allowed=True, confirmed_fence=0, audit_ok=False),
            "AUDIT_UNAVAILABLE",
        )
        self.assertEqual(self.model.view(GUILD, BOARD), baseline)

    def test_stale_confirmation_has_no_effect(self):
        baseline = self.model.view(GUILD, BOARD)
        result = self.model.archive(GUILD, BOARD, allowed=True, confirmed_fence=4, audit_ok=True)
        self.assertEqual(result, "STALE_CONFIRMATION")
        self.assertEqual(self.model.view(GUILD, BOARD), baseline)

    def test_counter_exhaustion_has_no_effect(self):
        self.model.set_fence(GUILD, BOARD, MAX_COUNTER)
        baseline = self.model.view(GUILD, BOARD)
        result = self.model.archive(
            GUILD, BOARD, allowed=True, confirmed_fence=MAX_COUNTER, audit_ok=True
        )
        self.assertEqual(result, "COUNTER_EXHAUSTED")
        self.assertEqual(self.model.view(GUILD, BOARD), baseline)

    def test_scope_and_sibling_are_independent(self):
        sibling = self.model.view(GUILD, SIBLING)
        self.assertEqual(
            self.model.archive("foreign-guild", BOARD, allowed=True, confirmed_fence=0, audit_ok=True),
            "NOT_FOUND",
        )
        self.assertEqual(self.model.view(GUILD, SIBLING), sibling)
        self.assertEqual(
            self.model.archive(GUILD, BOARD, allowed=True, confirmed_fence=0, audit_ok=True),
            "ARCHIVED",
        )
        self.assertEqual(self.model.view(GUILD, SIBLING), sibling)

    def test_counter_exhaustion_on_resume_has_no_effect(self):
        self.model.archive(GUILD, BOARD, allowed=True, confirmed_fence=0, audit_ok=True)
        self.model.set_fence(GUILD, BOARD, MAX_COUNTER)
        baseline = self.model.view(GUILD, BOARD)
        result = self.model.reopen(
            GUILD, BOARD, allowed=True, confirmed_fence=MAX_COUNTER, audit_ok=True
        )
        self.assertEqual(result, "COUNTER_EXHAUSTED")
        self.assertEqual(self.model.view(GUILD, BOARD), baseline)


if __name__ == "__main__":
    unittest.main()
