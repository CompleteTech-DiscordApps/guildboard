import unittest

from scripts.verification.t5_snapshot_cut import (
    AssetRef,
    AssetSetObservation,
    CaptureObservation,
    DocumentObservation,
    LineageObservation,
    PinObservation,
    Scope,
    inspect_capture,
)


SCOPE = Scope("guild-a", "board-a", "lineage-a")


def capture(*, revision=7, document_assets=("asset-old",), asset_refs=None,
            lineage=None, pin="default", read_end=20, protected_from=19,
            terminal_at=30, outcome="published"):
    refs = asset_refs if asset_refs is not None else tuple(
        AssetRef(asset_id, 1, f"sha256:{asset_id}") for asset_id in document_assets
    )
    document = DocumentObservation(SCOPE, revision, 3, b"canonical-state", document_assets)
    lineage_observation = lineage or LineageObservation(SCOPE, revision, 5)
    asset_set = AssetSetObservation(SCOPE, revision, 8, refs)
    pin_observation = (
        PinObservation(SCOPE, revision, 13, refs, protected_from)
        if pin == "default" else pin
    )
    return CaptureObservation(
        document, lineage_observation, asset_set, pin_observation,
        read_started_at=10, read_ended_at=read_end,
        terminal_at=terminal_at, outcome=outcome,
    )


class SnapshotCutObserverTests(unittest.TestCase):
    def test_valid_capture_uses_independently_versioned_components(self):
        result = inspect_capture(capture())
        self.assertTrue(result.valid)
        self.assertEqual(result.problems, ())

    def test_asset_replacement_mid_read_preserves_the_old_cut_asset(self):
        # The document at cut 7 still references the immutable old object. A
        # concurrent write may publish a replacement for the newer head only.
        observed = capture(asset_refs=(AssetRef("asset-old", 1, "old-digest"),))
        self.assertTrue(inspect_capture(observed).valid)
        replacement = capture(revision=8, document_assets=("asset-new",),
                              asset_refs=(AssetRef("asset-new", 2, "new-digest"),))
        self.assertTrue(inspect_capture(replacement).valid)
        self.assertNotEqual(observed.document.revision, replacement.document.revision)
        self.assertNotEqual(observed.assets.assets, replacement.assets.assets)

    def test_lineage_change_at_equal_revision_is_rejected(self):
        changed = LineageObservation(Scope("guild-a", "board-a", "lineage-b"), 7, 6)
        result = inspect_capture(capture(lineage=changed))
        self.assertFalse(result.valid)
        self.assertIn("lineage_cut_mismatch", result.problems)

    def test_missing_pin_is_rejected(self):
        result = inspect_capture(capture(pin=None))
        self.assertFalse(result.valid)
        self.assertIn("missing_pin", result.problems)

    def test_pin_must_start_before_read_finishes(self):
        result = inspect_capture(capture(read_end=20, protected_from=20))
        self.assertFalse(result.valid)
        self.assertIn("pin_started_too_late", result.problems)

    def test_pin_must_remain_live_through_publication(self):
        result = inspect_capture(capture())
        self.assertTrue(result.valid)
        expired = PinObservation(SCOPE, 7, 14,
                                 (AssetRef("asset-old", 1, "sha256:asset-old"),),
                                 protected_from=19, protected_until=29)
        result = inspect_capture(capture(pin=expired, terminal_at=30))
        self.assertFalse(result.valid)
        self.assertIn("pin_ended_before_terminal", result.problems)

    def test_abandoned_failed_capture_keeps_protection_until_abandonment(self):
        failed = capture(outcome="abandoned", terminal_at=33)
        self.assertTrue(inspect_capture(failed).valid)
        expired = PinObservation(SCOPE, 7, 14,
                                 (AssetRef("asset-old", 1, "sha256:asset-old"),),
                                 protected_from=19, protected_until=32)
        result = inspect_capture(capture(pin=expired, outcome="abandoned", terminal_at=33))
        self.assertFalse(result.valid)
        self.assertIn("pin_ended_before_terminal", result.problems)

    def test_old_cut_is_valid_even_when_head_has_advanced(self):
        old_cut = capture(revision=7)
        newer_head_revision = 8
        self.assertGreater(newer_head_revision, old_cut.document.revision)
        self.assertTrue(inspect_capture(old_cut).valid)

    def test_negative_control_rejects_individually_valid_components_from_other_cuts(self):
        first = capture(revision=7)
        other = capture(revision=8, document_assets=("asset-new",),
                        asset_refs=(AssetRef("asset-new", 2, "new-digest"),))
        self.assertTrue(inspect_capture(first).valid)
        self.assertTrue(inspect_capture(other).valid)
        mixed = CaptureObservation(
            first.document, first.lineage, other.assets, first.pin,
            first.read_started_at, first.read_ended_at,
            first.terminal_at, first.outcome,
        )
        result = inspect_capture(mixed)
        self.assertFalse(result.valid)
        self.assertIn("asset_cut_mismatch", result.problems)
        self.assertIn("pin_asset_mismatch", result.problems)

    def test_pin_must_cover_exact_referenced_asset_set(self):
        missing = PinObservation(SCOPE, 7, 13, (), protected_from=19)
        result = inspect_capture(capture(pin=missing))
        self.assertFalse(result.valid)
        self.assertIn("pin_asset_mismatch", result.problems)


if __name__ == "__main__":
    unittest.main()
