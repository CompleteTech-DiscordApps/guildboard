"""Offline GB-T13.S1 review of synthetic evidence in private staged bundles."""

import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.release import evidence_revisions as revisions
from scripts.release import stage_candidate as stage
if __package__:
    from . import test_stage_candidate
else:
    import test_stage_candidate


ISSUE = "GB-T12.MVP1"
EARLIER = "a" * 40


def review(evidence_id="prior", scopes=("save",), ref="reports/assessment.md"):
    return {"evidenceId": evidence_id, "issue": ISSUE, "assessmentRef": ref,
            "affectedScopes": list(scopes)}


def check(evidence_id, scope="save", prior="prior"):
    return {"evidenceId": evidence_id, "issue": ISSUE, "scope": scope, "forEvidenceId": prior}


class EvidenceRevisionTests(unittest.TestCase):
    def setUp(self):
        fixture = test_stage_candidate.StageCandidateTests()
        self.addCleanup(fixture.doCleanups)
        fixture.setUp()
        self.fixture = fixture
        self.output = fixture.output
        self.metadata = fixture.metadata()
        self.version = self.metadata["version"]
        self.base = dict(self.metadata["evidence"][0], level="synthetic")
        self.prior = dict(self.base, id="prior", revision=EARLIER)
        self.rerun = dict(self.base, id="rerun")
        self.path = fixture.root / "inventory.json"

    def prepare(self, *rows):
        self.metadata["evidence"] = list(rows)
        self.bundle = self.fixture.assemble(self.metadata)
        identity = stage.stage(self.output, self.bundle)
        self.inventory = {"identity": identity, "reviews": [], "checks": []}

    def report(self):
        self.path.write_bytes(stage.canonical(self.inventory))
        return revisions.report(self.output, self.version, self.path)["evidence"]

    def cli(self, *args):
        return subprocess.run(
            [sys.executable, "-I", "-B", revisions.__file__, "--output", str(self.output),
             "--version", self.version, "--inventory", str(self.path), *args],
            capture_output=True, timeout=10,
        )

    def test_mixed_revisions_preserve_every_outcome_without_implicit_matches(self):
        self.prepare(self.rerun, self.prior, dict(self.prior, id="other", result="fail"),
                     dict(self.rerun, id="later", result="blocked"))
        rows = self.report()
        self.assertEqual([(r["evidenceIndex"], r["revision"], r["result"]) for r in rows], [
            (0, "current", "pass"), (1, "historical", "pass"),
            (2, "historical", "fail"), (3, "current", "blocked"),
        ])
        self.assertNotIn("reviewIndex", rows[0])
        self.assertIsNone(rows[1]["reviewIndex"])
        self.assertEqual(rows[1]["checks"], [])
        self.assertEqual(rows[1]["followUp"], [
            {"category": "missing-assessment"}, {"category": "missing-verification"},
        ])
        self.assertIn({"category": "original-failed"}, rows[2]["followUp"])

    def test_same_issue_and_environment_success_only_covers_the_named_record(self):
        self.prepare(self.prior, dict(self.prior, id="other"), self.rerun)
        self.inventory["reviews"] = [review("other"), review()]
        self.inventory["checks"] = [check("rerun", prior="other")]
        rows = self.report()
        self.assertEqual(rows[0]["reviewIndex"], 1)
        self.assertEqual(rows[0]["followUp"], [
            {"category": "missing-verification", "scopeIndex": 0},
        ])
        self.assertEqual(rows[1]["followUp"], [])

    def test_assessment_and_verification_are_independent(self):
        self.prepare(self.prior, self.rerun)
        self.inventory["reviews"] = [review(ref=None)]
        self.inventory["checks"] = [check("rerun")]
        self.assertEqual(self.report()[0]["followUp"], [{"category": "missing-assessment"}])
        self.inventory.update(reviews=[review(scopes=())], checks=[])
        self.assertEqual(self.report()[0]["followUp"], [{"category": "missing-verification"}])

    def test_partial_then_complete_rerun_has_explicit_zero_based_links(self):
        self.prepare(self.prior, self.rerun, dict(self.rerun, id="second"))
        self.inventory["reviews"] = [review(scopes=("save", "reload"))]
        self.inventory["checks"] = [check("second", "reload")]
        self.assertEqual(self.report()[0]["followUp"], [
            {"category": "missing-verification", "scopeIndex": 0},
        ])
        self.inventory["checks"].append(check("rerun"))
        rows = self.report()
        self.assertEqual(rows[0], {
            "evidenceIndex": 0, "revision": "historical", "result": "pass",
            "reviewIndex": 0, "checks": [
                {"scopeIndex": 1, "checkIndex": 0, "evidenceIndex": 2},
                {"scopeIndex": 0, "checkIndex": 1, "evidenceIndex": 1},
            ], "followUp": [],
        })
        self.assertEqual([r["revision"] for r in rows], ["historical", "current", "current"])

    def test_environment_class_failure_and_block_are_distinct_even_with_a_pass(self):
        self.prepare(dict(self.prior, result="blocked"), self.rerun,
                     dict(self.rerun, id="different", environment="other"),
                     dict(self.rerun, id="failed", result="fail", level="static"),
                     dict(self.rerun, id="pending", result="blocked"))
        self.inventory["reviews"] = [review()]
        self.inventory["checks"] = [check(name) for name in ("different", "failed", "pending", "rerun")]
        rows = self.report()
        self.assertEqual([r["result"] for r in rows], ["blocked", "pass", "pass", "fail", "blocked"])
        self.assertCountEqual(rows[0]["followUp"], [
            {"category": "original-blocked"},
            {"category": "environment-mismatch", "checkIndex": 0},
            {"category": "level-mismatch", "checkIndex": 1},
            {"category": "rerun-failed", "checkIndex": 1},
            {"category": "rerun-blocked", "checkIndex": 2},
        ])

    def test_reused_ids_in_another_verified_candidate_do_not_transfer(self):
        self.prepare(self.prior, self.rerun)
        self.inventory.update(reviews=[review()], checks=[check("rerun")])
        other = self.fixture.root / "other"
        other.mkdir(mode=0o700)
        changed = self.fixture.assemble(self.metadata, body=b"Changed notes\n")
        foreign = stage.stage(other, changed)
        self.assertEqual(self.inventory["identity"]["revision"], foreign["revision"])
        self.assertEqual(self.inventory["identity"]["artifactSha256"], foreign["artifactSha256"])
        self.inventory["identity"] = foreign
        with self.assertRaisesRegex(stage.Invalid, "^identity$"):
            self.report()

    def test_all_five_identity_fields_are_required_and_compared(self):
        self.prepare(self.prior)
        original = self.inventory["identity"]
        for name in stage.IDENTITY:
            with self.subTest(field=name):
                other = "0.9.0" if name == "version" else "e" * len(original[name])
                self.inventory["identity"] = {**original, name: other}
                with self.assertRaisesRegex(stage.Invalid, "^identity$"):
                    self.report()

    def test_reject_inconsistent_links_and_duplicate_or_ambiguous_reviews(self):
        self.prepare(self.prior, self.rerun, dict(self.prior, id="older"),
                     dict(self.rerun, id="unrelated", issue="GB-T13.G2"))
        for reviews, checks in (
            ([review(), review(ref="other.md")], []),
            ([review(scopes=("save", "save"))], []),
            ([review("nonexistent")], []),
            ([review("rerun")], []),
            ([dict(review(), issue="GB-T13.G2")], []),
            ([review()], [check("rerun"), check("rerun")]),
            ([review()], [check("older")]),
            ([review()], [check("unrelated")]),
            ([review()], [check("missing")]),
            ([review()], [check("rerun", prior="older")]),
            ([review()], [dict(check("rerun"), issue="GB-T13.G2")]),
            ([review()], [check("rerun", scope="reload")]),
        ):
            with self.subTest(reviews=reviews, checks=checks):
                self.inventory.update(reviews=reviews, checks=checks)
                with self.assertRaises(stage.Invalid):
                    self.report()

    def test_inventory_is_closed_bounded_and_requires_safe_references(self):
        self.prepare(self.prior, self.rerun)
        original = self.inventory
        for changes in (
            {"extra": True}, {"reviews": {}}, {"checks": [None]},
            {"reviews": [dict(review(), extra="value")]},
            {"reviews": [review(ref="../report")]}, {"reviews": [review(ref="")]},
            {"reviews": [review(scopes=(" ",))]}, {"reviews": [review(scopes=([],))]},
            {"reviews": [review(scopes=("x" * 257,))]},
            {"reviews": [review(scopes=map(str, range(129)))]},
            {"reviews": [review()] * 129}, {"checks": [check("rerun")] * 129},
            {"reviews": [review()], "checks": [dict(check("rerun"), result="pass")]},
        ):
            with self.subTest(fields=list(changes)):
                self.inventory = {**original, **changes}
                with self.assertRaises(stage.Invalid):
                    self.report()

    def test_cli_is_read_only_deterministic_and_omits_supplied_text(self):
        self.prepare(self.prior, self.rerun)
        self.inventory.update(reviews=[review()], checks=[check("rerun")])
        expected = self.report()
        first = self.cli()
        self.assertEqual((first.returncode, first.stderr), (0, b""))
        self.assertEqual(first.stdout, self.cli().stdout)
        self.assertEqual(json.loads(first.stdout), {
            "schemaVersion": stage.SCHEMA, "operation": "evidence-revisions",
            "outcome": "REPORTED", "evidence": expected,
        })
        for private in (self.version, ISSUE, EARLIER, "prior", "synthetic fixture",
                        "reports/assessment.md", "save", "Local draft", str(self.path)):
            self.assertNotIn(private.encode(), first.stdout)
        with stage.directory(self.output) as root:
            self.assertEqual(stage.read_bundle(root, self.version), self.bundle)
        self.assertEqual(self.path.read_bytes(), stage.canonical(self.inventory))

    def test_invalid_input_and_tampered_bundle_emit_no_partial_report_or_secrets(self):
        self.prepare(self.prior)
        raw = stage.canonical(self.inventory)
        for data in (b"\xffPRIVATE", b"[" * 2000, raw + b" " * stage.LIMIT,
                     b'{"reviews":[],' + raw[1:], b'{"PRIVATE":false}'):
            self.path.write_bytes(data)
            result = self.cli()
            self.assertEqual((result.returncode, result.stderr), (2, b""))
            self.assertNotIn("evidence", json.loads(result.stdout))
            self.assertNotIn(b"PRIVATE", result.stdout)
        self.path.write_bytes(raw)
        (self.output / self.version / stage.NOTES).write_bytes(b"PRIVATE")
        result = self.cli()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(json.loads(result.stdout)["category"], "notes")
        self.assertNotIn("evidence", json.loads(result.stdout))
        self.assertNotIn(b"PRIVATE", result.stdout + result.stderr)

    def test_cli_uses_safe_categories_for_missing_files_and_bad_arguments(self):
        self.prepare(self.prior)
        for args, category in (((), "inventory"), (("--PRIVATE",), "arguments")):
            with self.subTest(category=category):
                result = self.cli(*args)
                self.assertEqual((result.returncode, result.stderr), (2, b""))
                self.assertEqual(json.loads(result.stdout), {
                    "schemaVersion": stage.SCHEMA, "operation": "evidence-revisions",
                    "outcome": "INVALID_INPUT", "category": category,
                })

    def test_duplicate_review_never_hides_a_gap_or_changes_staged_bytes(self):
        self.prepare(self.prior, self.rerun)
        self.inventory.update(reviews=[review(scopes=("save", "reload")), review()],
                              checks=[check("rerun")])
        self.path.write_bytes(stage.canonical(self.inventory))
        result = self.cli()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(json.loads(result.stdout)["category"], "duplicate-review")
        self.assertNotIn("evidence", json.loads(result.stdout))
        with stage.directory(self.output) as root:
            self.assertEqual(stage.read_bundle(root, self.version), self.bundle)

    def test_private_root_requested_version_and_inventory_links_are_checked(self):
        self.prepare()
        self.assertEqual(self.report(), [])
        self.output.chmod(0o755)
        with self.assertRaisesRegex(stage.Invalid, "^private-root$"):
            self.report()
        self.output.chmod(0o700)
        link = self.fixture.root / "link"
        link.symlink_to(self.path)
        with self.assertRaises(stage.Invalid):
            revisions.report(self.output, self.version, link)
        (self.output / self.version).rename(self.output / "0.8.0")
        for version in ("0.8.0", "../0.8.0"):
            with self.assertRaisesRegex(stage.Invalid, "^version$"):
                revisions.report(self.output, version, self.path)


if __name__ == "__main__":
    unittest.main()
