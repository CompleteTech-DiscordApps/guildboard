"""Qualification table for receipt cleanup claims and independent inventories."""

import unittest
import runpy
from pathlib import Path

from scripts.verification.t12_row_audit import Outcome, encode, qualifies


def _existing_fixture():
    fixture_class = runpy.run_path(
        str(Path(__file__).with_name("test_t12_verification_evidence_contract.py"))
    )["VerificationEvidenceContractTests"]
    fixture_class.setUpClass()
    return fixture_class("test_imported_row_audit_fixture_round_trip_and_substitution")


class CleanupBindingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Reuse the accepted synthetic receipt/authority fixture setup without
        # starting an engine or relying on its authored result observations.
        cls.fixture = _existing_fixture()

    def qualification_case(self, *, resourceful, created, remaining, sentinel,
                           inventory_cleanup, receipt_cleanup, receipt_result="pass",
                           observed_result="pass"):
        record, key, registry, artifact, observation, inventory, current, authorities = (
            self.fixture.qualification_inputs(result=receipt_result)
        )
        approval = registry[key]
        approval["resourceful"] = resourceful
        self.fixture.approve_row(authorities, key, approval)
        record["cleanup"] = receipt_cleanup
        observation["result"] = observed_result
        inventory.update(cleanup=inventory_cleanup, ownedCreated=created,
                         ownedRemaining=remaining, foreignSentinel=sentinel)
        return qualifies(encode(record), key, registry, artifact, observation,
                         inventory, current, authorities).outcome

    def test_completed_run_cleanup_qualification_table(self):
        cases = (
            # name, resourceful, created, remaining, sentinel, inventory claim,
            # receipt claim, receipt result, observed result, expected outcome
            ("resourceful cleaned", True, 3, 0, 1, "verified", "verified", "pass", "pass", Outcome.VERIFIED_PASS),
            ("resourceful zero-created still verified", True, 0, 0, 1, "verified", "verified", "pass", "pass", Outcome.VERIFIED_PASS),
            ("resource-free untouched", False, 0, 0, 1, "untouched", "untouched", "pass", "pass", Outcome.VERIFIED_PASS),
            ("resource-free but creation observed", False, 1, 0, 1, "untouched", "untouched", "pass", "pass", Outcome.INELIGIBLE),
            ("resourceful claim says untouched", True, 2, 0, 1, "untouched", "untouched", "pass", "pass", Outcome.INELIGIBLE),
            ("receipt claims verified inventory says untouched", True, 2, 0, 1, "untouched", "verified", "pass", "pass", Outcome.INELIGIBLE),
            ("receipt claims untouched inventory says verified", False, 0, 0, 1, "verified", "untouched", "pass", "pass", Outcome.INELIGIBLE),
            ("remaining resource", True, 2, 1, 1, "verified", "verified", "pass", "pass", Outcome.INELIGIBLE),
            ("sentinel not preserved", True, 2, 0, 0, "verified", "verified", "pass", "pass", Outcome.INELIGIBLE),
            ("cleanup pending despite claimed pass", True, 2, 0, 1, "pending", "verified", "pass", "pass", Outcome.INELIGIBLE),
            ("cleanup failed despite claimed pass", True, 2, 0, 1, "failed", "verified", "pass", "pass", Outcome.INELIGIBLE),
            ("result observation independently disagrees", True, 2, 0, 1, "verified", "verified", "pass", "fail", Outcome.INELIGIBLE),
            ("matching failed result remains a verified failure", True, 2, 1, 0, "failed", "failed", "fail", "fail", Outcome.VERIFIED_FAIL),
        )
        for (name, resourceful, created, remaining, sentinel, inventory_cleanup,
             receipt_cleanup, receipt_result, observed_result, expected) in cases:
            with self.subTest(case=name):
                actual = self.qualification_case(
                    resourceful=resourceful, created=created, remaining=remaining,
                    sentinel=sentinel, inventory_cleanup=inventory_cleanup,
                    receipt_cleanup=receipt_cleanup, receipt_result=receipt_result,
                    observed_result=observed_result,
                )
                self.assertIs(actual, expected)

    def test_inventory_and_result_observations_vary_independently(self):
        """A passing receipt cannot supply either independent observer's proof."""
        for observed_result, inventory_cleanup, remaining, sentinel in (
            ("pass", "pending", 0, 1),
            ("pass", "verified", 1, 1),
            ("fail", "verified", 0, 1),
            ("pass", "verified", 0, 0),
        ):
            with self.subTest(result=observed_result, cleanup=inventory_cleanup,
                              remaining=remaining, sentinel=sentinel):
                outcome = self.qualification_case(
                    resourceful=True, created=2, remaining=remaining,
                    sentinel=sentinel, inventory_cleanup=inventory_cleanup,
                    receipt_cleanup="verified", receipt_result="pass",
                    observed_result=observed_result,
                )
                self.assertIs(outcome, Outcome.INELIGIBLE)


if __name__ == "__main__":
    unittest.main()
