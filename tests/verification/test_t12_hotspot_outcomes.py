"""Offline outcome/cohort accounting for the T12 hotspot report."""

import unittest

from scripts.verification.t12_hotspot_outcomes import (
    CommandOutcome,
    TargetLabel,
    summarize_hotspot_outcomes,
)


def label(guild, board, command, target="hot", run="r1"):
    return TargetLabel(guild, board, run, command, target)


def outcome(guild, board, command, status, delivery="d1", run="r1"):
    return CommandOutcome(guild, board, run, command, delivery, status)


def group(report, guild, board, target, run="r1"):
    return next(row for row in report["groups"]
                if (row["guild"], row["board"], row["run"], row["target"])
                == (guild, board, run, target))


class HotspotOutcomeTests(unittest.TestCase):
    def test_scopes_identical_board_and_command_selectors_by_guild(self):
        report = summarize_hotspot_outcomes(
            [label("g1", "b", "c"), label("g2", "b", "c")],
            [outcome("g1", "b", "c", "conflict"),
             outcome("g2", "b", "c", "completed")],
        )
        self.assertEqual(group(report, "g1", "b", "hot")["conflict_fraction"], 1.0)
        self.assertEqual(group(report, "g2", "b", "hot")["completion_fraction"], 1.0)

    def test_empty_cohorts_have_zero_fractions(self):
        report = summarize_hotspot_outcomes([], [])
        self.assertEqual(report, {"groups": [], "unclassified": []})
        report = summarize_hotspot_outcomes([], [outcome("g", "b", "c", "completed")])
        for target in ("hot", "distributed"):
            row = group(report, "g", "b", target)
            self.assertEqual(row["classified_commands"], 0)
            self.assertEqual(row["conflict_fraction"], 0.0)
            self.assertEqual(row["completion_fraction"], 0.0)
        self.assertEqual(report["unclassified"], [{
            "guild": "g", "board": "b", "run": "r1", "commands": 1,
            "contradictory": 0, "unresolved": 0,
        }])

    def test_per_board_fractions_expose_hotspot_hidden_by_uneven_traffic(self):
        labels = ([label("g", "busy", f"c{i}", "distributed") for i in range(9)]
                  + [label("g", "hot", "x", "hot")])
        outcomes = ([outcome("g", "busy", f"c{i}", "completed") for i in range(9)]
                    + [outcome("g", "hot", "x", "conflict")])
        report = summarize_hotspot_outcomes(labels, outcomes)
        self.assertEqual(group(report, "g", "busy", "distributed")["conflict_fraction"], 0.0)
        self.assertEqual(group(report, "g", "hot", "hot")["conflict_fraction"], 1.0)

    def test_reordered_observations_do_not_change_report(self):
        labels = [label("g", "b", "a"), label("g", "b", "z", "distributed")]
        events = [outcome("g", "b", "a", "conflict"),
                  outcome("g", "b", "z", "completed")]
        self.assertEqual(summarize_hotspot_outcomes(labels, events),
                         summarize_hotspot_outcomes(reversed(labels), reversed(events)))

    def test_duplicate_retries_count_one_logical_write(self):
        report = summarize_hotspot_outcomes(
            [label("g", "b", "c")],
            [outcome("g", "b", "c", "completed", "retry-2"),
             outcome("g", "b", "c", "completed", "retry-1")],
        )
        row = group(report, "g", "b", "hot")
        self.assertEqual((row["classified_commands"], row["completed"]), (1, 1))
        self.assertEqual(row["completion_fraction"], 1.0)

    def test_conflict_then_distinct_new_command_are_separate_writes(self):
        report = summarize_hotspot_outcomes(
            [label("g", "b", "c1"), label("g", "b", "c2")],
            [outcome("g", "b", "c1", "conflict"),
             outcome("g", "b", "c2", "completed")],
        )
        row = group(report, "g", "b", "hot")
        self.assertEqual((row["classified_commands"], row["conflict"], row["completed"]), (2, 1, 1))
        self.assertEqual(row["conflict_fraction"], 0.5)
        self.assertEqual(row["completion_fraction"], 0.5)

    def test_missing_classification_and_contradictory_results_stay_visible(self):
        report = summarize_hotspot_outcomes(
            [label("g", "b", "known")],
            [outcome("g", "b", "known", "completed", "a"),
             outcome("g", "b", "known", "conflict", "b"),
             outcome("g", "b", "unknown", "completed", "x"),
             outcome("g", "b", "unknown", "conflict", "y")],
        )
        row = group(report, "g", "b", "hot")
        self.assertEqual(row["contradictory"], 1)
        self.assertEqual(row["completed"], 0)
        self.assertEqual(row["conflict"], 0)
        self.assertEqual(report["unclassified"][0]["commands"], 1)
        self.assertEqual(report["unclassified"][0]["contradictory"], 1)
        self.assertNotIn("known", repr(report))
        self.assertNotIn("unknown", repr(report))

    def test_labeled_without_outcome_is_unresolved_and_duplicate_labels_must_agree(self):
        report = summarize_hotspot_outcomes([label("g", "b", "c")], [])
        self.assertEqual(group(report, "g", "b", "hot")["unresolved"], 1)
        with self.assertRaisesRegex(ValueError, "contradictory target labels"):
            summarize_hotspot_outcomes(
                [label("g", "b", "c", "hot"), label("g", "b", "c", "distributed")], []
            )


if __name__ == "__main__":
    unittest.main()
