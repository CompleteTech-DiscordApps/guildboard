import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/verification/t2_audit_changes.py"


def uid(number):
    return f"00000000-0000-4000-8000-{number:012d}"


def event(number, *, board=2, action="grant", outcome="accepted", reason="completed",
          actor=1, generation="7", correlation=None):
    value = {
        "version": 1,
        "eventId": uid(1000 + number),
        "occurredAt": "2026-12-30T12:00:00.000Z",
        "actorKind": "user",
        "actorRef": uid(actor),
        "scope": {"kind": "board", "guildRef": uid(3), "boardRef": uid(board)},
        "action": action,
        "outcome": outcome,
        "reason": reason,
        "correlationId": uid(correlation if correlation is not None else 100 + number),
    }
    if generation is not None:
        value["policyGeneration"] = generation
    return value


def fixture(changes=(), observed=(), complete=True):
    expected = []
    for index, (record, durable) in enumerate(changes, 1):
        expected.append({**copy.deepcopy(record), "durable": durable})
    return {"windowComplete": complete, "changes": expected, "observed": copy.deepcopy(list(observed))}


def run(data):
    return subprocess.run([sys.executable, str(SCRIPT)], input=json.dumps(data), text=True,
                          capture_output=True, timeout=3)


class AuditChangeVerifierTests(unittest.TestCase):
    def test_reordered_events_and_repeated_actions_on_different_boards(self):
        first, second = event(1, board=10), event(2, board=11, correlation=202)
        result = run(fixture([(first, True), (second, True)], [second, first]))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["status"], "matched")

    def test_all_moderation_actions_and_scopes_match(self):
        records = [
            event(11, action="grant", board=11, correlation=111),
            event(12, action="revoke", board=12, correlation=112),
            event(13, action="lock", board=13, correlation=113),
            event(14, action="unlock", board=14, correlation=114),
            event(15, action="restriction", board=15, correlation=115),
            {**event(16, action="role-mapping", correlation=116),
             "scope": {"kind": "guild", "guildRef": uid(3)}},
        ]
        result = run(fixture([(record, True) for record in records], reversed(records)))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["status"], "matched")

    def test_single_durable_change_after_retry_has_one_attribution(self):
        committed, observed = event(3, correlation=303), event(30, correlation=303)
        result = run(fixture([(committed, True)], [observed]))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["counts"]["duplicate_attribution"], 0)

    def test_accepted_record_for_rolled_back_transition_is_reported(self):
        transition = event(4, correlation=404)
        result = run(fixture([(transition, False)], [transition]))
        self.assertEqual(result.returncode, 1)
        report = json.loads(result.stdout)
        self.assertEqual(report["counts"]["rolled_back_success"], 1)
        self.assertNotIn(transition["eventId"], result.stdout)

    def test_duplicate_event_attribution_is_reported(self):
        transition = event(5, correlation=505)
        duplicate = {**transition, "eventId": uid(1005)}
        result = run(fixture([(transition, True)], [transition, duplicate]))
        report = json.loads(result.stdout)
        self.assertEqual(report["counts"]["duplicate_attribution"], 1)

    def test_field_mismatches_are_categorized_without_record_data(self):
        expected = event(6, correlation=606)
        observed = {**expected, "actorRef": uid(9), "scope": {"kind": "board", "guildRef": uid(8), "boardRef": uid(8)},
                    "policyGeneration": "8", "action": "revoke"}
        result = run(fixture([(expected, True)], [observed]))
        report = json.loads(result.stdout)
        self.assertEqual(report["counts"]["actor_mismatch"], 1)
        self.assertEqual(report["counts"]["scope_mismatch"], 1)
        self.assertEqual(report["counts"]["generation_mismatch"], 1)
        self.assertEqual(report["counts"]["action_mismatch"], 1)
        self.assertNotIn(uid(9), result.stdout)

    def test_denial_is_permitted_but_does_not_count_as_accepted_change(self):
        denial = event(7, outcome="denied", reason="forbidden", generation=None, correlation=707)
        result = run(fixture([], [denial]))
        report = json.loads(result.stdout)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(report["status"], "matched")
        self.assertEqual(report["counts"]["permitted_denial"], 1)

    def test_incomplete_window_does_not_claim_missing_entry(self):
        transition = event(8, correlation=808)
        result = run(fixture([(transition, True)], [], complete=False))
        report = json.loads(result.stdout)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(report["status"], "incomplete")
        self.assertEqual(report["counts"]["missing"], 0)

    def test_missing_entry_in_complete_window(self):
        result = run(fixture([(event(9, correlation=909), True)], []))
        self.assertEqual(json.loads(result.stdout)["counts"]["missing"], 1)

    def test_invalid_input_and_duplicate_json_keys_are_not_echoed(self):
        raw = '{"windowComplete":true,"windowComplete":false,"changes":[],"observed":[]}'
        result = subprocess.run([sys.executable, str(SCRIPT)], input=raw, text=True,
                                capture_output=True, timeout=3)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, '{"status":"invalid_input"}\n')


if __name__ == "__main__":
    unittest.main()
