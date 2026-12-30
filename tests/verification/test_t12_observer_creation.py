"""Observer acquisition uncertainty using only the shared synthetic SQL engine."""
import os
from pathlib import Path
import stat
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts.verification import t12_sql_fixture as fixture
from test_t12_sql_fixture import SyntheticEngine


class ObserverCreationTests(unittest.TestCase):
    database = "gb12" + "a" * 32
    observer = "gb12o_" + "b" * 20

    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        client = root / "mysql"
        client.write_text("synthetic client\n")
        client.chmod(0o700)
        socket = root / "synthetic.sock"
        socket.touch()
        self.sentinel = root / "sentinel"
        self.sentinel.write_bytes(b"untouched")
        original_stat = Path.stat

        def metadata(path, *args, **kwargs):
            info = original_stat(path, *args, **kwargs)
            if path == socket:
                fields = list(info)
                fields[0] = stat.S_IFSOCK | 0o600
                return os.stat_result(fields)
            return info

        self.engine = SyntheticEngine()
        self.config = fixture.SqlFixtureConfig(client, socket, "fixture_admin", True)
        self.enterContext(patch.object(Path, "stat", new=metadata))
        self.enterContext(patch.object(fixture.secrets, "token_hex", side_effect=["a" * 32, "b" * 20, "c" * 32]))
        self.enterContext(patch.object(fixture, "_Session", side_effect=lambda *args: self.engine.session(*args)))
        self.migration = self.enterContext(patch.object(fixture.schema, "migration"))

    def run_failing_setup(self, phase):
        with self.assertRaisesRegex(fixture.SqlFixtureError, f"^{phase}:unknown$") as caught:
            with fixture.sql_fixture_run(self.config):
                self.fail("incomplete fixture entered")
        return caught.exception

    def commands(self, prefix):
        return [sql for _, _, sql in self.engine.commands if sql.startswith(prefix)]

    def assert_sentinels(self):
        self.assertEqual(self.engine.databases["unrelated_sentinel"], b"sentinel")
        self.assertEqual(self.engine.users["unrelated_observer"], "unrelated_sentinel")
        self.assertEqual(self.sentinel.read_bytes(), b"untouched")
        self.assertTrue(all(session.closed for session in self.engine.sessions))

    def assert_uncertain_observer(self, error, present_value):
        self.assertEqual(error.inventory, (("observer", self.observer, "unknown"),))
        self.assertEqual(self.engine.users.get(self.observer, "absent"), present_value)
        self.assertNotIn(self.database, self.engine.databases)
        self.assertEqual(self.commands("CREATE DATABASE"), [f"CREATE DATABASE `{self.database}`"])
        self.assertEqual(self.commands("CREATE USER"), [f"CREATE USER '{self.observer}'@'localhost'"])
        self.assertEqual(self.commands("DROP DATABASE"), [f"DROP DATABASE `{self.database}`"])
        self.assertEqual(self.commands("DROP USER"), [])
        self.assertEqual(self.commands("GRANT"), [])
        self.migration.assert_not_called()
        self.assert_sentinels()

    def test_existing_observer_is_preserved_as_unknown(self):
        self.engine.users[self.observer] = "existing sentinel"
        error = self.run_failing_setup("create")
        self.assert_uncertain_observer(error, "existing sentinel")

    def test_exception_before_creation_still_reports_unknown(self):
        self.engine.failure = ("CREATE USER", False, fixture.SqlFixtureError("query", "unknown"))
        error = self.run_failing_setup("create")
        self.assert_uncertain_observer(error, "absent")

    def test_lost_acknowledgment_preserves_created_observer(self):
        self.engine.failure = ("CREATE USER", True, fixture.SqlFixtureError("query", "unknown"))
        error = self.run_failing_setup("create")
        self.assert_uncertain_observer(error, None)

    def test_lost_ack_and_failed_database_cleanup_leave_both_outstanding(self):
        self.engine.failure = ("CREATE USER", True, fixture.SqlFixtureError("query", "unknown"))
        original_session = self.engine.session

        def session(*args):
            port = original_session(*args)
            original_query = port.query

            def query(sql):
                if sql.startswith("DROP DATABASE"):
                    self.engine.commands.append((port.user, port.database, sql))
                    raise fixture.SqlFixtureError("query", "unknown")
                return original_query(sql)

            port.query = query
            return port

        with patch.object(fixture, "_Session", side_effect=session):
            error = self.run_failing_setup("cleanup")
        self.assertEqual(error.inventory, (("database", self.database, "owned"),
                                           ("observer", self.observer, "unknown")))
        self.assertIn(self.database, self.engine.databases)
        self.assertIsNone(self.engine.databases[self.database])
        self.assertEqual(self.commands("CREATE DATABASE"), [f"CREATE DATABASE `{self.database}`"])
        self.assertEqual(self.commands("CREATE USER"), [f"CREATE USER '{self.observer}'@'localhost'"])
        self.assertIn(self.observer, self.engine.users)
        self.assertIsNone(self.engine.users[self.observer])
        self.assertEqual(self.commands("DROP DATABASE"), [f"DROP DATABASE `{self.database}`"])
        self.assertEqual(self.commands("DROP USER"), [])
        self.assertEqual(self.commands("GRANT"), [])
        self.migration.assert_not_called()
        before = list(self.engine.commands)
        self.assertEqual(error.retry_client_cleanup(), error.inventory)
        self.assertEqual(self.engine.commands, before)
        self.assert_sentinels()

    def test_acknowledged_observer_is_cleaned_after_grant_failure(self):
        self.engine.failure = ("GRANT SELECT", False, fixture.SqlFixtureError("query", "unknown"))
        error = self.run_failing_setup("create")
        self.assertEqual(error.inventory, ())
        self.assertNotIn(self.observer, self.engine.users)
        self.assertNotIn(self.database, self.engine.databases)
        self.assertEqual(len(self.commands("GRANT SELECT")), 1)
        self.assertEqual(self.commands("DROP USER"), [f"DROP USER '{self.observer}'@'localhost'"])
        self.assertEqual(self.commands("DROP DATABASE"), [f"DROP DATABASE `{self.database}`"])
        self.migration.assert_not_called()
        self.assert_sentinels()
