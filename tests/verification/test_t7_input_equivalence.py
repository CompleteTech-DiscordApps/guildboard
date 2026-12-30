"""Focused tests for paired synthetic T7 input observations."""

from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t7_input_equivalence import compare_t7_input_observations_v1


def observation(
    modality,
    *,
    pair="K1/P1",
    fixture_revision="r3",
    environment="synthetic-desktop",
    starting_state="clean-board",
    accepted_revision="7",
    actions=("save", "close"),
    dialog="closed",
    focus_style="none",
    blockers=(),
):
    return {
        "pair": pair,
        "modality": modality,
        "fixture_revision": fixture_revision,
        "environment": environment,
        "starting_state": starting_state,
        "accepted_revision": accepted_revision,
        "actions_available": list(actions),
        "dialog_state": dialog,
        "focus_style": focus_style,
        "blockers": list(blockers),
    }


class T7InputEquivalenceTests(unittest.TestCase):
    def test_paired_success_ignores_pointer_focus_styling_difference(self):
        result = compare_t7_input_observations_v1(
            [
                observation(
                    "keyboard", focus_style="visible-outline", actions=("save", "close")
                ),
                observation(
                    "pointer", focus_style="no-outline", actions=("close", "save")
                ),
            ]
        )
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["status"], "equivalent")
        self.assertEqual(result[0]["differences"], [])
        self.assertEqual(result[0]["focus_styles"], {
            "keyboard": "visible-outline",
            "pointer": "no-outline",
        })

    def test_two_matching_failures_are_reported_as_equivalent(self):
        failed = {
            "accepted_revision": "7",
            "actions": ("close",),
            "dialog": "validation-error",
        }
        result = compare_t7_input_observations_v1(
            [observation("keyboard", **failed), observation("pointer", **failed)]
        )[0]
        self.assertEqual(result["status"], "equivalent")
        self.assertEqual(
            result["semantic_outcomes"]["keyboard"],
            {
                "accepted_revision": "7",
                "actions_available": ["close"],
                "dialog_state": "validation-error",
            },
        )

    def test_blockers_remain_visible_when_semantic_outcomes_match(self):
        result = compare_t7_input_observations_v1(
            [
                observation("keyboard", blockers=("canvas-action-unavailable",)),
                observation("pointer", blockers=("canvas-action-unavailable",)),
            ]
        )[0]
        self.assertEqual(result["status"], "equivalent")
        self.assertEqual(result["blockers"]["keyboard"], ["canvas-action-unavailable"])
        self.assertEqual(result["blockers"]["pointer"], ["canvas-action-unavailable"])

    def test_fixture_revision_mismatch_is_visible_and_not_compared(self):
        result = compare_t7_input_observations_v1(
            [
                observation("keyboard", fixture_revision="r3"),
                observation("pointer", fixture_revision="r4"),
            ]
        )[0]
        self.assertEqual(result["status"], "fixture_revision_mismatch")
        self.assertEqual(result["fixture_revisions"], {"keyboard": ["r3"], "pointer": ["r4"]})
        self.assertEqual(result["differences"], [])

    def test_duplicate_modality_rows_are_ambiguous(self):
        result = compare_t7_input_observations_v1(
            [
                observation("keyboard"),
                observation("keyboard", accepted_revision="8"),
                observation("pointer"),
            ]
        )[0]
        self.assertEqual(result["status"], "ambiguous")
        self.assertEqual(result["counts"], {"keyboard": 2, "pointer": 1})

    def test_missing_partner_is_reported(self):
        result = compare_t7_input_observations_v1([observation("keyboard")])[0]
        self.assertEqual(result["status"], "missing_pointer")
        self.assertEqual(result["counts"], {"keyboard": 1, "pointer": 0})

    def test_missing_both_observations_is_reported(self):
        self.assertEqual(
            compare_t7_input_observations_v1([]),
            [{"pair": None, "environment": None, "starting_state": None,
              "status": "missing_both", "counts": {"keyboard": 0, "pointer": 0},
              "fixture_revisions": {"keyboard": [], "pointer": []},
              "differences": [], "semantic_outcomes": {}, "focus_styles": {},
              "blockers": {"keyboard": [], "pointer": []}}],
        )

    def test_semantic_difference_names_only_changed_fields(self):
        result = compare_t7_input_observations_v1(
            [observation("keyboard"), observation("pointer", dialog="open")]
        )[0]
        self.assertEqual(result["status"], "different")
        self.assertEqual(result["differences"], ["dialog_state"])

    def test_other_pair_dimensions_remain_separate(self):
        rows = [
            observation("keyboard", environment="desktop"),
            observation("pointer", environment="desktop"),
            observation("keyboard", environment="mobile"),
        ]
        result = compare_t7_input_observations_v1(rows)
        self.assertEqual([row["status"] for row in result], ["equivalent", "missing_pointer"])

    def test_distinct_t7_task_pairs_compare_independently(self):
        result = compare_t7_input_observations_v1(
            [
                observation("keyboard", pair="K1/P1"),
                observation("pointer", pair="K1/P1"),
                observation("keyboard", pair="K3/P3", dialog="open"),
                observation("pointer", pair="K3/P3", dialog="open"),
            ]
        )
        self.assertEqual([row["pair"] for row in result], ["K1/P1", "K3/P3"])
        self.assertEqual([row["status"] for row in result], ["equivalent", "equivalent"])

    def test_invalid_or_unexpected_fields_are_rejected_without_echoing_values(self):
        bad = observation("keyboard")
        bad["draft_text"] = "private synthetic draft"
        with self.assertRaisesRegex(ValueError, "invalid observation") as error:
            compare_t7_input_observations_v1([bad])
        self.assertNotIn("private synthetic draft", str(error.exception))

    def test_noncanonical_or_overflowing_revisions_are_rejected(self):
        for revision in ("00", "-1", "18446744073709551616", 7):
            with self.subTest(revision=revision):
                bad = observation("keyboard", accepted_revision=revision)
                with self.assertRaisesRegex(ValueError, "invalid observation"):
                    compare_t7_input_observations_v1([bad])


if __name__ == "__main__":
    unittest.main()
