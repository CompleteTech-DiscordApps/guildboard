"""Synthetic decision table for missing or mismatched persistent storage."""

import unittest


def decision(observation):
    """Classify observations without performing or authorizing operations."""
    if observation.get("volume_present") is not True:
        return "hold_restart_and_traffic"
    if observation.get("asset_root_expected") is not True:
        return "hold_restart_and_traffic"
    if observation.get("identity_matches") is not True:
        return "hold_restart_and_traffic"
    if observation.get("generation_matches") is not True:
        return "hold_restart_and_traffic"
    if observation.get("ownership_verified") is not True:
        return "hold_restart_and_traffic"
    if observation.get("inventories_agree") is not True:
        return "hold_restart_and_traffic"
    if observation.get("state_and_assets_verified") is not True:
        return "hold_restart_and_traffic"
    if observation.get("readiness_passed") is not True:
        return "hold_restart_and_traffic"
    if observation.get("traffic_authorized") is not True:
        return "hold_restart_and_traffic"
    return "eligible_for_authorized_resume_decision"


HEALTHY = {
    "volume_present": True,
    "asset_root_expected": True,
    "identity_matches": True,
    "generation_matches": True,
    "ownership_verified": True,
    "inventories_agree": True,
    "state_and_assets_verified": True,
    "readiness_passed": True,
    "traffic_authorized": True,
}


class MountRehearsalDecisionTest(unittest.TestCase):
    def test_complete_synthetic_evidence_allows_only_resume_consideration(self):
        self.assertEqual(
            decision(HEALTHY), "eligible_for_authorized_resume_decision"
        )

    def test_each_missing_or_failed_gate_holds(self):
        for key in HEALTHY:
            for value in (None, False):
                observation = dict(HEALTHY)
                if value is None:
                    del observation[key]
                else:
                    observation[key] = value
                with self.subTest(key=key, value=value):
                    self.assertEqual(decision(observation), "hold_restart_and_traffic")

    def test_unexpectedly_empty_asset_root_holds_even_with_healthy_process(self):
        observation = dict(HEALTHY, asset_root_expected=False, process_healthy=True)
        self.assertEqual(decision(observation), "hold_restart_and_traffic")

    def test_healthy_process_on_wrong_volume_holds(self):
        observation = dict(HEALTHY, identity_matches=False, process_healthy=True)
        self.assertEqual(decision(observation), "hold_restart_and_traffic")

    def test_generation_mismatch_holds(self):
        observation = dict(HEALTHY, generation_matches=False)
        self.assertEqual(decision(observation), "hold_restart_and_traffic")

    def test_conflicting_inventories_hold_even_when_other_checks_pass(self):
        observation = dict(HEALTHY, inventories_agree=False)
        self.assertEqual(decision(observation), "hold_restart_and_traffic")

    def test_unresolved_ownership_holds(self):
        observation = dict(HEALTHY, ownership_verified=False)
        self.assertEqual(decision(observation), "hold_restart_and_traffic")


if __name__ == "__main__":
    unittest.main()
