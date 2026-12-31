"""Synthetic interval accounting tests for per-operation durable edit time."""

import unittest

from scripts.verification.t11_wait_breakdown import (
    Operation,
    Span,
    summarize_operation,
    summarize_operations,
)


def op(spans, *, ingress=0, receipt=20, clock="monotonic-A", ref="edit-1"):
    return Operation(ref, ingress, receipt, clock, tuple(spans))


class WaitBreakdownTests(unittest.TestCase):
    def test_adjacent_spans_are_exclusive_and_unattributed_reconciles(self):
        result = summarize_operation(op([
            Span("database_queue", 2, 5, "monotonic-A"),
            Span("transaction", 5, 11, "monotonic-A"),
            Span("storage", 11, 15, "monotonic-A"),
        ]))
        self.assertEqual(result["exclusive_ns"], {
            "database_queue": 3, "other": 0, "storage": 4, "transaction": 6
        })
        self.assertEqual(result["concurrent_ns"], 0)
        self.assertEqual(result["unattributed_ns"], 7)
        self.assertEqual(sum(result["exclusive_ns"].values()) + result["concurrent_ns"]
                         + result["unattributed_ns"], result["elapsed_ns"])

    def test_nested_spans_count_overlap_once_as_concurrent(self):
        result = summarize_operation(op([
            Span("transaction", 2, 16, "monotonic-A"),
            Span("storage", 5, 9, "monotonic-A"),
        ]))
        self.assertEqual(result["exclusive_ns"]["transaction"], 10)
        self.assertEqual(result["exclusive_ns"]["storage"], 0)
        self.assertEqual(result["concurrent_ns"], 4)
        self.assertEqual(result["unattributed_ns"], 6)

    def test_overlapping_and_coincident_spans_do_not_double_count(self):
        result = summarize_operation(op([
            Span("database_queue", 4, 12, "monotonic-A"),
            Span("other", 4, 12, "monotonic-A"),
            Span("storage", 7, 14, "monotonic-A"),
        ]))
        self.assertEqual(result["concurrent_ns"], 8)
        self.assertEqual(result["exclusive_ns"]["storage"], 2)
        self.assertEqual(result["unattributed_ns"], 10)
        self.assertEqual(sum(result["exclusive_ns"].values()) + result["concurrent_ns"]
                         + result["unattributed_ns"], 20)

    def test_multiple_concurrent_edits_keep_independent_timelines(self):
        result = summarize_operations([
            op([Span("transaction", 2, 8, "monotonic-A")], ref="edit-a"),
            op([Span("storage", 3, 13, "monotonic-A")], ref="edit-b"),
            op([Span("other", 4, 14, "monotonic-B")], clock="monotonic-B", ref="edit-c"),
        ])
        self.assertEqual([row["operation_ref"] for row in result["operations"]],
                         ["edit-a", "edit-b", "edit-c"])
        self.assertEqual(result["totals"]["elapsed_ns"], 60)
        self.assertEqual(result["totals"]["exclusive_ns"]["transaction"], 6)
        self.assertEqual(result["totals"]["exclusive_ns"]["storage"], 10)
        self.assertEqual(result["totals"]["exclusive_ns"]["other"], 10)

    def test_zero_duration_and_empty_spans(self):
        result = summarize_operation(op([
            Span("transaction", 5, 5, "monotonic-A"),
        ], ingress=5, receipt=5))
        self.assertEqual(result["elapsed_ns"], 0)
        self.assertEqual(result["concurrent_ns"], 0)
        self.assertEqual(result["unattributed_ns"], 0)
        empty = summarize_operation(op([]))
        self.assertEqual(empty["unattributed_ns"], 20)

    def test_missing_receipt_and_span_endpoint_are_flagged(self):
        result = summarize_operation(op([
            Span("storage", 3, None, "monotonic-A"),
            Span("transaction", 4, 9, "monotonic-A"),
        ], receipt=None))
        self.assertIsNone(result["elapsed_ns"])
        self.assertIn("missing_receipt", result["flags"])
        self.assertIn("missing_span_endpoint", result["flags"])
        self.assertIsNone(result["unattributed_ns"])
        self.assertIsNone(summarize_operations([op([], receipt=None)])
                          ["totals"]["elapsed_ns"])

    def test_missing_ingress_is_flagged(self):
        result = summarize_operation(op([], ingress=None))
        self.assertEqual(result["flags"], ["missing_ingress"])
        self.assertIsNone(result["elapsed_ns"])

    def test_inconsistent_clock_source_is_flagged_and_excluded(self):
        result = summarize_operation(op([
            Span("transaction", 2, 12, "wall-clock"),
            Span("storage", 4, 8, "monotonic-A"),
        ]))
        self.assertIn("inconsistent_clock_source", result["flags"])
        self.assertEqual(result["exclusive_ns"]["transaction"], 0)
        self.assertEqual(result["exclusive_ns"]["storage"], 4)
        self.assertEqual(result["unattributed_ns"], 16)

    def test_invalid_intervals_and_categories_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "precedes"):
            summarize_operation(op([Span("storage", 5, 4, "monotonic-A")]))
        with self.assertRaisesRegex(ValueError, "unsupported span category"):
            summarize_operation(op([Span("sql", 1, 2, "monotonic-A")]))
        with self.assertRaisesRegex(ValueError, "outside"):
            summarize_operation(op([Span("storage", 1, 21, "monotonic-A")]))


if __name__ == "__main__":
    unittest.main()
