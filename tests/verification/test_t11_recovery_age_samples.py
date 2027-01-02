"""Focused synthetic tests for T11 recovery-point age reconciliation."""
import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_recovery_age_samples import reconcile_recovery_age_samples


def sample(at, value, *, deployment="deploy-secret", profile="profile-secret", coverage="complete"):
    return {
        "sample_utc": at,
        "deployment": deployment,
        "profile": profile,
        "value_ms": value,
        "coverage": coverage,
    }


def verified(event_at, cut_at, *, deployment="deploy-secret", profile="profile-secret",
             job="job-secret", point="point-secret"):
    return {
        "kind": "verified",
        "event_utc": event_at,
        "cut_utc": cut_at,
        "deployment": deployment,
        "profile": profile,
        "job": job,
        "point_id": point,
    }


def invalidated(event_at, *, deployment="deploy-secret", profile="profile-secret",
                job="job-secret", point="point-secret"):
    return {
        "kind": "invalidated",
        "event_utc": event_at,
        "deployment": deployment,
        "profile": profile,
        "job": job,
        "point_id": point,
    }


class RecoveryAgeSamplesTests(unittest.TestCase):
    def test_delayed_verification_is_not_visible_until_event_time(self):
        events = [verified("2026-12-31T10:02:00Z", "2026-12-31T10:00:00Z")]
        results = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:01:00Z", 60_000),
             sample("2026-12-31T10:03:00Z", 180_000)], events
        )
        self.assertEqual([row["status"] for row in results], ["missing_support", "consistent"])
        self.assertEqual(results[1]["expected_age_ms"], 180_000)

    def test_late_listed_verification_does_not_restore_invalidated_point(self):
        revoke = invalidated("2026-12-31T09:59:00Z", point="point-late")
        late_verification = verified("2026-12-31T09:50:00Z", "2026-12-31T09:48:00Z",
                                     point="point-late")
        expected = [("missing_support", None)]
        for events in ([revoke, late_verification], [late_verification, revoke]):
            with self.subTest(events=[event["kind"] for event in events]):
                results = reconcile_recovery_age_samples(
                    [sample("2026-12-31T10:00:00Z", 120_000)], events
                )
                self.assertEqual(
                    [(row["status"], row["expected_age_ms"]) for row in results], expected
                )

    def test_newer_job_with_older_cut_does_not_replace_newer_cut(self):
        events = [
            verified("2026-12-31T09:51:00Z", "2026-12-31T09:50:00Z", job="job-old-cut", point="point-old"),
            verified("2026-12-31T09:59:00Z", "2026-12-31T09:40:00Z", job="job-newer", point="point-new-job"),
        ]
        result = reconcile_recovery_age_samples([sample("2026-12-31T10:00:00Z", 600_000)], events)[0]
        self.assertEqual((result["status"], result["expected_age_ms"]), ("consistent", 600_000))

    def test_invalidated_newest_point_leaves_older_recoverable_cut(self):
        events = [
            verified("2026-12-31T09:41:00Z", "2026-12-31T09:40:00Z", point="point-old"),
            verified("2026-12-31T09:59:00Z", "2026-12-31T09:58:00Z", point="point-new"),
            invalidated("2026-12-31T09:59:30Z", point="point-new"),
        ]
        result = reconcile_recovery_age_samples([sample("2026-12-31T10:00:00Z", 1_200_000)], events)[0]
        self.assertEqual((result["status"], result["expected_age_ms"]), ("consistent", 1_200_000))

    def test_coincident_events_use_input_order(self):
        point = verified("2026-12-31T09:59:00Z", "2026-12-31T09:58:00Z", point="point-coincident")
        revoke = invalidated("2026-12-31T09:59:00Z", point="point-coincident")
        rows = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 120_000), sample("2026-12-31T10:00:00Z", 120_000)],
            [point, revoke],
        )
        self.assertEqual(rows[0]["status"], "missing_support")
        rows = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 120_000)], [revoke, point]
        )
        self.assertEqual((rows[0]["status"], rows[0]["expected_age_ms"]), ("consistent", 120_000))

    def test_future_cut_is_not_recovery_support(self):
        events = [verified("2026-12-31T09:59:00Z", "2026-12-31T10:01:00Z")]
        results = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 0), sample("2026-12-31T10:02:00Z", 60_000)],
            events,
        )
        self.assertEqual([(row["status"], row["expected_age_ms"]) for row in results],
                         [("missing_support", None), ("missing_support", None)])

    def test_same_job_name_is_scoped_by_deployment_and_profile(self):
        events = [
            verified("2026-12-31T09:59:00Z", "2026-12-31T09:50:00Z", profile="profile-a", job="same-job", point="a"),
            verified("2026-12-31T09:59:00Z", "2026-12-31T09:55:00Z", profile="profile-b", job="same-job", point="b"),
        ]
        results = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 600_000, profile="profile-a"),
             sample("2026-12-31T10:00:00Z", 300_000, profile="profile-b"),
             sample("2026-12-31T10:00:00Z", 300_000, deployment="other-deploy", profile="profile-b")],
            events,
        )
        self.assertEqual([row["status"] for row in results], ["consistent", "consistent", "missing_support"])

    def test_missing_contradictory_and_unknown_coverage_are_distinct(self):
        events = [verified("2026-12-31T09:59:00Z", "2026-12-31T09:50:00Z")]
        results = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 600_000, profile="no-evidence"),
             sample("2026-12-31T10:00:00Z", 1),
             sample("2026-12-31T10:00:00Z", 600_000, coverage="unknown")],
            events,
        )
        self.assertEqual([row["status"] for row in results],
                         ["missing_support", "contradictory", "unknown_coverage"])

    def test_diagnostics_do_not_include_scope_or_point_identifiers(self):
        result = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 1)],
            [verified("2026-12-31T09:59:00Z", "2026-12-31T09:50:00Z")],
        )[0]
        diagnostic = repr(result)
        for private_value in ("deploy-secret", "profile-secret", "job-secret", "point-secret"):
            self.assertNotIn(private_value, diagnostic)

    def test_malformed_event_marks_coverage_unknown(self):
        result = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 0)],
            [{"kind": "verified", "event_utc": "not-a-time"}],
        )[0]
        self.assertEqual((result["status"], result["reason"]),
                         ("unknown_coverage", "malformed_evidence"))

    def test_scoped_malformed_event_only_affects_later_samples_in_its_scope(self):
        good = verified("2026-12-31T09:50:00Z", "2026-12-31T09:48:00Z")
        malformed_other_scope = verified(
            "2026-12-31T11:00:00Z", "invalid-cut", deployment="deploy-B", profile="profile-B"
        )
        results = reconcile_recovery_age_samples(
            [sample("2026-12-31T10:00:00Z", 1),
             sample("2026-12-31T12:00:00Z", 1, deployment="deploy-B", profile="profile-B"),
             sample("2026-12-31T10:00:00Z", 1, deployment="deploy-B", profile="profile-B")],
            [good, malformed_other_scope],
        )
        self.assertEqual([(row["status"], row["reason"]) for row in results],
                         [("contradictory", "value_differs_from_recoverable_cut"),
                          ("unknown_coverage", "malformed_evidence"),
                          ("missing_support", "no_verified_recoverable_cut")])


if __name__ == "__main__":
    unittest.main()
