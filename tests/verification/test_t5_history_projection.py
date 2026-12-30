import unittest
from dataclasses import replace

from scripts.verification.t5_history_projection import Checkpoint, Page, observe_history


SCOPE = ("guild-a", "board-a", "lineage-a")
FIELDS = frozenset({"snapshot_id", "cut_revision", "format_version", "codec_version",
                    "canonical_digest", "byte_length", "label", "actor_ref"})


def checkpoint(snapshot_id="s1", revision=0, *, lineage="lineage-a", label=None,
               actor=None, object_ref="private-ref"):
    return Checkpoint("guild-a", "board-a", lineage, snapshot_id, revision, 1, 1,
                      "a" * 64, 12, object_ref, label, actor)


def page(*entries, fields=FIELDS, cut=4, access=True):
    # A history response intentionally has no object reference unless testing a leak.
    entries = tuple(replace(item, object_ref=None) if item.object_ref == "private-ref" else item
                    for item in entries)
    return Page(cut, fields, entries, access)


class HistoryProjectionTests(unittest.TestCase):
    def test_valid_partial_pages_match_captured_inventory(self):
        inventory = (checkpoint("s0", 0), checkpoint("cp1", 4, label="release", actor="u-1"),
                     checkpoint("later", 5))
        result = observe_history(inventory, (page(checkpoint("s0", 0)),
                                             page(checkpoint("cp1", 4, label="release", actor="u-1"))),
                                 scope=SCOPE, cut_revision=4, authorized_fields=FIELDS)
        self.assertEqual(result, {"evidenceClass": "fixture", "status": "visible", "issues": ()})

    def test_missing_repeated_and_foreign_checkpoint_even_with_same_revision_and_label(self):
        inventory = (checkpoint("same", 2, lineage="lineage-a", label="mark", actor="u"),
                     checkpoint("same", 2, lineage="lineage-b", label="mark", actor="u"),
                     checkpoint("second", 2, lineage="lineage-a", label="mark", actor="u"))
        # Independent inventory is scoped: a foreign row is evidence of a bad fixture.
        result = observe_history(inventory, (page(checkpoint("same", 2, label="mark", actor="u"),
                                                       checkpoint("same", 2, label="mark", actor="u")),),
                                 scope=SCOPE, cut_revision=4, authorized_fields=FIELDS)
        self.assertIn("foreign_inventory", result["issues"])
        self.assertIn("repeated_checkpoint", result["issues"])
        self.assertIn("missing_checkpoint", result["issues"])

    def test_unnamed_snapshot_is_distinct_from_named_attributed_checkpoint(self):
        unnamed = checkpoint("auto", 0)
        named = checkpoint("named", 0, label="before restore", actor="user-a")
        result = observe_history((unnamed, named), (page(unnamed, named),), scope=SCOPE,
                                 cut_revision=4, authorized_fields=FIELDS)
        self.assertEqual(result["status"], "visible")
        missing_attribution = observe_history((named,), (page(replace(named, actor_ref=None)),),
                                              scope=SCOPE, cut_revision=4,
                                              authorized_fields=FIELDS)
        self.assertIn("metadata_mismatch", missing_attribution["issues"])
        self.assertIn("checkpoint_attribution_mismatch", missing_attribution["issues"])

    def test_page_scope_and_private_object_reference_are_reported(self):
        leaked = checkpoint("s1", 0, lineage="other-lineage")
        result = observe_history((checkpoint(),), (Page(4, FIELDS, (leaked,), True),),
                                 scope=SCOPE, cut_revision=4, authorized_fields=FIELDS)
        self.assertIn("private_object_reference", result["issues"])
        self.assertIn("foreign_checkpoint", result["issues"])
        self.assertIn("missing_checkpoint", result["issues"])

    def test_released_page_after_read_access_loss_is_flagged(self):
        result = observe_history((checkpoint(),), (page(checkpoint(), access=False),),
                                 scope=SCOPE, cut_revision=4, authorized_fields=FIELDS)
        self.assertIn("released_after_access_loss", result["issues"])

    def test_inventory_mutation_beyond_captured_cut_is_ignored(self):
        base = checkpoint("base", 2)
        changed_after_cut = checkpoint("newer", 9)
        result = observe_history((base, changed_after_cut), (page(base),), scope=SCOPE,
                                 cut_revision=4, authorized_fields=FIELDS)
        self.assertEqual(result["status"], "visible")

    def test_repeated_revision_zero_after_restore_is_lineage_scoped(self):
        before = checkpoint("s0", 0, lineage="lineage-a")
        after = checkpoint("s0", 0, lineage="lineage-b")
        # A different lineage cannot satisfy this lineage's expected identity.
        result = observe_history((before,), (page(after),), scope=SCOPE,
                                 cut_revision=4, authorized_fields=FIELDS)
        self.assertIn("foreign_checkpoint", result["issues"])
        self.assertIn("missing_checkpoint", result["issues"])

    def test_authorized_empty_inventory_and_pages(self):
        result = observe_history((), (), scope=SCOPE, cut_revision=4, authorized_fields=FIELDS)
        self.assertEqual(result["status"], "visible")

    def test_bad_field_authorization_and_page_contract_fail_closed(self):
        result = observe_history((checkpoint(),), (page(checkpoint(), fields=frozenset()),),
                                 scope=SCOPE, cut_revision=4,
                                 authorized_fields=frozenset({"object_ref"}))
        self.assertEqual(result["status"], "invalid_input")
        result = observe_history((checkpoint(),), (page(checkpoint(), fields=frozenset()),),
                                 scope=SCOPE, cut_revision=4, authorized_fields=FIELDS)
        self.assertIn("page_contract_mismatch", result["issues"])


if __name__ == "__main__":
    unittest.main()
