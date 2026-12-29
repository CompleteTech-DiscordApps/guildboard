"""Synthetic receipt correlation cases for the T8 durable handoff boundary."""

import copy
import re
import unittest


MAX_COUNTER = "18446744073709551615"
RECEIPT_FIELDS = frozenset(
    {
        "version",
        "operationId",
        "boardId",
        "lineageId",
        "revision",
        "policyGeneration",
        "outcome",
    }
)
UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z")
COUNTER_RE = re.compile(r"(?:0|[1-9][0-9]{0,19})\Z")


def _valid_counter(value):
    return (
        isinstance(value, str)
        and COUNTER_RE.fullmatch(value) is not None
        and (len(value) < len(MAX_COUNTER) or value <= MAX_COUNTER)
    )


def _valid_receipt(receipt):
    if not isinstance(receipt, dict) or set(receipt) != RECEIPT_FIELDS:
        return False
    if type(receipt["version"]) is not int or receipt["version"] != 1:
        return False
    if receipt["outcome"] != "accepted":
        return False
    if any(
        not isinstance(receipt[field], str) or UUID_RE.fullmatch(receipt[field]) is None
        for field in ("operationId", "boardId", "lineageId")
    ):
        return False
    return _valid_counter(receipt["revision"]) and _valid_counter(
        receipt["policyGeneration"]
    )


def receipt_matches_pending(receipt, pending):
    """Return whether a closed durable ReceiptV1 identifies this pending operation."""
    return (
        _valid_receipt(receipt)
        and isinstance(pending, dict)
        and all(
            receipt[field] == pending.get(field)
            for field in ("operationId", "boardId", "lineageId")
        )
    )


def _receipt(operation_id, board_id, lineage_id, **changes):
    value = {
        "version": 1,
        "operationId": operation_id,
        "boardId": board_id,
        "lineageId": lineage_id,
        "revision": "18446744073709551615",
        "policyGeneration": "0",
        "outcome": "accepted",
    }
    value.update(changes)
    return value


