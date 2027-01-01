"""Offline observations of long copies for GB-T5.01.01.V1."""

import unittest
from dataclasses import replace
from hashlib import sha256

from scripts.verification.t5_board_copy import AssetObservation, BoardInventory
from scripts.verification.t5_copy_source_cut import (
    AssetRead,
    FinalVerification,
    Observation,
    ReadBatch,
    SourceCut,
    observe_copy_source_cut,
)


def identity(data):
    return "sha256:" + sha256(data).hexdigest()


class CopySourceCutTests(unittest.TestCase):
    def setUp(self):
        self.cut = SourceCut("origin", "board", "lineage", 7)
        self.a = AssetRead(self.cut, "first", 1, 3, identity(b"red"))
        self.b = AssetRead(self.cut, "second", 4, 4, identity(b"blue"))
        self.source = BoardInventory(
            "origin", "board", ("original content",), ("first", "second", "first"),
            {"first": AssetObservation(identity(b"red"), True, "source-a"),
             "second": AssetObservation(identity(b"blue"), True, "source-b")},
        )
        self.destination = BoardInventory("target", "copy", (), (), {})
        # Even the local board, asset and physical selectors collide.
        self.foreign = replace(self.source, guild_id="foreign", state=("private content",))
        self.capture = Observation(
            self.cut, self.source, "original name", self.destination, self.foreign, False,
        )
        self.first = ReadBatch((self.a,), self.capture)
        self.second = ReadBatch((self.b,), self.capture)
        self.verification = FinalVerification(
            self.cut, replace(self.source, assets=dict(self.source.assets)),
            (self.b, self.a), True, self.capture,
        )
        self.copied = replace(
            self.destination, state=self.source.state, references=("x", "y", "x"),
            assets={"x": AssetObservation(identity(b"red"), True, "new-a"),
                    "y": AssetObservation(identity(b"blue"), True, "new-b")},
        )
        self.published = replace(self.capture, destination=self.copied, copy_visible=True)
        self.options = dict(
            approved=self.cut, manifest=(self.a, self.b), captured=self.capture,
            batches=(self.first, self.second), verification=self.verification,
            final=self.published, reference_mapping={"first": "x", "second": "y"},
        )

    def observe(self, **changes):
        return observe_copy_source_cut(**{**self.options, **changes})

    def refused(self, reason, **changes):
        result = self.observe(**changes)
        self.assertFalse(result.completed)
        self.assertIn(reason, result.reasons)
        return result

    def test_one_read_per_distinct_asset_preserves_order_and_repeated_uses(self):
        for batches in ((self.first, self.second), (ReadBatch((self.b, self.a), self.capture),),
                        (self.first, self.second, self.first)):
            result = self.observe(batches=batches)
            self.assertTrue(result.completed, result.reasons)
            self.assertFalse(result.live_cut_changed or result.live_content_changed)
            self.assertFalse(result.live_renamed or result.no_side_effects)
        for uses in (("x", "y"), ("x", "x", "y")):
            self.refused("inventory_mismatch", final=replace(
                self.published, destination=replace(self.copied, references=uses)))
        self.refused("inventory_mismatch", reference_mapping={"first": "x", "second": "x"})

    def test_asset_free_copy_still_requires_final_verification(self):
        source = replace(self.source, references=(), assets={})
        capture = replace(self.capture, live_source=source)
        final = replace(capture, copy_visible=True,
                        destination=replace(self.destination, state=source.state))
        options = dict(captured=capture, final=final, manifest=(), batches=(),
                       reference_mapping={})
        check = FinalVerification(self.cut, source, (), True, capture)
        self.assertTrue(self.observe(**options, verification=check).completed)
        self.refused("verification_missing", **options, verification=None)

    def test_live_edit_between_batches_keeps_old_cut_and_old_bytes(self):
        changed = replace(
            self.source, state=("later content",), references=("second",),
            assets={"second": AssetObservation(identity(b"gold"), True, "replacement")},
        )
        live = replace(self.capture, live_source=changed, live_cut=replace(self.cut, revision=8))
        observations = dict(
            batches=(self.first, replace(self.second, observed=live)),
            verification=replace(self.verification, observed=live),
            final=replace(live, destination=self.copied, copy_visible=True),
        )
        result = self.observe(**observations)
        self.assertTrue(result.completed, result.reasons)
        self.assertTrue(result.live_cut_changed and result.live_content_changed)
        self.assertFalse(result.live_renamed)
        # A correct-looking publication cannot excuse a read from the live head.
        newer = replace(self.b, cut=live.live_cut, version=5, validated_identity=identity(b"gold"))
        observations["batches"] = (self.first, ReadBatch((newer,), live))
        self.refused("cut_mismatch", **observations)
        observations["batches"] = (self.first, replace(self.second, observed=live))
        observations["final"] = replace(observations["final"], destination=replace(
            self.copied, state=changed.state))
        self.refused("inventory_mismatch", **observations)

    def test_transient_rename_is_recorded_separately_from_content(self):
        renamed = replace(self.capture, live_name="temporary name")
        result = self.observe(batches=(replace(self.first, observed=renamed), self.second))
        self.assertTrue(result.completed and result.live_renamed)
        self.assertFalse(result.live_content_changed or result.live_cut_changed)

    def test_live_storage_identity_is_separate_from_logical_content(self):
        moved = replace(self.source.assets["first"], physical_object_id="moved")
        source = replace(self.source, assets={**self.source.assets, "first": moved})
        result = self.observe(final=replace(self.published, live_source=source))
        self.assertTrue(result.completed, result.reasons)
        self.assertFalse(result.live_content_changed)

    def test_approval_batch_and_verification_must_agree_even_for_identical_bytes(self):
        for cut in (replace(self.cut, revision=8), replace(self.cut, lineage_id="other"),
                    replace(self.cut, guild_id="foreign"), replace(self.cut, board_id="other")):
            with self.subTest(cut=cut):
                self.refused("cut_mismatch", approved=cut)
                self.refused("cut_mismatch", captured=replace(self.capture, live_cut=cut))
                self.refused("cut_mismatch", batches=(
                    self.first, ReadBatch((replace(self.b, cut=cut),), self.capture)))
                self.refused("cut_mismatch", verification=replace(self.verification, cut=cut))
                self.refused("cut_mismatch", verification=replace(
                    self.verification, assets=(self.a, replace(self.b, cut=cut))))

    def test_version_length_and_identity_are_independent_at_read_and_verification(self):
        for bad in (replace(self.b, version=5), replace(self.b, byte_length=3),
                    replace(self.b, validated_identity=identity(b"gold"))):
            with self.subTest(bad=bad):
                self.refused("asset_mismatch",
                             batches=(self.first, ReadBatch((bad,), self.capture)))
                self.refused("asset_mismatch", batches=(
                    ReadBatch((self.a, bad), self.capture), self.second))
                self.refused("asset_mismatch", verification=replace(
                    self.verification, assets=(self.a, bad)))
        wrong = replace(self.copied, assets={
            **self.copied.assets, "y": AssetObservation(identity(b"gold"), True, "new-b")})
        self.refused("inventory_mismatch", final=replace(self.published, destination=wrong))

    def test_unavailable_asset_cannot_be_hidden_by_a_retry_or_final_inventory(self):
        missing = replace(self.a, available=False)
        self.refused("asset_unavailable", batches=(
            self.first, ReadBatch((missing,), self.capture), self.first, self.second))
        self.refused("asset_unavailable", verification=replace(
            self.verification, assets=(missing, self.b)))
        result = self.refused("asset_unavailable", batches=(
            self.first, ReadBatch((replace(self.b, available=False),), self.capture)),
            verification=None, final=self.capture)
        self.assertTrue(result.no_side_effects)

    def test_exact_coverage_is_required_at_capture_read_and_verification(self):
        extra = replace(self.a, asset_id="unrelated")
        for assets in ((self.a,), (self.a, self.a), (self.a, self.b, extra)):
            self.refused("manifest_mismatch", manifest=assets)
            self.refused("read_coverage", batches=(ReadBatch(assets, self.capture),))
            self.refused("verification_coverage", verification=replace(
                self.verification, assets=assets))
        self.refused("read_coverage", batches=())
        self.refused("manifest_mismatch", manifest=(self.a, self.b, self.b))
        self.refused("verification_coverage", verification=replace(
            self.verification, assets=(self.a, self.b, self.b)))
        self.refused("manifest_mismatch", manifest=(
            self.a, replace(self.b, validated_identity=identity(b"gold"))))

    def test_missing_failed_or_inconsistent_final_verification_blocks_completion(self):
        self.refused("verification_missing", verification=None)
        self.refused("verification_failed", verification=replace(self.verification, verified=False))
        altered = replace(self.source, state=("other content",))
        self.refused("inventory_mismatch", verification=replace(
            self.verification, pinned_source=altered))
        self.refused("publication_missing", final=replace(self.published, copy_visible=False))

    def test_interrupted_staging_preserves_visible_inventories_despite_live_edit(self):
        live = replace(self.capture, live_source=replace(self.source, state=("later",)),
                       live_cut=replace(self.cut, revision=8))
        result = self.refused("publication_missing", batches=(self.first,),
                              verification=None, final=live)
        self.assertTrue(result.no_side_effects and result.live_content_changed)
        self.assertIn("verification_missing", result.reasons)
        stopped = self.refused("publication_missing", final=self.capture)
        self.assertTrue(stopped.no_side_effects)
        self.assertEqual(stopped.reasons, ("publication_missing",))

    def test_unpublished_copy_cannot_hide_changes_to_pinned_or_visible_inventory(self):
        changed = replace(self.source, references=("first",))
        altered = replace(self.verification, pinned_source=changed)
        result = self.refused("inventory_mismatch", final=self.capture, verification=altered)
        self.assertFalse(result.no_side_effects)
        hidden = replace(self.capture, destination=self.copied)
        result = self.refused("inventory_mismatch", final=hidden, verification=None)
        self.assertFalse(result.no_side_effects)

    def test_even_transient_visibility_or_destination_mutation_is_a_side_effect(self):
        partial = replace(self.destination, references=("x",),
                          assets={"x": self.copied.assets["x"]})
        for exposed in (replace(self.capture, copy_visible=True),
                        replace(self.capture, destination=partial), self.published):
            for changes in (
                dict(batches=(replace(self.first, observed=exposed), self.second)),
                dict(verification=replace(self.verification, observed=exposed)),
                dict(batches=(replace(self.first, observed=exposed),),
                     verification=None, final=self.capture),
            ):
                self.assertFalse(self.refused("early_visibility", **changes).no_side_effects)

    def test_colliding_foreign_board_is_never_a_source_or_a_write_target(self):
        foreign = replace(self.capture, live_cut=replace(self.cut, guild_id="foreign"),
                          live_source=self.foreign)
        self.refused("live_scope_mismatch",
                     batches=(self.first, replace(self.second, observed=foreign)))
        self.refused("inventory_mismatch", final=replace(
            self.published, destination=replace(self.copied, guild_id="foreign")))
        changed = replace(self.foreign, state=())
        for changes in (
            dict(batches=(self.first, replace(
                self.second, observed=replace(self.capture, sentinel=changed)))),
            dict(final=replace(self.published, sentinel=changed)),
        ):
            self.assertFalse(self.refused("sentinel_changed", **changes).no_side_effects)

    def test_malformed_evidence_cannot_pass_through_python_numeric_equality(self):
        for bad in (replace(self.a, version=True), replace(self.a, byte_length=3.0),
                    replace(self.a, available=1)):
            batch = ReadBatch((bad, self.b), self.capture)
            self.assertFalse(self.observe(batches=(batch,)).completed)
        self.refused("verification_failed", verification=replace(self.verification, verified=1))
        self.refused("publication_missing", final=replace(self.published, copy_visible=1))

    def test_missing_or_malformed_evidence_fails_without_exposing_input(self):
        for changes in (dict(approved=None), dict(batches=(None,)), dict(final=None),
                        dict(reference_mapping={"first": ["private"]}),
                        dict(verification=replace(self.verification, pinned_source=None))):
            result = self.refused("invalid_evidence", **changes)
            self.assertFalse(result.no_side_effects)
            self.assertNotIn("private", repr(result))

    def test_only_aggregate_reasons_escape_for_repeated_failures(self):
        bad = replace(self.b, validated_identity="private value")
        batch = ReadBatch((bad, bad), self.capture)
        result = self.observe(batches=(self.first, batch, batch))
        self.assertEqual(result.reasons, ("asset_mismatch",))
        self.assertEqual(result, self.observe(batches=(self.first, batch)))
        for value in ("private", "original", "board", "second", "lineage", "sha256", "source-b"):
            self.assertNotIn(value, repr(result))


if __name__ == "__main__":
    unittest.main()
