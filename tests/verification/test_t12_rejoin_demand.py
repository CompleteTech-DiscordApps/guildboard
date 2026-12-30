"""Focused tests for the synthetic reconnect burst demand arithmetic."""

import unittest

from scripts.verification.t12_rejoin_demand import calculate_demand


POPULATIONS = [
    {"guild": "guild-a", "board": "shared-label", "clients": 3},
    {"guild": "guild-b", "board": "shared-label", "clients": 2},
]


def client(guild, client_id):
    return {"guild": guild, "board": "shared-label", "client": client_id}


class RejoinDemandTests(unittest.TestCase):
    def test_hand_worked_trace_covers_staggered_and_interrupted_recovery(self):
        result = calculate_demand(6, POPULATIONS, [
            {"interval": 0, "disconnects": [
                client("guild-a", "same-client"),
                client("guild-a", "never-returns"),
                client("guild-b", "same-client"),
            ]},
            {"interval": 1, "rejoins": [
                {**client("guild-a", "same-client"), "recovery_id": "a-first",
                 "path": "replay", "replay_bytes": 10, "snapshot_bytes": 0},
                {**client("guild-b", "same-client"), "recovery_id": "b-first",
                 "path": "snapshot", "replay_bytes": 0, "snapshot_bytes": 20},
            ]},
            {"interval": 2, "disconnects": [client("guild-a", "same-client")]},
            {"interval": 4, "rejoins": [
                {**client("guild-a", "same-client"), "recovery_id": "a-second",
                 "path": "snapshot", "replay_bytes": 0, "snapshot_bytes": 5},
            ], "completions": ["b-first"]},
        ])

        self.assertEqual(result["intervals"], [
            {"interval": 0, "concurrent_recoveries": 0, "replay_bytes": 0, "snapshot_bytes": 0},
            {"interval": 1, "concurrent_recoveries": 2, "replay_bytes": 10, "snapshot_bytes": 20},
            {"interval": 2, "concurrent_recoveries": 1, "replay_bytes": 0, "snapshot_bytes": 20},
            {"interval": 3, "concurrent_recoveries": 1, "replay_bytes": 0, "snapshot_bytes": 20},
            {"interval": 4, "concurrent_recoveries": 2, "replay_bytes": 0, "snapshot_bytes": 25},
            {"interval": 5, "concurrent_recoveries": 1, "replay_bytes": 0, "snapshot_bytes": 5},
        ])
        self.assertEqual(result["peak"], {
            "concurrent_recoveries": 2, "replay_bytes": 10, "snapshot_bytes": 25,
        })
        self.assertEqual(sum(row["replay_bytes"] for row in result["intervals"]), 10)
        self.assertEqual(sum(row["snapshot_bytes"] for row in result["intervals"]), 90)
        states = {row["recovery_id"]: row["status"] for row in result["recoveries"]}
        self.assertEqual(states["a-first"], "interrupted")
        self.assertEqual(states["a-second"], "incomplete")
        self.assertEqual(states["b-first"], "completed")
        second = next(row for row in result["recoveries"] if row["recovery_id"] == "a-second")
        self.assertEqual((second["path"], second["snapshot_bytes"]), ("snapshot", 5))
        self.assertEqual(states["never-returned:guild-a:shared-label:never-returns"], "never_returned")

    def test_empty_trace_has_explicit_zero_demand_intervals(self):
        result = calculate_demand(3, POPULATIONS, [])
        self.assertEqual(result["intervals"], [
            {"interval": i, "concurrent_recoveries": 0, "replay_bytes": 0, "snapshot_bytes": 0}
            for i in range(3)
        ])
        self.assertEqual(result["peak"], {
            "concurrent_recoveries": 0, "replay_bytes": 0, "snapshot_bytes": 0,
        })

    def test_invalid_sizes_states_and_duplicate_labels_fail_closed(self):
        invalid_inputs = [
            (True, POPULATIONS, []),
            (1, [{"guild": "g", "board": "b", "clients": -1}], []),
            (1, POPULATIONS, [{"interval": 1}]),
            (1, POPULATIONS, [{"interval": 0, "rejoins": [
                {**client("guild-a", "c"), "recovery_id": "r", "path": "replay",
                 "replay_bytes": -1, "snapshot_bytes": 0},
            ]}]),
            (1, POPULATIONS, [{"interval": 0, "rejoins": [
                {**client("guild-a", "c"), "recovery_id": "r", "path": "replay",
                 "replay_bytes": 1, "snapshot_bytes": 0},
            ]}]),
        ]
        for args in invalid_inputs:
            with self.subTest(args=args), self.assertRaises(ValueError):
                calculate_demand(*args)

        with self.assertRaisesRegex(ValueError, "duplicate_board_population"):
            calculate_demand(0, [POPULATIONS[0], dict(POPULATIONS[0])], [])

        with self.assertRaisesRegex(ValueError, "population_exceeded"):
            calculate_demand(1, [{"guild": "guild-a", "board": "shared-label", "clients": 1}], [
                {"interval": 0, "disconnects": [
                    client("guild-a", "one"), client("guild-a", "two"),
                ]},
            ])


if __name__ == "__main__":
    unittest.main()
