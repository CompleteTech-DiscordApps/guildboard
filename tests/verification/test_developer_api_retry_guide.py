"""Check the offline examples against the v1 contracts without running a service."""

import hashlib
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-api-retry-guide.md"
TABLE = ROOT / "research-fixtures/t8-route-envelope/rejection-envelope-consistency.test.mjs"
CONTRACTS = ROOT / "packages/contracts/src/index.ts"
UUID = r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\Z"
SEMANTICS = ("version", "kind", "payload", "lineageId", "baseRevision", "expectedPolicyGeneration")


def unique_object(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate JSON field in guide")
    return result


def operation_key(attempt):
    verified, command = attempt["verified"], attempt["command"]
    return (verified["guildId"], command["boardId"], command["lineageId"],
            verified["actorUserId"], command["operationId"])


def semantic_digest(command):
    # ADR 0200 §4. The fixture has only ASCII strings and integer version 1.
    fields = {key: command[key] for key in SEMANTICS}
    canonical = json.dumps(fields, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode("utf-8")).digest()


def documented_errors():
    # Extract the literal rows without executing the JavaScript fixture.
    source = TABLE.read_text(encoding="utf-8")
    table = source.split("const documentedErrors = [", 1)[1].split("];", 1)[0]
    errors = {}
    for row in table.strip().splitlines():
        code, status, retryable = json.loads(row.rstrip(","))
        if code in errors:
            raise ValueError(f"Repeated error code {code}")
        errors[code] = (status, retryable)
    return errors


class DeveloperApiRetryGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        text = GUIDE.read_text(encoding="utf-8")
        blocks = re.findall(r"^```json\n(.*?)^```$", text, re.MULTILINE | re.DOTALL)
        cls.first, cls.retry, cls.receipt, cls.failures = [
            json.loads(block, object_pairs_hook=unique_object) for block in blocks
        ]

    def assert_state(self, example, *, saved=False, keep_retry=True):
        self.assertIs(example["saved"], saved)
        self.assertIs(example["keepRetry"], keep_retry)

    def assert_v1(self, message):
        self.assertIs(type(message["version"]), int)
        self.assertEqual(message["version"], 1)

    def test_timeout_and_authorized_socket_retry(self):
        self.assertEqual((self.first["transport"], self.first["observation"]), ("HTTP", "timeout"))
        self.assertEqual((self.retry["transport"], self.retry["observation"]), ("WSS", "pending"))
        self.assertIs(self.retry["read"], True)
        self.assertIs(self.retry["write"], False)
        for attempt in (self.first, self.retry):
            self.assert_state(attempt)
            self.assertEqual(set(attempt["verified"]), {"guildId", "actorUserId"})
            for value in attempt["verified"].values():
                self.assertRegex(value, r"^[1-9][0-9]{0,19}\Z")
            command = attempt["command"]
            self.assertEqual(set(command), set(SEMANTICS) | {"operationId", "boardId", "requestId"})
            for key in ("requestId", "operationId", "boardId", "lineageId"):
                self.assertRegex(command[key], UUID)
            self.assert_v1(command)
            self.assertEqual(command["kind"], "fixture.set-label")
            self.assertEqual(set(command["payload"]), {"label"})
            self.assertRegex(command["payload"]["label"], r"^[ -~]{1,64}\Z")
            for field in ("baseRevision", "expectedPolicyGeneration"):
                self.assertRegex(command[field], r"^(0|[1-9][0-9]{0,19})\Z")
                self.assertLess(int(command[field]), 2**64)

    def test_retry_preserves_scope_and_intent(self):
        first, retry = self.first["command"], self.retry["command"]
        self.assertNotEqual(first["requestId"], retry["requestId"])
        self.assertEqual(operation_key(self.first), operation_key(self.retry))
        self.assertEqual(semantic_digest(first), semantic_digest(retry))
        retained = self.failures["conflict"]["retainedPayload"]
        self.assertEqual(set(retained), {"label"})
        self.assertRegex(retained["label"], r"^[ -~]{1,64}\Z")
        self.assertNotEqual(semantic_digest(first), semantic_digest({**retry, "payload": retained}))

    def test_only_the_matching_active_receipt_saves(self):
        original = self.first["command"]
        reply = self.receipt["reply"]
        self.assertIs(self.receipt["readAtRelease"], True)
        self.assert_v1(reply)
        # This isolated example has one committed edit and no intervening write.
        self.assertEqual(reply, {
            "version": 1, "outcome": "accepted",
            "operationId": original["operationId"], "boardId": original["boardId"],
            "lineageId": original["lineageId"],
            "revision": str(int(original["baseRevision"]) + 1),
            "policyGeneration": original["expectedPolicyGeneration"],
        })
        self.assertEqual(set(self.receipt), {"readAtRelease", "reply", "current", "historical"})
        for name in ("current", "historical"):
            with self.subTest(case=name):
                case = self.receipt[name]
                self.assertRegex(case["activeLineageId"], UUID)
                active = reply["lineageId"] == case["activeLineageId"]
                self.assertEqual(active, name == "current")
                self.assert_state(case, saved=active, keep_retry=False)

    def test_error_table_matches_shared_statuses(self):
        source = CONTRACTS.read_text(encoding="utf-8")
        mapping = source.split("export const ERROR_HTTP_STATUS_V1:", 1)[1].split("};", 1)[0]
        statuses = re.findall(r"^\s*([A-Z_]+):\s*(\d+),", mapping, re.MULTILINE)
        self.assertEqual(
            {code: int(status) for code, status in statuses},
            {code: status for code, (status, _) in documented_errors().items()},
        )

    def test_rejections_match_documented_errors_and_never_settle_the_timeout(self):
        documented = documented_errors()
        self.assertIs(self.failures["denied"]["readAtRelease"], False)
        self.assertIs(self.failures["conflict"]["readAtRelease"], True)
        expected = {
            "denied": "NOT_FOUND",
            "conflict": "IDEMPOTENCY_CONFLICT",
            "throttled": "RATE_LIMITED",
            "unavailable": "DEPENDENCY_UNAVAILABLE",
        }
        self.assertEqual(self.failures.keys(), expected.keys())
        ids = {self.first["command"]["requestId"], self.retry["command"]["requestId"]}
        for name, code in expected.items():
            with self.subTest(case=name):
                case = self.failures[name]
                self.assert_state(case)
                status, retryable = documented[code]
                self.assertEqual(case["httpEquivalent"], status)
                reply = case["reply"]
                self.assertEqual(set(reply), {"version", "requestId", "error"})
                self.assert_v1(reply)
                self.assertRegex(reply["requestId"], UUID)
                self.assertNotIn(reply["requestId"], ids)
                ids.add(reply["requestId"])
                error = reply["error"]
                self.assertEqual(error["code"], code)
                self.assertIs(error["retryable"], retryable)
                self.assertIs(retryable, code in {"RATE_LIMITED", "DEPENDENCY_UNAVAILABLE"})
                if "retryAfterMs" in error:
                    self.assertEqual(code, "RATE_LIMITED")
                    self.assertIs(type(error["retryAfterMs"]), int)
                    self.assertTrue(0 < error["retryAfterMs"] < 2**53)
                self.assertEqual(set(error) - {"retryAfterMs"}, {"code", "retryable"})


if __name__ == "__main__":
    unittest.main()