class HandoffReceiptTests(unittest.TestCase):
    def setUp(self):
        self.operation_id = "a0000000-0000-4000-8000-00000000000a"
        self.board_id = "20000000-0000-4000-8000-000000000002"
        self.lineage_a = "30000000-0000-4000-8000-000000000003"
        self.lineage_b = "40000000-0000-4000-8000-000000000004"
        self.pending_a = {
            "operationId": self.operation_id,
            "boardId": self.board_id,
            "lineageId": self.lineage_a,
            "handoffLabel": "synthetic-handoff-a",
            "state": "pending",
        }
        self.pending_b = {
            "operationId": self.operation_id,
            "boardId": self.board_id,
            "lineageId": self.lineage_b,
            "handoffLabel": "synthetic-handoff-b",
            "state": "pending",
        }

    def test_interleaved_receipts_settle_only_the_matching_pending_lineage(self):
        pending = [copy.deepcopy(self.pending_a), copy.deepcopy(self.pending_b)]
        receipt_b = _receipt(self.operation_id, self.board_id, self.lineage_b, revision="9")
        receipt_a = _receipt(self.operation_id, self.board_id, self.lineage_a, revision="8")

        self.assertEqual(
            [record["state"] for record in pending], ["pending", "pending"]
        )
        self.assertTrue(receipt_matches_pending(receipt_b, pending[1]))
        self.assertFalse(receipt_matches_pending(receipt_b, pending[0]))
        self.assertEqual(pending[0]["state"], "pending")
        self.assertTrue(receipt_matches_pending(receipt_a, pending[0]))
        self.assertFalse(receipt_matches_pending(receipt_a, pending[1]))
        self.assertEqual([record["state"] for record in pending], ["pending", "pending"])

    def test_operation_only_matcher_would_wrongly_settle_a_different_lineage(self):
        receipt_for_b = _receipt(self.operation_id, self.board_id, self.lineage_b)

        self.assertEqual(receipt_for_b["operationId"], self.pending_a["operationId"])
        self.assertTrue(receipt_matches_pending(receipt_for_b, self.pending_b))
        self.assertFalse(receipt_matches_pending(receipt_for_b, self.pending_a))

    def test_each_identity_field_must_match_independently(self):
        base = _receipt(self.operation_id, self.board_id, self.lineage_a)
        original = copy.deepcopy(self.pending_a)
        alternatives = {
            "operationId": "50000000-0000-4000-8000-000000000005",
            "boardId": "60000000-0000-4000-8000-000000000006",
            "lineageId": "70000000-0000-4000-8000-000000000007",
        }
        for field, different_uuid in alternatives.items():
            with self.subTest(field=field):
                changed = dict(base, **{field: different_uuid})
                self.assertFalse(receipt_matches_pending(changed, self.pending_a))
                self.assertEqual(self.pending_a, original)
                self.assertEqual(self.pending_a["state"], "pending")

    def test_handoff_label_stays_outside_the_wire_receipt(self):
        receipt = _receipt(self.operation_id, self.board_id, self.lineage_a)

        self.assertIn("handoffLabel", self.pending_a)
        self.assertNotIn("handoffLabel", receipt)
        self.assertEqual(set(receipt), RECEIPT_FIELDS)

    def test_receipt_requires_exact_closed_fields(self):
        valid = _receipt(self.operation_id, self.board_id, self.lineage_a)

        self.assertTrue(receipt_matches_pending(valid, self.pending_a))
        missing = dict(valid)
        del missing["lineageId"]
        extra = dict(valid, handoffLabel="synthetic-handoff-a")
        self.assertFalse(receipt_matches_pending(missing, self.pending_a))
        self.assertFalse(receipt_matches_pending(extra, self.pending_a))

    def test_version_is_exact_integer_one_and_boolean_is_rejected(self):
        valid = _receipt(self.operation_id, self.board_id, self.lineage_a)

        for version in (True, False, 1.0, "1", 2, 0):
            with self.subTest(version=version):
                self.assertFalse(
                    receipt_matches_pending(dict(valid, version=version), self.pending_a)
                )

    def test_outcome_must_be_accepted(self):
        valid = _receipt(self.operation_id, self.board_id, self.lineage_a)

        for outcome in ("rejected", "pending", "ACCEPTED", None):
            with self.subTest(outcome=outcome):
                self.assertFalse(
                    receipt_matches_pending(dict(valid, outcome=outcome), self.pending_a)
                )

    def test_uuid_values_must_have_lowercase_canonical_shape(self):
        valid = _receipt(self.operation_id, self.board_id, self.lineage_a)

        for field, value in (
            ("operationId", self.operation_id.upper()),
            ("boardId", "20000000-0000-4000-8000-00000000000g"),
            ("lineageId", "4000000-0000-4000-8000-000000000004"),
        ):
            with self.subTest(field=field):
                self.assertFalse(
                    receipt_matches_pending(dict(valid, **{field: value}), self.pending_a)
                )

    def test_canonical_unsigned_decimal_counter_bounds(self):
        valid = _receipt(self.operation_id, self.board_id, self.lineage_a)

        for field in ("revision", "policyGeneration"):
            for value in ("0", "1", "9999999999999999999", MAX_COUNTER):
                with self.subTest(field=field, value=value):
                    self.assertTrue(
                        receipt_matches_pending(
                            dict(valid, **{field: value}), self.pending_a
                        )
                    )
            for value in (
                "",
                "00",
                "01",
                "+1",
                "-1",
                "1.0",
                "1e2",
                "18446744073709551616",
                "99999999999999999999",
            ):
                with self.subTest(field=field, value=value):
                    self.assertFalse(
                        receipt_matches_pending(
                            dict(valid, **{field: value}), self.pending_a
                        )
                    )

    def test_matching_durable_receipt_does_not_claim_delivery_or_asset_availability(self):
        receipt = _receipt(self.operation_id, self.board_id, self.lineage_a)

        self.assertTrue(receipt_matches_pending(receipt, self.pending_a))
        self.assertNotIn("delivered", receipt)
        self.assertNotIn("assetAvailable", receipt)


if __name__ == "__main__":
    unittest.main()
