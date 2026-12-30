"""Focused tests for synthetic launch condition comparisons."""

import unittest

from scripts.verification.t12_launch_conditions import compare


CONDITIONS = [
    {"cache": "cold", "url_override": "absent"},
    {"cache": "cold", "url_override": "present"},
    {"cache": "warm", "url_override": "absent"},
    {"cache": "warm", "url_override": "present"},
]


def observation(ref, *, build="build-1", environment="discord-web", candidate="candidate-1",
                cache="cold", url_override="absent", outcome="observed", evidence="actual_client", run_id=None):
    return {
        "run_id": run_id or "run-" + ref,
        "client_build": build,
        "environment": environment,
        "candidate": candidate,
        "cache": cache,
        "url_override": url_override,
        "outcome": outcome,
        "evidence": evidence,
        "ref": ref,
    }


class LaunchConditionsTests(unittest.TestCase):
    def test_partial_grid_keeps_each_requested_condition_separate(self):
        result = compare([
            observation("r-cold", cache="cold", url_override="absent"),
            observation("r-warm", cache="warm", url_override="present"),
        ], CONDITIONS)
        cells = result["groups"][0]["conditions"]
        self.assertEqual([cell["state"] for cell in cells], ["observed", "not_observed", "not_observed", "observed"])
        self.assertEqual(cells[0]["actual_client_refs"], ["r-cold"])
        self.assertEqual(cells[3]["actual_client_refs"], ["r-warm"])

    def test_exact_build_environment_and_candidate_form_distinct_groups(self):
        result = compare([
            observation("a"),
            observation("b", build="build-2"),
            observation("c", environment="discord-mac"),
            observation("d", candidate="candidate-2"),
        ], CONDITIONS[:1])
        self.assertEqual(len(result["groups"]), 4)

    def test_contradictory_repeated_run_ids_are_quarantined(self):
        result = compare([
            observation("r1", run_id="same-run"),
            observation("r2", run_id="same-run", cache="warm"),
        ], CONDITIONS)
        self.assertEqual(result["groups"], [])
        self.assertEqual(result["contradictory_run_refs"], ["r1", "r2"])

    def test_mock_sdk_cannot_fill_an_actual_client_gap(self):
        result = compare([
            observation("mock", evidence="mock_sdk"),
        ], CONDITIONS[:1])
        cell = result["groups"][0]["conditions"][0]
        self.assertEqual(cell["state"], "mock_only")
        self.assertEqual(cell["actual_client_refs"], [])
        self.assertEqual(cell["mock_sdk_refs"], ["mock"])

    def test_different_build_and_preview_do_not_fill_actual_client_gap(self):
        result = compare([
            observation("other", build="build-2"),
            observation("preview", evidence="exploratory_preview"),
        ], CONDITIONS[:1])
        groups = {row["client_build"]: row["conditions"][0] for row in result["groups"]}
        self.assertEqual(groups["build-1"]["state"], "exploratory_only")
        self.assertEqual(groups["build-2"]["state"], "observed")

    def test_cancelled_failed_and_missing_remain_separate(self):
        result = compare([
            observation("cancel", outcome="cancelled"),
            observation("failure", outcome="failed", cache="cold", url_override="present"),
            observation("gap", outcome="missing", cache="warm", url_override="absent"),
        ], CONDITIONS)
        cells = result["groups"][0]["conditions"]
        self.assertEqual(cells[0]["state"], "cancelled")
        self.assertEqual(cells[0]["cancelled_refs"], ["cancel"])
        self.assertEqual(cells[1]["state"], "failed")
        self.assertEqual(cells[1]["failed_refs"], ["failure"])
        self.assertEqual(cells[2]["state"], "missing")
        self.assertEqual(cells[2]["missing_refs"], ["gap"])

    def test_unsupported_observation_labels_are_reported_by_opaque_reference(self):
        result = compare([
            observation("bad", cache="lukewarm"),
            observation("extra", url_override="present", run_id="run-extra") | {"url": "https://private.invalid/path"},
        ], CONDITIONS)
        self.assertEqual(result["unsupported_refs"], ["bad", "extra"])
        self.assertNotIn("https://private.invalid/path", repr(result))

    def test_unsupported_requested_labels_are_rejected(self):
        with self.assertRaises(ValueError):
            compare([], [{"cache": "hot", "url_override": "absent"}])
        with self.assertRaises(ValueError):
            compare([], [{"cache": [], "url_override": "absent"}])

    def test_exploratory_preview_is_labeled_and_never_claims_actual_coverage(self):
        result = compare([
            observation("preview", evidence="exploratory_preview"),
        ], CONDITIONS[:1])
        cell = result["groups"][0]["conditions"][0]
        self.assertEqual(cell["state"], "exploratory_only")
        self.assertEqual(cell["exploratory_preview_refs"], ["preview"])
        self.assertEqual(result["evidence_level"], "synthetic_observation_comparison")


if __name__ == "__main__":
    unittest.main()
