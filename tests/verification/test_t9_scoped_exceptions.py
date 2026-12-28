"""Synthetic coverage for exceptions shared across dependency scopes."""

import copy
import unittest

import test_t9_supply_chain as fixtures


gate = fixtures.gate


class ScopedExceptionTests(unittest.TestCase):
    # Reuse the dossier setup and methods without exposing its test class to discovery.
    put = fixtures.SupplyChainTests.put
    write_dossier = fixtures.SupplyChainTests.write_dossier
    validate = fixtures.SupplyChainTests.validate

    def setUp(self):
        fixtures.SupplyChainTests.setUp(self)
        finding_id = fixtures.digest("shared finding")
        for scope, severity in (("root", "high"), ("canvas", "moderate")):
            self.receipts[f"dependency-{scope}"].update(
                result="findings", findings=[{"id": finding_id, "severity": severity}])
        self.exceptions = {scope: self.exception_for(scope) for scope in ("root", "canvas")}

    def exception_for(self, scope):
        receipt = self.receipts[f"dependency-{scope}"]
        finding = receipt["findings"][0]
        return {"receipt_sha256": gate.sha256(fixtures.encoded(receipt)),
                "finding_id": finding["id"], "severity": finding["severity"],
                "approved_at": "2026-11-17T20:00:00Z", "expires_at": "2026-11-18T20:00:00Z",
                "decision": "temporary-exception", "reason": "mitigation-verified",
                "controls": [fixtures.digest("mitigation-proof")],
                "closure_criteria_sha256": fixtures.digest("closure-criteria")}

    def check_with(self, entries):
        self.approvals["exceptions"] = entries
        # Rebuild all receipt, approval and authority hashes after every mutation.
        return self.validate(self.write_dossier())

    def test_each_scope_requires_its_own_approval_in_either_order(self):
        self.assertIs(self.check_with([]), False)
        for scope in ("root", "canvas"):
            with self.subTest(single=scope):
                self.assertIs(self.check_with([self.exceptions[scope]]), False)
        for order in (("root", "canvas"), ("canvas", "root")):
            with self.subTest(order=order):
                self.assertIs(self.check_with([self.exceptions[s] for s in order]), True)

    def test_duplicate_approval_is_invalid(self):
        for scope in ("root", "canvas"):
            with self.subTest(scope=scope), self.assertRaises(gate.Invalid):
                self.check_with([self.exceptions[scope], copy.deepcopy(self.exceptions[scope])])

    def test_swapped_severities_are_invalid(self):
        entries = copy.deepcopy([self.exceptions["root"], self.exceptions["canvas"]])
        entries[0]["severity"], entries[1]["severity"] = entries[1]["severity"], entries[0]["severity"]
        with self.assertRaises(gate.Invalid):
            self.check_with(entries)

    def test_duplicate_controls_are_invalid(self):
        for scope in ("root", "canvas"):
            with self.subTest(scope=scope):
                entry = copy.deepcopy(self.exceptions[scope])
                entry["controls"].append(entry["controls"][0])
                with self.assertRaises(gate.Invalid):
                    self.check_with([entry])

    def test_new_run_invalidates_only_its_old_approval(self):
        for scope, other in (("root", "canvas"), ("canvas", "root")):
            with self.subTest(replaced=scope):
                receipt = self.receipts[f"dependency-{scope}"]
                old_run = receipt["run_id"]
                receipt["run_id"] = fixtures.digest(f"fresh {scope} run")
                old = self.exceptions[scope]
                unaffected = self.exceptions[other]
                with self.assertRaises(gate.Invalid):
                    self.check_with([old, unaffected])
                self.assertIs(self.check_with([unaffected]), False)
                self.assertIs(self.check_with([unaffected, self.exception_for(scope)]), True)
                receipt["run_id"] = old_run


if __name__ == "__main__":
    unittest.main()
