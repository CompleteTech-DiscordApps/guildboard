"""Synthetic paired VPS idle worksheet checks; no platform behavior is proven."""
import unittest

from scripts.verification.t10_idle_observations import Event, Observation, analyze


def trial(side, events, *, run="run-a", client="desktop", build="build-a",
          deployment="deploy-a", end=120_000, complete=True):
    return Observation(run, side, client, build, deployment, tuple(events), end, complete)


class IdleObservationTests(unittest.TestCase):
    def result(self, direct_events, proxy_events=None, **kwargs):
        proxy_events = direct_events if proxy_events is None else proxy_events
        return analyze((trial("direct", direct_events, **kwargs),
                        trial("discord_path", proxy_events, **kwargs)))

    def test_successful_upgrade_heartbeat_splits_silent_idle_intervals(self):
        events = (Event("upgrade", 0, successful=True), Event("heartbeat", 30_000),
                  Event("disconnect", 90_000))
        pair = self.result(events)["pairs"][0]
        self.assertEqual(pair["status"], "matched")
        direct = pair["observations"]["direct"]
        self.assertEqual(direct["heartbeat_count"], 1)
        self.assertEqual(direct["intervals"], [
            {"start_ms": 0, "end_ms": 30_000, "duration_ms": 30_000,
             "heartbeat_traffic": True, "silent": False, "threshold_band": "below_60s",
             "capture_complete": True},
            {"start_ms": 30_000, "end_ms": 90_000, "duration_ms": 60_000,
             "heartbeat_traffic": False, "silent": True, "threshold_band": "exactly_60s",
             "capture_complete": True}])
        self.assertIn("below_60s", direct["missing_idle_trials"])
        self.assertIn("above_60s", direct["missing_idle_trials"])

    def test_exactly_sixty_and_above_sixty_boundaries(self):
        exact = (Event("upgrade", 0, successful=True),)
        out = self.result(exact, end=60_000)["pairs"][0]["observations"]["direct"]
        self.assertEqual(out["intervals"][0]["threshold_band"], "exactly_60s")
        above = self.result(exact, end=60_001)["pairs"][0]["observations"]["direct"]
        self.assertEqual(above["intervals"][0]["threshold_band"], "above_60s")

    def test_interrupted_capture_does_not_count_as_silent_coverage(self):
        events = (Event("upgrade", 0, successful=True),)
        result = analyze((trial("direct", events, end=90_000, complete=False),
                          trial("discord_path", events, end=90_000, complete=False)))
        direct = result["pairs"][0]["observations"]["direct"]
        self.assertEqual(direct["status"], "interrupted_capture")
        self.assertFalse(direct["intervals"][0]["silent"])
        self.assertEqual(direct["missing_idle_trials"],
                         ["below_60s", "exactly_60s", "above_60s"])

    def test_matching_requires_same_run_client_build_and_deployment(self):
        direct = trial("direct", (Event("upgrade", 0, successful=True),))
        for changed in ("run", "client", "build", "deployment"):
            values = {"run": "run-a", "client": "desktop", "build": "build-a",
                      "deployment": "deploy-a"}
            values[changed] = {"run": "other-run", "client": "mobile",
                               "build": "build-b", "deployment": "deploy-b"}[changed]
            proxy = trial("discord_path", direct.events,
                          **{**values, changed: values[changed]})
            result = analyze((direct, proxy))
            if changed in ("run", "client"):
                self.assertNotEqual(result["pairs"][0]["status"], "matched")
            else:
                self.assertEqual(result["pairs"][0]["status"], "pair_mismatch")

    def test_direct_success_with_missing_proxy_stays_unpaired(self):
        result = analyze((trial("direct", (Event("upgrade", 0, successful=True),)),))
        self.assertEqual(result["pairs"][0]["status"], "missing_or_duplicate_side")
        self.assertEqual(result["pairs"][0]["missing_sides"], ["discord_path"])

    def test_resume_requires_authorization_and_current_state_after_disconnect(self):
        events = (Event("upgrade", 0, successful=True), Event("disconnect", 10_000),
                  Event("resume", 20_000, authorized=True, current_state=False))
        result = self.result(events)["pairs"][0]["observations"]["direct"]
        self.assertEqual(result["resume"], "authorized_without_current_state")
        self.assertTrue(result["disconnect_seen"])

    def test_invalid_and_duplicate_side_inputs_are_reported(self):
        bad = trial("direct", (Event("upgrade", -1, successful=True),))
        self.assertEqual(analyze((bad,))["status"], "invalid_input")
        events = (Event("upgrade", 0, successful=True),)
        result = analyze((trial("direct", events), trial("direct", events),
                          trial("discord_path", events)))
        self.assertEqual(result["pairs"][0]["status"], "missing_or_duplicate_side")


if __name__ == "__main__":
    unittest.main()
