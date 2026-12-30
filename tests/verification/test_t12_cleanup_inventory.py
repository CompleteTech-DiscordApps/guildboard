"""Synthetic cleanup fault combinations for the SQL fixture inventory."""
from contextlib import ExitStack
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from scripts.verification import t12_sql_fixture as fixture
from test_t12_sql_fixture import SqlFixtureTests, SyntheticEngine


class CleanupInventoryTests(unittest.TestCase):
    def setUp(self):
        # Reuse the established isolated synthetic paths and SQL port; no client
        # executable or database is started by this test.
        SqlFixtureTests.setUp(self)

    def test_parallel_child_and_observer_absence_failures_keep_exact_inventory(self):
        self.engine.failure = (
            "FROM mysql.user",
            False,
            fixture.SqlFixtureError("query", "simulated engine output: private detail"),
        )
        child_closes = []
        run_ref = []
        child_ref = []
        command_snapshot = []

        with ExitStack() as patches:
            patches.enter_context(
                patch.object(
                    fixture,
                    "_Session",
                    side_effect=lambda *args: self.engine.session(*args),
                )
            )
            with self.assertRaisesRegex(fixture.SqlFixtureError, "^cleanup:unknown$") as raised:
                with fixture.sql_fixture_run(self.config) as run:
                    run_ref.append(run)
                    with run.writer() as child:
                        child_ref.append(child)
                        child.client = SimpleNamespace(pid=424242)
                        original_close = child.close

                        def uncertain_close():
                            child_closes.append(None)
                            if len(child_closes) <= 2:
                                raise fixture.SqlFixtureError("client_cleanup", "unknown")
                            original_close()

                        patches.enter_context(patch.object(child, "close", side_effect=uncertain_close))
            run = run_ref[0]
            child = child_ref[0]
            expected = (
                ("observer", run.observer_user, "owned"),
                ("client", str(child.client.pid), "unknown"),
            )
            self.assertEqual(raised.exception.inventory, expected)
            self.assertNotIn("simulated engine output", str(raised.exception))
            self.assertNotIn("simulated engine output", repr(raised.exception.inventory))

            # Observer deletion completed, but its independent absence check
            # failed; the database cleanup still completed and was verified.
            self.assertNotIn(run.observer_user, self.engine.users)
            self.assertNotIn(run.database, self.engine.databases)
            self.assertEqual(
                [sql for _, _, sql in self.engine.commands if sql.startswith("DROP USER")],
                [f"DROP USER '{run.observer_user}'@'localhost'"],
            )
            self.assertEqual(
                [sql for _, _, sql in self.engine.commands if sql.startswith("DROP DATABASE")],
                [f"DROP DATABASE `{run.database}`"],
            )
            command_snapshot = list(self.engine.commands)

            # The retry is limited to tracked child teardown. A successful
            # retry removes only the child entry; the unverified observer stays.
            self.assertEqual(raised.exception.retry_client_cleanup(), (expected[0],))
            self.assertEqual(child_closes, [None, None, None])
            self.assertEqual(self.engine.commands, command_snapshot)

            # A repeated retry after success is idempotent and performs no SQL.
            self.assertEqual(raised.exception.retry_client_cleanup(), (expected[0],))
            self.assertEqual(child_closes, [None, None, None])
            self.assertEqual(self.engine.commands, command_snapshot)
            self.assertEqual(raised.exception.inventory, expected)
            self.assertEqual(self.sentinel.read_bytes(), b"unchanged")

    def test_body_cancellation_runs_cleanup_and_preserves_sentinel(self):
        with self.assertRaises(KeyboardInterrupt) as raised:
            with fixture.sql_fixture_run(self.config):
                raise KeyboardInterrupt

        self.assertEqual(raised.exception.inventory, ())
        self.assertEqual(raised.exception.retry_client_cleanup(), ())
        SqlFixtureTests.assert_clean(self)


if __name__ == "__main__":
    unittest.main()
