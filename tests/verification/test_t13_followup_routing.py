"""Focused tests for read-only T13 guide follow-up routing."""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
from verification import t13_followup_routing as routing


def claim(issue="GB-SOURCE", path="docs/guide.md", claim_id="same-anchor",
          audience="moderator", **extra):
    return {"issue": issue, "path": path, "claimId": claim_id,
            "audience": audience, "ownerRole": "Moderator", "claimStatus": "unresolved",
            **extra}


def register(*claims):
    return {"guides": list(claims)}


def backlog(*items):
    return {"items": list(items)}


class FollowupRoutingTests(unittest.TestCase):
    def test_checked_in_registers_route_to_canonical_ids_and_keep_state_unknown(self):
        result = routing.load_worklist(ROOT)
        rows = result["items"]
        self.assertEqual(len(rows), 9)
        self.assertEqual({row["followUp"]["stableId"] for row in rows}, {
            "GB-T13.01.02.V1", "GB-T13.02.01.V1", "GB-T13.02.02.V1"})
        self.assertTrue(all(row["followUp"]["status"] == "resolved" for row in rows))
        self.assertTrue(all(row["currentIssueState"] == "unknown (offline)" for row in rows))
        self.assertTrue(all(row["followUp"]["nativeReference"]["number"] for row in rows))

    def test_same_anchor_name_on_different_paths_is_retained(self):
        registers = [("one.json", register(claim(path="docs/one.md"))),
                     ("two.json", register(claim(path="docs/two.md")))]
        result = routing.build_worklist(registers, backlog())
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual({row["location"]["guidePath"] for row in result["items"]},
                         {"docs/one.md", "docs/two.md"})

    def test_multiple_claims_for_one_issue_are_not_collapsed(self):
        result = routing.build_worklist(
            [("claims.json", register(claim(claim_id="first"), claim(claim_id="second")))],
            backlog())
        self.assertEqual([row["location"]["claimId"] for row in result["items"]],
                         ["first", "second"])

    def test_missing_ambiguous_and_self_referential_followups_are_flagged(self):
        source = "GB-SOURCE"
        rows = [claim(followUpIssue="GB-MISSING"),
                claim(followUpIssue="GB-DUP"),
                claim(issue=source, followUpIssue=source)]
        canonical = backlog({"id": "GB-DUP"}, {"id": "GB-DUP"})
        result = routing.build_worklist([("claims.json", register(*rows))], canonical)["items"]
        self.assertEqual([row["followUp"]["status"] for row in result],
                         ["ambiguous", "absent", "self-referential"])

    def test_missing_followup_field_is_flagged_absent(self):
        row = claim()
        result = routing.build_worklist([("claims.json", register(row))], backlog())
        self.assertEqual(result["items"][0]["followUp"]["status"], "absent")

    def test_audience_filter_and_order_are_deterministic(self):
        entries = [("b.json", register(claim(claim_id="z", audience="moderator"),
                                        claim(claim_id="a", audience="end-user"))),
                   ("a.json", register(claim(claim_id="b", audience="moderator")))]
        expected = routing.build_worklist(entries, backlog())
        self.assertEqual(expected, routing.build_worklist(list(reversed(entries)), backlog()))
        filtered = routing.build_worklist(entries, backlog(), "moderator")["items"]
        self.assertEqual([row["location"]["claimId"] for row in filtered], ["b", "z"])
        self.assertEqual(routing.build_worklist(entries, backlog(), "administrator")["items"], [])

    def test_malformed_register_and_backlog_fail_closed(self):
        with self.assertRaisesRegex(ValueError, "items array"):
            routing.build_worklist([], {})
        with self.assertRaisesRegex(ValueError, "guides array"):
            routing.build_worklist([("broken.json", {})], backlog())
        with self.assertRaisesRegex(ValueError, "routing fields"):
            routing.build_worklist([("broken.json", register({"claimStatus": "unresolved"}))], backlog())
        with self.assertRaisesRegex(ValueError, "unknown audience"):
            routing.build_worklist([], backlog(), "outsider")

    def test_cli_emits_valid_json_and_filter_is_applied(self):
        command = [sys.executable, "-I", str(ROOT / "scripts/verification/t13_followup_routing.py"),
                   "--audience", "operator"]
        completed = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=True)
        result = json.loads(completed.stdout)
        self.assertEqual(len(result["items"]), 2)
        self.assertEqual({row["audience"] for row in result["items"]}, {"operator"})


if __name__ == "__main__":
    unittest.main()
