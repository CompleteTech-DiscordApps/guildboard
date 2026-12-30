"""Offline state-vector comparison; it does not exercise service policy."""
import unittest

from scripts.verification.t12_denial_effects import (
    CATEGORIES, Entry, capture, compare_denial,
)


TARGET = ("guild-a", "board-7")
FOREIGN_COLLISION = ("guild-b", "board-7")
UNRELATED = ("guild-c", "board-9")
REQUEST = "request-1"


def empty_categories():
    return {category: [] for category in CATEGORIES}


def observed(categories=None, *, request=REQUEST, scope=TARGET, telemetry=()):
    return capture(request, scope, empty_categories() if categories is None else categories, telemetry)


class DenialEffectsTests(unittest.TestCase):
    def test_equal_empty_observations_are_unchanged(self):
        result = compare_denial(observed(), observed())
        self.assertTrue(result.unchanged)
        self.assertEqual(result.changed_categories, ())
        self.assertEqual(result.missing_categories, ())

    def test_positive_control_changes_exactly_each_category(self):
        for category in CATEGORIES:
            with self.subTest(category=category):
                before = empty_categories()
                after = empty_categories()
                before[category] = [Entry(TARGET, ("item",), {"opaque": "before"})]
                after[category] = [Entry(TARGET, ("item",), {"opaque": "after"})]
                result = compare_denial(observed(before), observed(after))
                self.assertEqual(result.changed_categories, (category,))
                self.assertEqual(result.missing_categories, ())
                self.assertNotIn("opaque", repr(result))

    def test_missing_is_distinct_from_observed_empty(self):
        before = empty_categories()
        after = empty_categories()
        before["assets"] = None
        result = compare_denial(observed(before), observed(after))
        self.assertEqual(result.changed_categories, ())
        self.assertEqual(result.missing_categories, ("assets",))
        self.assertFalse(result.unchanged)

    def test_unrelated_simultaneous_activity_is_ignored(self):
        before = empty_categories()
        after = empty_categories()
        before["content"] = [Entry(UNRELATED, ("peer-edit",), "old")]
        after["content"] = [Entry(UNRELATED, ("peer-edit",), "new")]
        after["revisions"] = [Entry(UNRELATED, ("revision",), 18)]
        self.assertTrue(compare_denial(observed(before), observed(after)).unchanged)

    def test_colliding_board_selector_remains_guild_scoped(self):
        before = empty_categories()
        after = empty_categories()
        before["content"] = [Entry(FOREIGN_COLLISION, ("element",), "foreign-before")]
        after["content"] = [Entry(FOREIGN_COLLISION, ("element",), "foreign-after")]
        self.assertTrue(compare_denial(observed(before), observed(after)).unchanged)

    def test_denial_telemetry_is_separate_from_accepted_effects(self):
        before = observed(telemetry=({"class": "denial", "count": 1},))
        after = observed(telemetry=({"class": "denial", "count": 2},))
        self.assertTrue(compare_denial(before, after).unchanged)

    def test_duplicate_identities_are_rejected_within_each_scope(self):
        categories = empty_categories()
        categories["receipts"] = [
            Entry(TARGET, ("receipt",), "one"),
            Entry(TARGET, ("receipt",), "two"),
        ]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            observed(categories)

    def test_same_identity_is_allowed_in_distinct_guild_scopes(self):
        categories = empty_categories()
        categories["assets"] = [
            Entry(TARGET, ("asset",), "local"),
            Entry(FOREIGN_COLLISION, ("asset",), "foreign"),
        ]
        result = compare_denial(observed(categories), observed(categories))
        self.assertTrue(result.unchanged)

    def test_mismatched_request_and_scope_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "same request scope"):
            compare_denial(observed(), observed(request="another-request"))
        with self.assertRaisesRegex(ValueError, "same request scope"):
            compare_denial(observed(), observed(scope=FOREIGN_COLLISION))

    def test_incomplete_category_map_is_rejected(self):
        categories = empty_categories()
        del categories["outbox"]
        with self.assertRaisesRegex(ValueError, "incomplete"):
            observed(categories)


if __name__ == "__main__":
    unittest.main()
