"""Synthetic lease review cases; classification never authorizes cleanup."""

import unittest
from dataclasses import replace
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_lease_review import (
    Classification, CleanupObservation, InventoryEntry, Lease, ReviewError, review_lease,
)


NOW = datetime(2026, 12, 30, 12, 0, tzinfo=timezone.utc)
OWNER = "fixture-owner"
NAMESPACE = "run-namespace"


def lease(*, expires=NOW + timedelta(minutes=1), active=True, owner=OWNER, namespace=NAMESPACE):
    return Lease("lease-a", owner, namespace, NOW - timedelta(minutes=1), expires, active)


def entry(entry_id, owner=OWNER, namespace=NAMESPACE, at=NOW - timedelta(seconds=1)):
    return InventoryEntry(entry_id, owner, namespace, at)


def observation(*, at=NOW, items=(), observer="independent-observer", owner=OWNER,
                namespace=NAMESPACE):
    return CleanupObservation(observer, owner, namespace, at, tuple(items))


def review(leases=(), inventory=(), observations=(), now=NOW):
    return review_lease(owner=OWNER, namespace=NAMESPACE, now=now,
                        leases=leases, inventory=inventory, observations=observations)


class LeaseReviewTests(unittest.TestCase):
    def test_live_lease_takes_precedence_over_outstanding_resources(self):
        result = review((lease(),), (entry("resource-a"),), (observation(),))
        self.assertEqual(result.classification, Classification.LIVE_LEASE)
        self.assertEqual((result.owned_count, result.foreign_count, result.unrelated_count), (1, 0, 0))

    def test_expired_interrupted_run_with_resources_requires_reconciliation(self):
        result = review((lease(expires=NOW - timedelta(seconds=1)),), (entry("left-behind"),))
        self.assertEqual(result.classification, Classification.RECONCILE)
        self.assertEqual(result.owned_count, 1)

    def test_renewed_lease_remains_live(self):
        renewed = replace(lease(expires=NOW - timedelta(seconds=5)),
                          lease_id="renewed", expires_at=NOW + timedelta(minutes=2))
        self.assertEqual(review((renewed,), (entry("resource"),)).classification,
                         Classification.LIVE_LEASE)

    def test_stale_cleanup_evidence_before_last_activity_is_unverified(self):
        last = NOW - timedelta(seconds=1)
        item = entry("resource", at=last)
        result = review((lease(expires=NOW - timedelta(seconds=2)),), (item,),
                        (observation(at=last - timedelta(microseconds=1)),))
        self.assertEqual(result.classification, Classification.RECONCILE)

    def test_fresh_independent_empty_observation_verifies_clean_namespace(self):
        result = review((lease(expires=NOW - timedelta(seconds=1)),), (), (observation(),))
        self.assertEqual(result.classification, Classification.VERIFIED_CLEAN)

    def test_reused_namespace_separates_foreign_and_unrelated_sentinels(self):
        result = review((), (entry("foreign", owner="other-owner"),
                             entry("sentinel", namespace="other-namespace")),
                        (observation(),))
        self.assertEqual(result.classification, Classification.VERIFIED_CLEAN)
        self.assertEqual((result.owned_count, result.foreign_count, result.unrelated_count), (0, 1, 1))

    def test_outstanding_observed_resources_do_not_verify_clean(self):
        result = review((), (), (observation(items=(entry("observed"),)),))
        self.assertEqual(result.classification, Classification.RECONCILE)

    def test_duplicate_active_leases_are_refused(self):
        with self.assertRaisesRegex(ReviewError, "^duplicate_active_lease$"):
            review((lease(), replace(lease(), lease_id="lease-b")))

    def test_ambiguous_owner_and_duplicate_inventory_are_refused(self):
        with self.assertRaisesRegex(ReviewError, "^inventory$"):
            review((), (entry("same"), entry("same", owner="foreign")))
        with self.assertRaisesRegex(ReviewError, "^observations$"):
            review((), (), (observation(owner=""),))
        with self.assertRaisesRegex(ReviewError, "^observations$"):
            review((), (), (observation(observer=OWNER),))

    def test_invalid_or_future_clock_data_is_refused(self):
        for bad_now in (NOW.replace(tzinfo=None), NOW.astimezone(timezone(timedelta(hours=1)))):
            with self.subTest(now=bad_now), self.assertRaises(ReviewError):
                review(now=bad_now)
        with self.assertRaisesRegex(ReviewError, "^inventory_clock$"):
            review((), (entry("future", at=NOW + timedelta(seconds=1)),))
        with self.assertRaisesRegex(ReviewError, "^observation_clock$"):
            review((), (), (observation(at=NOW + timedelta(seconds=1)),))
        with self.assertRaisesRegex(ReviewError, "^observations$"):
            review((), (), (observation(at=NOW - timedelta(seconds=2),
                                        items=(entry("not-yet-observed", at=NOW - timedelta(seconds=1)),)),))

    def test_review_is_read_only_and_returns_bounded_counts(self):
        items = (entry("one"), entry("foreign", owner="other"),
                 entry("sentinel", namespace="other-namespace"))
        original = tuple(items)
        result = review((), items, (observation(),))
        self.assertEqual(items, original)
        self.assertEqual((result.owned_count, result.foreign_count, result.unrelated_count), (1, 1, 1))
        self.assertFalse(hasattr(result, "resources"))


if __name__ == "__main__":
    unittest.main()
