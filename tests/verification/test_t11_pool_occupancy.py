"""Synthetic pool occupancy checks for GB-T11.02.02.T1."""

from itertools import permutations, product
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.verification.t11_pool_occupancy import (
    Capacity, Inventory, LeaseEvent, MAX_INTERVAL_MS, MAX_INVENTORY_LEASES,
    MAX_OBSERVATIONS, MAX_POOLS,
    evaluate_t11_pool_occupancy_v1 as evaluate,
)


def checkout(at, lease, generation="first", pool=0):
    return LeaseEvent(at, pool, generation, "checkout", lease)


def give_back(at, lease, generation="first", pool=0):
    return LeaseEvent(at, pool, generation, "return", lease)


def counts(result):
    return [(s["start_ms"], s["end_ms"], s["busy"], s["available"])
            for s in result["spans"]]


class PoolOccupancyTests(unittest.TestCase):
    def test_shrink_preserves_busy_leases_and_separates_excess_from_full(self):
        rows = [
            Inventory(10, 0, "first", ("a", "b")), Capacity(10, 0, "first", 3),
            checkout(12, "c"), Capacity(15, 0, "first", 1),
            give_back(17, "b"), give_back(19, "a"), give_back(21, "c"),
        ]
        result = evaluate(10, 25, rows[::-1])[0]
        self.assertEqual(counts(result), [
            (10, 12, 2, 1), (12, 15, 3, 0), (15, 17, 3, 0),
            (17, 19, 2, 0), (19, 21, 1, 0), (21, 25, 0, 1),
        ])
        self.assertEqual(result["peak_busy"], 3)
        self.assertEqual(result["at_capacity_ms"], 5)
        self.assertEqual(result["over_capacity_ms"], 4)
        self.assertEqual(result["over_capacity_observations"], 2)
        self.assertEqual(result["missing_ms"], 0)
        self.assertEqual(result["unresolved_at_cut"], 0)

    def test_immediate_reuse_and_resize_have_no_transient_peak(self):
        initial = [Inventory(0, 0, "first", ("a", "b")), Capacity(0, 0, "first", 2)]
        batch = [give_back(4, "a"), give_back(4, "b"), checkout(4, "b"),
                 Capacity(4, 0, "first", 1)]
        for order in permutations(batch):
            result = evaluate(0, 10, [*initial, *order])[0]
            self.assertEqual(counts(result), [(0, 4, 2, 0), (4, 10, 1, 0)])
            self.assertEqual(result["at_capacity_ms"], 10)
            self.assertEqual(result["peak_busy"], 2)
            self.assertEqual(result["over_capacity_observations"], 0)
            self.assertEqual(result["unmatched_returns"], 0)
            self.assertEqual(result["unresolved_at_cut"], 1)

    def test_zero_duration_lease_and_first_instant_changes(self):
        rows = [Inventory(0, 0, "first", ("a",)), Capacity(0, 0, "first", 1),
                give_back(0, "a"), checkout(3, "x"), give_back(3, "x")]
        result = evaluate(0, 8, rows)[0]
        self.assertEqual(counts(result), [(0, 8, 0, 1)])
        self.assertEqual(result["peak_busy"], 0)
        self.assertEqual(result["unmatched_returns"], 0)

    def test_restart_fences_old_returns_and_resets_capacity(self):
        rows = [
            Inventory(0, 0, "first", ("same",)), Capacity(0, 0, "first", 1),
            checkout(4, "same", "second"), Inventory(4, 0, "second", ()),
            give_back(5, "same"), Capacity(6, 0, "second", 1),
        ]
        result = evaluate(0, 10, rows)[0]
        self.assertEqual(counts(result), [(0, 4, 1, 0), (4, 6, 1, None), (6, 10, 1, 0)])
        self.assertEqual(result["missing_ms"], 2)
        self.assertEqual(result["at_capacity_ms"], 8)
        self.assertEqual(result["peak_busy"], 1)
        self.assertEqual(result["unresolved_at_restart"], 1)
        self.assertEqual(result["unmatched_returns"], 1)
        self.assertEqual(result["unresolved_at_cut"], 1)

    def test_restart_remains_visible_even_when_counts_are_unchanged(self):
        rows = [Inventory(0, 0, "first", ("a",)), Capacity(0, 0, "first", 1),
                Inventory(2, 0, "next", ("a",)), Capacity(2, 0, "next", 1)]
        self.assertEqual(counts(evaluate(0, 5, rows)[0]), [(0, 2, 1, 0), (2, 5, 1, 0)])

    def test_missing_inventory_is_not_an_idle_pool_or_an_unmatched_return(self):
        for initial in ([], [Inventory(0, 0, "first", None)]):
            rows = [*initial, Capacity(0, 0, "first", 2), give_back(1, "a"), checkout(2, "b")]
            result = evaluate(0, 10, rows)[0]
            self.assertEqual(counts(result), [(0, 10, None, None)])
            self.assertEqual(result["missing_ms"], 10)
            self.assertEqual(result["unmatched_returns"], 0)
            self.assertIsNone(result["peak_busy"])
            self.assertIsNone(result["unresolved_at_cut"])
            rows.extend([Inventory(5, 0, "next", ()), Capacity(5, 0, "next", 2)])
            recovered = evaluate(0, 10, rows)[0]
            self.assertEqual(counts(recovered), [(0, 5, None, None), (5, 10, 0, 2)])
            self.assertEqual(recovered["missing_ms"], 5)
            self.assertIsNone(recovered["unresolved_at_restart"])
            self.assertEqual(recovered["unresolved_at_cut"], 0)

    def test_late_and_missing_capacity_do_not_discard_known_leases(self):
        rows = [Inventory(0, 0, "first", ()), checkout(1, "a"), Capacity(3, 0, "first", 1),
                Capacity(6, 0, "first", None), Capacity(9, 0, "first", 2)]
        result = evaluate(0, 10, rows)[0]
        self.assertEqual(counts(result), [
            (0, 1, 0, None), (1, 3, 1, None), (3, 6, 1, 0),
            (6, 9, 1, None), (9, 10, 1, 1),
        ])
        self.assertEqual(result["peak_busy"], 1)
        self.assertEqual(result["missing_ms"], 6)
        self.assertEqual(result["at_capacity_ms"], 3)
        self.assertEqual(result["unresolved_at_cut"], 1)

    def test_same_lease_in_independent_pools_and_unmatched_returns(self):
        rows = [
            Inventory(0, 0, "first", ("x",)), Inventory(0, 1, "first", ()),
            Capacity(0, 0, "first", 1), Capacity(0, 1, "first", 2),
            give_back(1, "x", pool=1), checkout(2, "x", pool=1),
            give_back(3, "x"), give_back(3, "x"), give_back(4, "x"),
        ]
        results = evaluate(0, 10, rows)
        self.assertEqual(counts(results[0]), [(0, 3, 1, 0), (3, 10, 0, 1)])
        self.assertEqual(counts(results[1]), [(0, 2, 0, 2), (2, 10, 1, 1)])
        self.assertEqual([results[i]["unmatched_returns"] for i in (0, 1)], [2, 1])
        self.assertEqual([results[i]["unresolved_at_cut"] for i in (0, 1)], [0, 1])
        self.assertEqual(results, evaluate(0, 10, rows[::-1]))

    def test_short_traces_against_independent_millisecond_counts(self):
        # Two known lease intervals [0, stop) and [start, 5), with a resize.
        for stop, start, resize in product(range(5), repeat=3):
            rows = [Inventory(0, 0, "first", ("a",)), give_back(stop, "a"),
                    checkout(start, "b"), Capacity(resize, 0, "first", 1)]
            if resize:
                rows.append(Capacity(0, 0, "first", 2))
            result = evaluate(0, 5, rows)[0]
            busy = [int(t < stop) + int(t >= start) for t in range(5)]
            spare = [(2 if t < resize else 1) - busy[t] for t in range(5)]
            expanded = [(t, used, free) for left, right, used, free in counts(result)
                        for t in range(left, right)]
            self.assertEqual(expanded, [(t, busy[t], max(0, spare[t])) for t in range(5)])
            self.assertEqual(result["at_capacity_ms"], spare.count(0))
            self.assertEqual(result["over_capacity_ms"], spare.count(-1))
            self.assertEqual(result["peak_busy"], max(busy))
            self.assertEqual(result["unresolved_at_cut"], busy[-1])

    def test_unobserved_prefix_and_explicit_zero_capacity(self):
        rows = [Inventory(2, 0, "first", ("a",)), Capacity(2, 0, "first", 0)]
        result = evaluate(0, 10, rows)[0]
        self.assertEqual(counts(result), [(0, 2, None, None), (2, 10, 1, 0)])
        self.assertEqual(result["missing_ms"], 2)
        self.assertEqual(result["over_capacity_ms"], 8)
        self.assertIsNone(result["peak_busy"])

    def test_input_and_output_bounds_across_restarts_and_simultaneous_rows(self):
        rows = [Inventory(0, 0, "first", ()), Capacity(0, 0, "first", 1)]
        rows += [checkout(1, str(i)) for i in range(MAX_OBSERVATIONS - 2)]
        result = evaluate(0, 2, rows)[0]
        self.assertEqual(result["peak_busy"], MAX_OBSERVATIONS - 2)
        self.assertEqual(result["over_capacity_observations"], 1)
        self.assertEqual(len(result["spans"]), 2)
        with self.assertRaises(ValueError):
            evaluate(0, 2, [*rows, checkout(1, "extra")])

        leases = tuple(map(str, range(MAX_INVENTORY_LEASES // 2 + 1)))
        with self.assertRaises(ValueError):
            evaluate(0, 2, [Inventory(0, 0, "first", leases), Inventory(1, 0, "next", leases)])

    def test_no_identifiers_or_input_aliases_in_results_or_errors(self):
        rows = [Inventory(0, 0, "private-run", ("private-old",)),
                checkout(2, "private-new", "private-run")]
        result = evaluate(0, 5, rows)
        self.assertNotIn("private", repr(result))
        result[0]["spans"][0]["busy"] = 99
        self.assertEqual(evaluate(0, 5, rows)[0]["spans"][0]["busy"], 1)
        with self.assertRaises(ValueError) as caught:
            evaluate(0, 5, [*rows, checkout(3, "private-new", "private-run")])
        self.assertNotIn("private", str(caught.exception))

    def test_ambiguous_or_malformed_input_is_rejected(self):
        initial = Inventory(0, 0, "first", ("a",))
        batches = [
            [Inventory(0, 0, "first", ("a", "a"))], [initial, initial],
            [initial, Inventory(1, 0, "first", ())], [initial, checkout(1, "a")],
            [initial, checkout(1, "b"), checkout(1, "b")],
            [initial, checkout(2, "a", "other")],
            [Capacity(0, 0, "first", 1), Capacity(0, 0, "first", 2)],
            [Capacity(0, 0, "first", True)], [Capacity(0, 0, "first", -1)],
            [Capacity(0, MAX_POOLS, "first", 1)], [checkout(0, " ", "first")],
            [checkout(0, "x" * 129)], [checkout(1, "a", "")], [checkout(10, "a")],
            [checkout(False, "a")], [LeaseEvent(1, 0, "first", "other", "a")],
            [initial] * (MAX_OBSERVATIONS + 1), [None],
        ]
        for i, rows in enumerate(batches):
            with self.subTest(batch=i), self.assertRaises(ValueError):
                evaluate(0, 10, rows)
        for start, end in ((0, 0), (-1, 5), (0, MAX_INTERVAL_MS + 1), (False, 3)):
            with self.subTest(window=(start, end)), self.assertRaises(ValueError):
                evaluate(start, end, [initial])


if __name__ == "__main__":
    unittest.main()
