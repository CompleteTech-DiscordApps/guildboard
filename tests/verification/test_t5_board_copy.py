"""Focused tests for synthetic board-copy isolation observations."""

import unittest
from dataclasses import replace

from scripts.verification.t5_board_copy import AssetObservation, BoardInventory, observe_copy


class BoardCopyTests(unittest.TestCase):
    def setUp(self):
        self.source = BoardInventory(
            guild_id="guild-source", board_id="board-source",
            state=(("shape", "circle", 3), ("label", "kept")),
            references=("shape-1", "shape-1", "shape-2"),
            assets={
                "shape-1": AssetObservation("sha256:a1", True, "physical-shared"),
                "shape-2": AssetObservation("sha256:a2", True, "physical-source"),
            },
        )
        self.destination = BoardInventory(
            guild_id="guild-destination", board_id="board-destination",
            state=(), references=(), assets={},
        )
        # Deliberately collides with the source's local board and object IDs.
        self.sentinel = BoardInventory(
            guild_id="guild-sentinel", board_id="board-source",
            state=(("sentinel", "untouched"),), references=("shape-1",),
            assets={"shape-1": AssetObservation("sha256:sentinel", True, "physical-sentinel")},
        )
        self.mapping = {"shape-1": "copy-1", "shape-2": "copy-2"}
        self.after = (
            self.source,
            BoardInventory(
                guild_id=self.destination.guild_id, board_id=self.destination.board_id,
                state=self.source.state,
                references=("copy-1", "copy-1", "copy-2"),
                assets={
                    "copy-1": AssetObservation("sha256:a1", True, "physical-shared"),
                    "copy-2": AssetObservation("sha256:a2", True, "physical-dest"),
                },
            ),
            self.sentinel,
        )

    def observe(self, after=None, **kwargs):
        return observe_copy(
            (self.source, self.destination, self.sentinel),
            self.after if after is None else after, self.mapping, **kwargs,
        )

    def test_success_preserves_uses_content_and_validated_identity(self):
        result = self.observe()
        self.assertTrue(result.ok, result.errors)
        self.assertEqual(result.logical_reference_count, 3)
        self.assertEqual(result.physical_object_count, 2)

    def test_rejects_missing_or_colliding_mapping_and_dangling_links(self):
        for mapping in ({"shape-1": "copy-1"},
                        {"shape-1": "copy-1", "shape-2": "copy-1"},
                        {"shape-1": "shape-1", "shape-2": "copy-2"}):
            with self.subTest(mapping=mapping):
                result = observe_copy(
                    (self.source, self.destination, self.sentinel), self.after, mapping,
                )
                self.assertFalse(result.ok)
        broken_dest = replace(self.after[1], references=("copy-1", "dangling", "copy-2"))
        self.assertFalse(self.observe((self.source, broken_dest, self.sentinel)).ok)

    def test_rejects_changed_content_asset_identity_or_validation(self):
        for dest in (
            replace(self.after[1], state=(("shape", "changed", 3),)),
            replace(self.after[1], assets={**self.after[1].assets,
                                           "copy-2": AssetObservation("sha256:wrong", True, "p")}),
            replace(self.after[1], assets={**self.after[1].assets,
                                           "copy-2": AssetObservation("sha256:a2", False, "p")}),
        ):
            with self.subTest(dest=dest):
                self.assertFalse(self.observe((self.source, dest, self.sentinel)).ok)

    def test_requires_source_and_sentinel_unchanged(self):
        changed_source = replace(self.source, state=(("changed",),))
        changed_sentinel = replace(self.sentinel, references=())
        self.assertFalse(self.observe((changed_source, self.after[1], self.sentinel)).ok)
        self.assertFalse(self.observe((self.source, self.after[1], changed_sentinel)).ok)

    def test_denials_validation_failure_and_partial_publication_have_no_effects(self):
        for options in (
            {"source_read_allowed": False},
            {"destination_write_allowed": False},
            {"validation_available": False},
            {"publication_complete": False},
        ):
            with self.subTest(options=options):
                result = self.observe((self.source, self.destination, self.sentinel), **options)
                self.assertFalse(result.ok)
                self.assertTrue(result.no_side_effects, result.errors)

    def test_copy_survives_source_removal_without_source_authorization(self):
        removed = (None, self.after[1], self.sentinel)
        result = self.observe(removed, source_removed=True,
                              source_access_lost_after_copy=True)
        self.assertTrue(result.ok, result.errors)
        self.assertTrue(result.source_access_lost_after_copy)

    def test_copy_survives_later_source_access_loss_while_source_remains(self):
        result = self.observe(source_access_lost_after_copy=True)
        self.assertTrue(result.ok, result.errors)
        self.assertFalse(result.no_side_effects)
        self.assertTrue(result.source_access_lost_after_copy)

    def test_source_read_denial_during_copy_still_requires_no_effects(self):
        result = self.observe((self.source, self.destination, self.sentinel),
                              source_read_allowed=False)
        self.assertFalse(result.ok)
        self.assertTrue(result.no_side_effects, result.errors)

    def test_physical_deduplication_is_not_a_logical_reference_invariant(self):
        deduplicated = replace(self.after[1], assets={
            "copy-1": AssetObservation("sha256:a1", True, "one-object"),
            "copy-2": AssetObservation("sha256:a2", True, "one-object"),
        })
        result = self.observe((self.source, deduplicated, self.sentinel))
        self.assertTrue(result.ok, result.errors)
        self.assertEqual(result.logical_reference_count, 3)
        self.assertEqual(result.physical_object_count, 1)


if __name__ == "__main__":
    unittest.main()
