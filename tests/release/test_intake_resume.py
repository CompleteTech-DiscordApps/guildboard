"""Synthetic offline coverage for maintenance intake reconciliation."""

import unittest
from copy import deepcopy

from scripts.release.intake_resume import InvalidInput, reconcile


def release(artifact="a"):
    return {"version": "1.2.3", "source_sha256": "1" * 64,
            "artifact_sha256": artifact * 64}


def row(key="launch", *, artifact="a", start="2026-01-01T00:00:00Z",
        end="2026-01-01T01:00:00Z", ref="evidence-1", value=2):
    return {"problem_key": key, "release": release(artifact),
            "window": {"start": start, "end": end},
            "evidence": [{"ref": ref, "measure": "failures", "value": value}]}


class IntakeResumeTests(unittest.TestCase):
    def test_replaying_batch_is_idempotent_and_marks_repeats(self):
        batch = [row()]
        first = reconcile([], batch)
        second = reconcile(first["register"], batch)

        self.assertEqual(len(first["register"]), 1)
        self.assertEqual(second["register"], first["register"])
        self.assertEqual(second["dispositions"][0]["status"], "repeat")

    def test_reordered_rows_have_identical_result(self):
        batch = [
            row("reconnect", start="2026-01-01T00:00:00Z", end="2026-01-01T02:00:00Z", ref="evidence-a"),
            row("reconnect", start="2026-01-01T01:00:00Z", end="2026-01-01T03:00:00Z", ref="evidence-b"),
            row("launch", ref="evidence-c"),
        ]

        self.assertEqual(reconcile([], batch), reconcile([], list(reversed(batch))))
        self.assertEqual([item["status"] for item in reconcile([], batch)["dispositions"]],
                         ["newly-supported", "ambiguous-overlap", "newly-supported"])

    def test_same_reference_with_conflicting_value_is_preserved_for_review(self):
        prior = [row(ref="restricted-ref", value=2)]
        result = reconcile(prior, [row(ref="restricted-ref", value=3)])

        self.assertEqual(result["dispositions"][0]["status"], "ambiguous-reference-conflict")
        self.assertEqual([item["value"] for item in result["register"][0]["evidence"]], [2, 3])
        self.assertEqual(reconcile(result["register"], [row(ref="restricted-ref", value=3)])[
            "dispositions"][0]["status"], "ambiguous-reference-conflict")

    def test_partially_recorded_last_entry_stays_incomplete_without_losing_fields(self):
        partial = {"problem_key": "launch", "release": release(),
                   "window": {"start": "2026-01-01T00:00:00Z", "end": "2026-01-01T01:00:00Z"}}
        result = reconcile([partial], [])

        self.assertEqual(result["register"], [partial])
        self.assertEqual(result["dispositions"], [])
        self.assertEqual(reconcile([partial], [partial])["dispositions"][0]["status"], "incomplete")

    def test_identical_problem_on_another_artifact_stays_separate(self):
        prior = [row(artifact="a", ref="artifact-a-evidence")]
        result = reconcile(prior, [row(artifact="b", ref="artifact-b-evidence")])

        self.assertEqual(len(result["register"]), 2)
        self.assertEqual([item["status"] for item in result["dispositions"]], ["newly-supported"])
        self.assertEqual({entry["release"]["artifact_sha256"] for entry in result["register"]},
                         {"a" * 64, "b" * 64})

    def test_incomplete_observations_and_prior_references_are_retained(self):
        prior = [row(ref="earlier-reference")]
        incomplete = {"problem_key": "docs", "release": release(),
                      "window": {"start": "2026-01-02T00:00:00Z", "end": "2026-01-02T01:00:00Z"}}
        result = reconcile(prior, [incomplete])

        complete = next(entry for entry in result["register"] if entry.get("evidence"))
        self.assertIn("earlier-reference", [e["ref"] for e in complete["evidence"]])
        self.assertEqual(result["dispositions"][0]["status"], "incomplete")
        self.assertIn(incomplete, result["register"])

    def test_known_reference_overlapping_window_is_retained_on_retry(self):
        original = row()
        changed = row(start="2026-01-01T00:30:00Z", end="2026-01-01T02:00:00Z")
        result = reconcile([original], [changed])
        self.assertEqual(result["dispositions"][0]["status"], "ambiguous-overlap")
        self.assertEqual(result["register"][0]["additional_windows"], [changed["window"]])
        self.assertEqual(result["register"][0]["evidence"], original["evidence"])
        retry = reconcile(result["register"], [changed])
        self.assertEqual(retry["register"], result["register"])
        self.assertEqual(retry["dispositions"][0]["status"], "ambiguous-overlap")

    def test_known_and_new_reference_in_disjoint_window_are_not_duplicated(self):
        original = row()
        changed = row(start="2026-02-01T00:00:00Z", end="2026-02-01T01:00:00Z")
        changed["evidence"].append({"ref": "second", "measure": "failures", "value": 4})
        result = reconcile([original], [changed])
        self.assertEqual(result["dispositions"][0]["status"], "newly-supported")
        self.assertEqual({r["ref"] for e in result["register"] for r in e["evidence"]},
                         {"evidence-1", "second"})
        self.assertEqual(sum(len(e["evidence"]) for e in result["register"]), 2)
        self.assertIn(changed["window"], [e["window"] for e in result["register"]])
        self.assertEqual(reconcile(result["register"], [changed])["dispositions"][0]["status"], "repeat")

    def test_novel_overlapping_window_stays_ambiguous_after_retry(self):
        original = row()
        changed = row(start="2026-01-01T00:30:00Z", ref="other")
        result = reconcile([original], [changed])
        self.assertEqual(result["dispositions"][0]["status"], "ambiguous-overlap")
        retry = reconcile(result["register"], [changed])
        self.assertEqual(retry["register"], result["register"])
        self.assertEqual(retry["dispositions"][0]["status"], "ambiguous-overlap")

    def test_conflicting_references_in_first_submission_require_review(self):
        entry = row()
        other = deepcopy(entry["evidence"][0])
        other["value"] = 3
        entry["evidence"].append(other)
        result = reconcile([], [entry])
        self.assertEqual(result["dispositions"][0]["status"], "ambiguous-reference-conflict")
        self.assertEqual(len(result["register"][0]["evidence"]), 2)
        self.assertEqual(reconcile(result["register"], [entry])["dispositions"][0]["status"],
                         "ambiguous-reference-conflict")

    def test_git_revision_and_artifact_digest_are_validated_separately(self):
        entry = row()
        entry["release"]["source_sha256"] = "1" * 40
        self.assertEqual(reconcile([], [entry])["dispositions"][0]["status"], "newly-supported")
        entry["release"]["artifact_sha256"] = "a" * 40
        with self.assertRaises(InvalidInput):
            reconcile([], [entry])
        entry["release"]["artifact_sha256"] = "a" * 64
        entry["release"]["source_sha256"] = "1" * 41
        with self.assertRaises(InvalidInput):
            reconcile([], [entry])

    def test_values_are_not_summed_across_distinct_references(self):
        result = reconcile([row(ref="first", value=4)],
                           [row(start="2026-01-02T00:00:00Z", end="2026-01-02T01:00:00Z",
                                ref="second", value=7)])

        self.assertEqual(len(result["register"]), 2)
        self.assertEqual(sum(len(entry["evidence"]) for entry in result["register"]), 2)
        self.assertEqual({e["value"] for entry in result["register"] for e in entry["evidence"]}, {4, 7})


if __name__ == "__main__":
    unittest.main()
