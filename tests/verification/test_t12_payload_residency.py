"""Focused synthetic payload residency accounting tests for GB-T12.04.01.T1."""

import json
import unittest
from dataclasses import replace

from scripts.verification.t12_offered_schedule import Offer
from scripts.verification.t12_payload_residency import (
    AttemptInterval,
    measure_payload_residency,
)


def offer(sequence, payload_bytes=10, operation="modify", *, guild=0, board=0, editor=0):
    return Offer(0, guild, board, editor, sequence, operation, payload_bytes)


def attempt(command, number=1, started=0, completed=None):
    return AttemptInterval(
        command.guild_index,
        command.board_index,
        command.editor_index,
        command.sequence,
        number,
        started,
        completed,
    )


class PayloadResidencyTests(unittest.TestCase):
    def test_equal_command_counts_can_have_different_byte_peaks(self):
        small = [offer(0, 10), offer(1, 10)]
        large = [offer(0, 10), offer(1, 100)]
        intervals = [attempt(item, started=1, completed=5) for item in small]
        small_result = measure_payload_residency(small, intervals, drain_at_ns=10)
        large_result = measure_payload_residency(
            large, [attempt(item, started=1, completed=5) for item in large], drain_at_ns=10
        )
        self.assertEqual(len(small), len(large))
        self.assertEqual(small_result.combined.peak_bytes, 20)
        self.assertEqual(large_result.combined.peak_bytes, 110)
        self.assertEqual(small_result.combined.byte_time_bytes_ns, 80)
        self.assertEqual(large_result.combined.byte_time_bytes_ns, 440)

    def test_retry_attempts_count_as_independent_concurrent_residency(self):
        command = offer(3, 64)
        result = measure_payload_residency(
            [command],
            [attempt(command, 1, 2, 8), attempt(command, 2, 4, 9)],
            drain_at_ns=10,
        )
        self.assertEqual(result.combined.peak_bytes, 128)
        self.assertEqual(result.combined.byte_time_bytes_ns, 704)
        self.assertEqual(result.combined.remaining_bytes_at_drain, 0)

    def test_simultaneous_release_and_start_has_no_transient_peak(self):
        first, second = offer(0, 40), offer(1, 70)
        result = measure_payload_residency(
            [first, second],
            [attempt(first, started=0, completed=5), attempt(second, started=5, completed=8)],
            drain_at_ns=10,
        )
        self.assertEqual(result.combined.peak_bytes, 70)
        self.assertEqual(result.combined.byte_time_bytes_ns, 410)
        self.assertEqual(result.combined.remaining_bytes_at_drain, 0)

    def test_missing_and_post_drain_completions_remain_at_drain(self):
        first, second, third = offer(0, 11), offer(1, 13), offer(2, 17)
        result = measure_payload_residency(
            [first, second, third],
            [attempt(first, started=2), attempt(second, started=4, completed=20),
             attempt(third, started=6, completed=10)],
            drain_at_ns=10,
        )
        self.assertEqual(result.combined.remaining_bytes_at_drain, 24)
        self.assertEqual(result.combined.byte_time_bytes_ns, 11 * 8 + 13 * 6 + 17 * 4)

    def test_operation_breakdown_and_combined_run(self):
        modify, delete = offer(0, 12, "modify"), offer(1, 30, "delete")
        result = measure_payload_residency(
            [modify, delete],
            [attempt(modify, started=1, completed=5), attempt(delete, started=3)],
            drain_at_ns=7,
        )
        self.assertEqual(result.by_operation["modify"].peak_bytes, 12)
        self.assertEqual(result.by_operation["modify"].byte_time_bytes_ns, 48)
        self.assertEqual(result.by_operation["delete"].remaining_bytes_at_drain, 30)
        self.assertEqual(result.combined.peak_bytes, 42)
        self.assertEqual(result.combined.remaining_bytes_at_drain, 30)

    def test_attempt_starting_at_drain_is_counted_as_remaining_and_peak(self):
        command = offer(0, 23)
        result = measure_payload_residency(
            [command], [attempt(command, started=10)], drain_at_ns=10
        )
        self.assertEqual(result.combined.peak_bytes, 23)
        self.assertEqual(result.combined.byte_time_bytes_ns, 0)
        self.assertEqual(result.combined.remaining_bytes_at_drain, 23)

    def test_incomplete_attempts_at_drain_are_inclusive_peak(self):
        first, second = offer(0, 10), offer(1, 5)
        result = measure_payload_residency(
            [first, second],
            [attempt(first, started=2), attempt(second, started=10)],
            drain_at_ns=10,
        )
        self.assertEqual(result.combined.peak_bytes, 15)
        self.assertEqual(result.combined.byte_time_bytes_ns, 80)
        self.assertEqual(result.combined.remaining_bytes_at_drain, 15)
        self.assertEqual(result.by_operation["modify"].peak_bytes, 15)

    def test_input_permutations_produce_identical_json_ready_output(self):
        commands = [offer(0, 11, "modify"), offer(1, 19, "create"), offer(2, 7, "modify")]
        intervals = [attempt(commands[0], 1, 1, 6), attempt(commands[1], 1, 2),
                     attempt(commands[2], 2, 3, 8)]
        forward = measure_payload_residency(commands, intervals, drain_at_ns=9).as_dict()
        reverse = measure_payload_residency(
            reversed(commands), reversed(intervals), drain_at_ns=9
        ).as_dict()
        self.assertEqual(forward, reverse)
        self.assertEqual(json.dumps(forward, sort_keys=True), json.dumps(reverse, sort_keys=True))
        self.assertEqual(forward["evidence_class"], "fixture")

    def test_scoped_identity_prevents_cross_editor_join(self):
        command = offer(2, 50, editor=1)
        foreign = replace(attempt(command), editor_index=2)
        with self.assertRaisesRegex(ValueError, "no scoped offer"):
            measure_payload_residency([command], [foreign], drain_at_ns=5)

    def test_duplicate_offer_and_duplicate_attempt_identity_are_rejected(self):
        command = offer(0)
        with self.assertRaisesRegex(ValueError, "duplicate scoped offer"):
            measure_payload_residency([command, command], [], drain_at_ns=4)
        repeated = attempt(command, 2, started=1)
        with self.assertRaisesRegex(ValueError, "duplicate scoped attempt"):
            measure_payload_residency([command], [repeated, repeated], drain_at_ns=4)

    def test_invalid_records_and_time_order_are_rejected(self):
        command = offer(0)
        invalid_attempts = [
            object(),
            replace(attempt(command), attempt=True),
            replace(attempt(command), started_at_ns=-1),
            replace(attempt(command), completed_at_ns=-1),
            replace(attempt(command, started=4), completed_at_ns=3),
            replace(attempt(command), started_at_ns=5),
        ]
        for item in invalid_attempts:
            with self.subTest(item=item), self.assertRaises(ValueError):
                measure_payload_residency([command], [item], drain_at_ns=4)
        with self.assertRaisesRegex(ValueError, "invalid offer"):
            measure_payload_residency([replace(command, payload_bytes=True)], [], drain_at_ns=4)
        with self.assertRaisesRegex(ValueError, "invalid offer"):
            measure_payload_residency([replace(command, deadline_ns=-1)], [], drain_at_ns=4)
        for drain in (True, -1, 2.5):
            with self.subTest(drain=drain), self.assertRaisesRegex(ValueError, "drain_at_ns"):
                measure_payload_residency([], [], drain_at_ns=drain)

    def test_offered_operation_without_started_attempt_has_zero_residency(self):
        result = measure_payload_residency([offer(0, 90, "compound")], [], drain_at_ns=5)
        self.assertEqual(result.by_operation["compound"].peak_bytes, 0)
        self.assertEqual(result.by_operation["compound"].byte_time_bytes_ns, 0)
        self.assertEqual(result.by_operation["compound"].remaining_bytes_at_drain, 0)

    def test_diagnostics_do_not_include_payload_or_attempt_contents(self):
        command = offer(0, 987654, "sensitive-payload-label")
        with self.assertRaisesRegex(ValueError, "duplicate scoped offer") as caught:
            measure_payload_residency([command, command], [], drain_at_ns=4)
        self.assertNotIn("987654", str(caught.exception))
        self.assertNotIn("sensitive-payload-label", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
