"""Synthetic time-boundary exercises for T12 single-row qualification."""

import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.verification.t12_row_audit import Outcome, qualifies
from scripts.verification.t12_row_audit import digest, encode
import test_t12_verification_evidence_contract as evidence_fixtures

CANDIDATE = "1" * 40


EXECUTION = "2016-12-31T23:59:59Z"
LEAP_EVALUATION = "2016-12-31T23:59:60Z"
AFTER_LEAP = "2017-01-01T00:00:00Z"
AFTER_EXPIRY = "2017-01-01T00:00:01Z"


class QualificationClockTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixture_type = evidence_fixtures.VerificationEvidenceContractTests
        fixture_type.setUpClass()
        cls.fixtures = fixture_type()

    def clock_inputs(self, prerequisite_refs=("prerequisite-harness-offline",)):
        record, key, registry, artifact, observation, inventory, _, authorities = (
            self.fixtures.qualification_inputs()
        )
        approval = registry[key]
        approval["prerequisiteRefs"] = list(prerequisite_refs)
        record["evidence"]["executedAt"] = EXECUTION
        approval["metadata"]["executedAt"] = EXECUTION
        self.fixtures.approve_row(authorities, key, approval)
        for grant in authorities.grants.values():
            grant["issuedAt"] = EXECUTION
            grant["expiresAt"] = AFTER_EXPIRY
        return record, key, registry, artifact, observation, inventory, authorities

    @staticmethod
    def evaluate(inputs, at=LEAP_EVALUATION):
        record, key, registry, artifact, observation, inventory, authorities = inputs
        return qualifies(encode(record), key, registry, artifact, observation,
                         inventory, at, authorities)

    def test_prerequisite_issue_expiry_and_execution_order(self):
        base = self.clock_inputs()
        record, key, registry, artifact, _, _, authorities = base
        ref = registry[key]["prerequisiteRefs"][0]
        artifact_sha = record["artifactSha256"]
        self.assertEqual(digest(artifact), artifact_sha)

        # A grant issued exactly at execution remains valid at the registered leap second.
        result = self.evaluate(base)
        self.assertIs(result.outcome, Outcome.VERIFIED_PASS)

        # Keep the qualification approval, receipt, artifact, observation, freshness,
        # execution and trusted evaluation fixed; vary only this prerequisite grant.
        original = copy.deepcopy(authorities.grants[ref])
        authorities.grants[ref] = {**original, "expiresAt": LEAP_EVALUATION}
        self.assertIs(self.evaluate(base).outcome, Outcome.INELIGIBLE)
        self.assertEqual(digest(artifact), artifact_sha)

        authorities.grants[ref] = {**original, "issuedAt": LEAP_EVALUATION}
        self.assertIs(self.evaluate(base).outcome, Outcome.INELIGIBLE)
        self.assertEqual(digest(artifact), artifact_sha)

        authorities.grants[ref] = original
        self.assertIs(self.evaluate(base, at=AFTER_EXPIRY).outcome, Outcome.INELIGIBLE)

    def test_two_prerequisites_in_both_orders(self):
        for refs in (("prerequisite-a", "prerequisite-b"),
                     ("prerequisite-b", "prerequisite-a")):
            with self.subTest(order=refs):
                result = self.evaluate(self.clock_inputs(refs))
                self.assertIs(result.outcome, Outcome.VERIFIED_PASS)

    def test_missing_authority_source_and_ineligible_row_are_distinct(self):
        inputs = self.clock_inputs()
        record, key, registry, artifact, observation, inventory, authorities = inputs
        with self.assertRaisesRegex(ValueError, "^DEPENDENCY_UNAVAILABLE$"):
            qualifies(encode(record), key, registry, artifact, observation,
                      inventory, LEAP_EVALUATION, None)

        ref = registry[key]["prerequisiteRefs"][0]
        authorities.grants[ref]["decision"] = "withdrawn"
        result = self.evaluate(inputs)
        self.assertIs(result.outcome, Outcome.INELIGIBLE)

    def test_returned_qualification_is_bound_to_candidate_receipt_and_time(self):
        inputs = self.clock_inputs(("prerequisite-a", "prerequisite-b"))
        record, key, _, _, _, _, _ = inputs
        raw = encode(record)
        result = self.evaluate(inputs)
        self.assertIs(result.outcome, Outcome.VERIFIED_PASS)
        self.assertEqual(result.key, key)
        self.assertEqual(result.candidate, CANDIDATE)
        self.assertEqual(result.receipt_sha256, digest(raw))
        self.assertEqual(result.checked_at, LEAP_EVALUATION)


if __name__ == "__main__":
    unittest.main()
