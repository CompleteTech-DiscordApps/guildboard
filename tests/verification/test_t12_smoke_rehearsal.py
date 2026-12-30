"""Ensure the paper smoke rehearsal stays bound to the audited matrix."""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MATRIX = ROOT / "docs/verification/t12-regression-matrix.json"
DOC = ROOT / "docs/verification/t12-smoke-rehearsal.md"

# The rehearsal is intentionally narrow: these are the five planned steps and
# their existing MVP/matrix identities, recorded independently as a test oracle.
STEPS = {
    "Startup": {
        "mvp": {"activity-startup"},
        "rows": {
            ("deployed-client-smoke", "discord-win"): {"verified-build", "activity-startup"},
            ("discord-startup", "discord-win"): {"activity-startup", "authenticated-guild"},
        },
    },
    "Authorized board open": {
        "mvp": {"authenticated-guild", "whiteboard"},
        "rows": {
            ("deployed-client-smoke", "discord-win"): {"verified-build", "authenticated-guild", "deployed-client-journey"},
            ("integrated", "hosted"): {"authenticated-guild", "whiteboard"},
        },
    },
    "Controlled edit": {
        "mvp": {"moderator-role", "whiteboard"},
        "rows": {
            ("integrated", "hosted"): {"moderator-role", "whiteboard"},
            ("deployed-client-smoke", "discord-win"): {"deployed-client-journey"},
        },
    },
    "Peer observation": {
        "mvp": {"simultaneous-moderators", "live-sync"},
        "rows": {
            ("integrated", "hosted"): {"simultaneous-moderators", "live-sync"},
            ("deployed-client-smoke", "discord-win"): {"deployed-client-journey"},
        },
    },
    "Reconnect": {
        "mvp": {"reconnect"},
        "rows": {
            ("integrated", "hosted"): {"reconnect"},
            ("deployed-client-smoke", "discord-win"): {"reconnect", "deployed-client-journey"},
        },
    },
}


def audited_rows(matrix):
    return {(row["id"], row["environment"]): set(row["cases"]) for row in matrix["rows"]}


def validate(doc, matrix):
    mvp = matrix["mvp"]
    rows = audited_rows(matrix)
    for step, expected in STEPS.items():
        line = next((line for line in doc.splitlines() if line.startswith(f"| {step} |")), None)
        if line is None:
            raise ValueError(f"paper step missing: {step}")
        for behavior in expected["mvp"]:
            if behavior not in mvp:
                raise ValueError(f"MVP mapping missing for {step}: {behavior}")
            if f"`{behavior}`" not in line:
                raise ValueError(f"paper MVP case missing for {step}: {behavior}")
        for row, expected_cases in expected["rows"].items():
            if row not in rows:
                raise ValueError(f"matrix row missing for {step}: {row}")
            if f"`{row[0]}` / `{row[1]}`" not in line:
                raise ValueError(f"paper matrix row missing for {step}: {row}")
            row_cases = rows[row]
            for case in expected_cases:
                if case not in row_cases:
                    raise ValueError(f"matrix case missing for {step}: {row} / {case}")
                if f"`{case}`" not in line:
                    raise ValueError(f"paper case link missing for {step}: {row} / {case}")
    smoke = next(row for row in matrix["rows"] if row["id"] == "deployed-build-smoke")
    if smoke["status"] != "blocked" or matrix["productionSmoke"]["status"] != "blocked":
        raise ValueError("paper exercise must retain blocked production smoke status")
    if "not a smoke run" not in doc or "Blank recording form" not in doc:
        raise ValueError("paper-only boundary or blank form missing")


class SmokeRehearsalTest(unittest.TestCase):
    def setUp(self):
        self.matrix = json.loads(MATRIX.read_text(encoding="utf-8"))
        self.doc = DOC.read_text(encoding="utf-8")

    def test_steps_and_cases_match_audited_matrix(self):
        validate(self.doc, self.matrix)

    def test_removed_mapping_is_rejected(self):
        changed = json.loads(json.dumps(self.matrix))
        changed["mvp"].pop("authenticated-guild")
        with self.assertRaisesRegex(ValueError, "MVP mapping missing"):
            validate(self.doc, changed)

    def test_removed_matrix_case_is_rejected(self):
        changed = json.loads(json.dumps(self.matrix))
        row = next(row for row in changed["rows"]
                   if row["id"] == "deployed-client-smoke" and row["environment"] == "discord-win")
        row["cases"].remove("deployed-client-journey")
        with self.assertRaisesRegex(ValueError, "matrix case missing"):
            validate(self.doc, changed)

    def test_stop_branches_and_blank_recording_fields_are_present(self):
        for phrase in ("Wrong candidate", "Deployment authorization", "Observation is incomplete",
                       "Cleanup fails", "observed regression", "Smoke verifier records"):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), self.doc.lower())
        for field in ("Exact candidate build", "Environment and exact client/platform build",
                      "Controlled synthetic scope", "Redacted evidence references", "Disposition"):
            with self.subTest(field=field):
                self.assertRegex(self.doc, rf"(?m)^- {re.escape(field)}")


if __name__ == "__main__":
    unittest.main()
