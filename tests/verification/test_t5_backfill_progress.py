"""Focused tests for a synthetic resumable T5 backfill model."""

import unittest

from scripts.verification.t5_backfill_progress import (
    BackfillState,
    FenceError,
    Interrupted,
    SourceRow,
    run_backfill,
)


GENERATION = "generation-1"
DIGEST = "a" * 64
OWNER = 7


def inventory():
    # Identical board selectors in separate guilds must remain separate scopes.
    return [
        SourceRow("g1", "shared", "a", {"value": 1}),
        SourceRow("g1", "shared", "b", {"value": 2}),
        SourceRow("g1", "shared", "c", {"value": 3}),
        SourceRow("g2", "shared", "a", {"value": 4}),
        SourceRow("g2", "shared", "b", {"value": 5}),
    ]


def state():
    return BackfillState(
        generation=GENERATION,
        migration_digest=DIGEST,
        owner_epoch=OWNER,
        scopes=(("g1", "shared"), ("g2", "shared"), ("g3", "empty")),
        receipts={("g1", "shared", "receipt-1"): "kept"},
    )


class BackfillProgressTests(unittest.TestCase):
    def test_clean_run_is_scope_ordered_and_preserves_receipts(self):
        result = state()
        run_backfill(result, inventory(), batch_size=2)
        self.assertEqual(result.progress, {("g1", "shared"): 3,
                                          ("g2", "shared"): 2,
                                          ("g3", "empty"): 0})
        self.assertEqual(
            result.effects,
            {
                ("g1", "shared", "a"): {"value": 1},
                ("g1", "shared", "b"): {"value": 2},
                ("g1", "shared", "c"): {"value": 3},
                ("g2", "shared", "a"): {"value": 4},
                ("g2", "shared", "b"): {"value": 5},
            },
        )
        self.assertEqual(result.receipts, {("g1", "shared", "receipt-1"): "kept"})
        self.assertEqual(result.completed_scopes, result.scopes)

    def test_resume_at_every_boundary_matches_clean_state(self):
        clean = state()
        run_backfill(clean, inventory(), batch_size=2)

        # before_batch and after_batch apply to each nonempty batch; before_journal
        # models effects durable while the scope cursor still points at the old batch.
        boundary_count = 0
        for phase in ("before_batch", "after_batch", "before_journal"):
            probe = state()
            run_backfill(probe, inventory(), batch_size=2)
            points = probe.boundary_trace[phase]
            for point in points:
                interrupted = state()
                with self.assertRaises(Interrupted):
                    run_backfill(interrupted, inventory(), batch_size=2,
                                 interrupt_at=(phase, point))
                run_backfill(interrupted, inventory(), batch_size=2)
                self.assertEqual(interrupted.effects, clean.effects, (phase, point))
                self.assertEqual(interrupted.progress, clean.progress, (phase, point))
                self.assertEqual(interrupted.receipts, clean.receipts)
                self.assertEqual(interrupted.journal, clean.journal)
                boundary_count += 1
        self.assertGreaterEqual(boundary_count, 9)

    def test_retry_checks_unjournaled_observed_effects_before_advancing(self):
        current = state()
        with self.assertRaises(Interrupted):
            run_backfill(current, inventory(), batch_size=2,
                         interrupt_at=("before_journal", 0))
        self.assertEqual(current.progress.get(("g1", "shared"), 0), 0)
        self.assertEqual(len(current.effects), 2)
        current.observation_checks = 0
        run_backfill(current, inventory(), batch_size=2)
        self.assertGreater(current.observation_checks, 0)
        self.assertEqual(current.progress[("g1", "shared")], 3)

    def test_incomplete_scope_is_not_skipped_after_empty_scope_or_partial_batch(self):
        current = state()
        with self.assertRaises(Interrupted):
            run_backfill(current, inventory(), batch_size=2,
                         interrupt_at=("before_batch", 2))
        self.assertEqual(current.progress[("g1", "shared")], 3)
        self.assertEqual(current.progress.get(("g2", "shared"), 0), 0)
        self.assertEqual(current.completed_scopes, (("g1", "shared"),))
        run_backfill(current, inventory(), batch_size=2)
        self.assertEqual(current.completed_scopes, current.scopes)

    def test_changed_generation_digest_and_stale_owner_are_fenced(self):
        for changes in ({"generation": "generation-2"},
                        {"migration_digest": "b" * 64}, {"owner_epoch": OWNER - 1}):
            with self.subTest(changes=changes):
                current = state()
                run_backfill(current, inventory(), batch_size=2)
                for key, value in changes.items():
                    setattr(current, key, value)
                effects_before = dict(current.effects)
                progress_before = dict(current.progress)
                with self.assertRaises(FenceError):
                    run_backfill(current, inventory(), batch_size=2)
                self.assertEqual(current.effects, effects_before)
                self.assertEqual(current.progress, progress_before)

    def test_unexpected_or_mismatched_data_is_fenced_without_side_effects(self):
        for mutate in (
            lambda current: current.effects.__setitem__(("g9", "other", "x"), {"value": 9}),
            lambda current: current.effects.__setitem__(("g1", "shared", "a"), {"value": 99}),
        ):
            current = state()
            mutate(current)
            effects_before = dict(current.effects)
            with self.assertRaises(FenceError):
                run_backfill(current, inventory(), batch_size=2)
            self.assertEqual(current.effects, effects_before)
            self.assertEqual(current.progress, {})

    def test_source_inventory_order_and_scope_set_are_verified(self):
        current = state()
        reversed_inventory = list(reversed(inventory()))
        with self.assertRaises(FenceError):
            run_backfill(current, reversed_inventory, batch_size=2)
        self.assertEqual(current.effects, {})
        self.assertEqual(current.progress, {})

    def test_empty_inventory_scope_completes_without_effects(self):
        current = state()
        run_backfill(current, [], batch_size=2)
        self.assertEqual(current.completed_scopes, current.scopes)
        self.assertEqual(current.effects, {})
        self.assertEqual(current.progress, {scope: 0 for scope in current.scopes})


if __name__ == "__main__":
    unittest.main()
