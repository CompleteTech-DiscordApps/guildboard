"""Offline recovery-state examples for the GB-T11.S1 backup incident contract."""

import unittest

from scripts.verification.t11_backup_job_recovery import BackupRecovery


SCOPE = ("deployment-a", "profile-a", "guild-a", "board-a")
OTHER = ("deployment-b", "profile-a", "guild-a", "board-a")
LIMITS = {"finish_deadline": 10, "max_point_age": 20}


def recovery(limits=LIMITS):
    return BackupRecovery(limits)


def failed(model, at=100, category="job", job="job-1", scope=SCOPE):
    return model.apply({"type": "failure", "scope": scope, "at": at,
                        "category": category, "job": job})


def completed(model, at=105, job="job-1", scope=SCOPE):
    return model.apply({"type": "job_completed", "scope": scope,
                        "at": at, "job": job})


def point(model, at=105, observed=106, job="job-1", scope=SCOPE,
          independent=True, intact=True):
    return model.apply({"type": "point_verified", "scope": scope,
                        "at": observed, "point_at": at, "job": job,
                        "independent": independent, "intact_chain": intact})


def strict_recovery(model, at=107, job="job-1", scope=SCOPE):
    ack = model.apply({"type": "responder_acknowledged", "scope": scope, "at": at})
    rehearsal = model.apply({"type": "rehearsal_verified", "scope": scope,
                             "at": at + 1, "job": job, "isolated": True,
                             "independent": True})
    disposition = model.apply({"type": "loss_disposition", "scope": scope,
                               "at": at + 2, "status": "none"})
    return ack, rehearsal, disposition


class BackupJobRecoveryTests(unittest.TestCase):
    def test_scheduled_job_completion_alone_does_not_clear(self):
        model = recovery()
        state = failed(model)
        self.assertEqual(state["remaining"], ("scheduled_job", "verified_fresh_point"))
        state = completed(model)
        self.assertEqual(state["remaining"], ("verified_fresh_point",))
        self.assertTrue(state["open"])
        state = point(model)
        self.assertFalse(state["open"])
        self.assertEqual(state["remaining"], ())

    def test_independent_fresh_point_without_job_completion_does_not_clear(self):
        model = recovery()
        failed(model)
        state = point(model)
        self.assertEqual(state["remaining"], ("scheduled_job", "verified_fresh_point"))
        self.assertTrue(state["open"])

    def test_integrity_incident_needs_ack_isolated_rehearsal_and_loss_disposition(self):
        model = recovery()
        failed(model, category="integrity")
        completed(model)
        point(model)
        state = model.state(SCOPE)
        self.assertEqual(state["remaining"],
                         ("responder_acknowledgement", "isolated_rehearsal", "loss_disposition"))
        ack = model.apply({"type": "responder_acknowledged", "scope": SCOPE, "at": 107})
        self.assertEqual(ack["remaining"], ("isolated_rehearsal", "loss_disposition"))
        no_loss = model.apply({"type": "loss_disposition", "scope": SCOPE,
                               "at": 108, "status": "none"})
        self.assertEqual(no_loss["remaining"], ("isolated_rehearsal",))
        done = model.apply({"type": "rehearsal_verified", "scope": SCOPE,
                            "at": 109, "job": "job-1", "isolated": True,
                            "independent": True})
        self.assertFalse(done["open"])

    def test_acknowledged_loss_requires_disposition_that_sets_boundary(self):
        model = recovery()
        failed(model, category="acknowledged_loss")
        completed(model)
        point(model)
        strict_recovery(model, at=107)
        state = model.apply({"type": "loss_disposition", "scope": SCOPE,
                             "at": 111, "status": "outside_approved_bound"})
        self.assertTrue(state["open"])
        self.assertIn("loss_outside_approved_bound", state["remaining"])

    def test_evidence_at_breach_time_is_not_new_recovery_evidence(self):
        model = recovery()
        failed(model, at=100, category="integrity")
        completed(model, at=100)
        point(model, at=100, observed=100)
        model.apply({"type": "responder_acknowledged", "scope": SCOPE, "at": 100})
        model.apply({"type": "rehearsal_verified", "scope": SCOPE, "at": 100,
                     "job": "job-1", "isolated": True, "independent": True})
        model.apply({"type": "loss_disposition", "scope": SCOPE, "at": 100,
                     "status": "none"})
        state = model.state(SCOPE)
        self.assertEqual(state["remaining"], ("scheduled_job", "verified_fresh_point",
                                               "responder_acknowledgement",
                                               "isolated_rehearsal", "loss_disposition"))

    def test_late_old_rehearsal_cannot_clear_a_later_recurrence(self):
        model = recovery()
        failed(model, at=100, category="isolation")
        completed(model, at=104)
        point(model, at=104, observed=105)
        strict_recovery(model, at=106)
        recurrence = failed(model, at=120, category="isolation", job="job-2")
        self.assertEqual(recurrence["remaining"], ("scheduled_job", "verified_fresh_point",
                                                    "responder_acknowledgement",
                                                    "isolated_rehearsal", "loss_disposition"))
        late = model.apply({"type": "rehearsal_verified", "scope": SCOPE,
                            "at": 110, "job": "job-1", "isolated": True,
                            "independent": True})
        self.assertEqual(late["remaining"], recurrence["remaining"])
        self.assertTrue(late["open"])

    def test_out_of_order_events_recompute_and_retain_recovery_evidence(self):
        model = recovery()
        failed(model)
        final_state = point(model)
        self.assertEqual(final_state["remaining"], ("scheduled_job", "verified_fresh_point"))
        completed_state = completed(model)
        self.assertFalse(completed_state["open"])

    def test_unrelated_scope_evidence_has_no_effect(self):
        model = recovery()
        failed(model)
        completed(model, scope=OTHER)
        point(model, scope=OTHER)
        self.assertEqual(model.state(SCOPE)["remaining"],
                         ("scheduled_job", "verified_fresh_point"))

    def test_stale_or_unbound_point_does_not_clear(self):
        model = recovery()
        failed(model)
        completed(model)
        state = point(model, at=70, observed=106)
        self.assertIn("verified_fresh_point", state["remaining"])
        state = point(model, at=105, observed=106, job="other-job")
        self.assertIn("verified_fresh_point", state["remaining"])
        state = point(model, at=105, observed=106, independent=False)
        self.assertIn("verified_fresh_point", state["remaining"])

    def test_repeat_failure_resets_ordinary_recovery_evidence(self):
        model = recovery()
        failed(model)
        completed(model)
        point(model)
        state = failed(model, at=120, job="job-2")
        self.assertEqual(state["remaining"], ("scheduled_job", "verified_fresh_point"))
        completed(model, at=125, job="job-2")
        self.assertTrue(model.state(SCOPE)["open"])

    def test_missing_approved_limits_keep_incident_open(self):
        model = recovery({"finish_deadline": None, "max_point_age": None})
        failed(model)
        completed(model)
        point(model)
        state = model.state(SCOPE)
        self.assertTrue(state["open"])
        self.assertIn("approved_finish_deadline", state["remaining"])
        self.assertIn("approved_recovery_point_age", state["remaining"])


if __name__ == "__main__":
    unittest.main()
