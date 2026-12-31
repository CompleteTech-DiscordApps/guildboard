"""Elapsed-time coverage for the synthetic SQL fixture boundary."""
from pathlib import Path
import os
import stat
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.verification import t12_sql_fixture as fixture
from test_t12_sql_fixture import SyntheticEngine


class ScriptedClock:
    def __init__(self, value=0.0):
        self.value = value

    def monotonic(self):
        return self.value

    def advance(self, seconds):
        self.value += seconds


class SessionBudgetTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.client = self.root / "mysql"
        self.client.write_text("synthetic port; never executable in tests\n")
        self.client.chmod(0o700)
        self.socket = self.root / "synthetic.sock"
        self.socket.touch()
        original_stat = Path.stat

        def metadata(path, *args, **kwargs):
            info = original_stat(path, *args, **kwargs)
            if path == self.socket:
                fields = list(info)
                fields[0] = stat.S_IFSOCK | 0o600
                return os.stat_result(fields)
            return info

        patch.object(Path, "stat", new=metadata).start()
        self.addCleanup(patch.stopall)
        self.config = fixture.SqlFixtureConfig(
            self.client, self.socket, "fixture_admin", True,
            timeout_seconds=10, operation_timeout_seconds=3,
            cleanup_timeout_seconds=5,
        )
        self.engine = SyntheticEngine()
        self.real_session = fixture._Session
        patch.object(fixture, "_Session",
                     side_effect=lambda *args: self.engine.session(*args)).start()
        patch.object(fixture.schema, "migration",
                     side_effect=lambda *args: self.engine.migrate(*args)).start()

    def test_setup_budget_is_shared_cleanup_is_bounded_and_second_run_is_independent(self):
        clock = ScriptedClock(100)
        with patch.object(fixture.time, "monotonic", clock.monotonic):
            consume_setup = True
            stalled_user = None
            original_session = self.engine.session

            def session(*args):
                port = original_session(*args)
                original_query = port.query

                def query(sql):
                    nonlocal consume_setup
                    if port.user == stalled_user:
                        clock.advance(6)
                    result = original_query(sql)
                    if consume_setup and (sql.startswith("CREATE DATABASE")
                                          or sql.startswith("CREATE USER")):
                        clock.advance(2)
                    return result

                port.query = query
                return port

            fixture._Session.side_effect = lambda *args: session(*args)
            with fixture.sql_fixture_run(self.config) as first:
                self.assertEqual(clock.value, 104)
                self.assertEqual(first.deadline, 110)
                first_deadline = first.deadline
                self.assertTrue(all(item.deadline == first_deadline
                                    for item in self.engine.sessions))

                class CloseProbe:
                    def __init__(self):
                        self.calls = 0

                    def close(self):
                        self.calls += 1

                probes = [CloseProbe(), CloseProbe()]
                first._sessions.extend(probes)
                stalled_user = first.observer_user
                with self.assertRaisesRegex(fixture.SqlFixtureError,
                                            "^query:unknown$"):
                    with first.observer():
                        self.fail("a stalled observer entered after budget exhaustion")
                self.assertEqual(first.deadline, first_deadline)

            self.assertEqual([probe.calls for probe in probes], [1, 1])
            cleanup_deadlines = [item.deadline for item in self.engine.sessions
                                 if item.deadline > first_deadline]
            self.assertTrue(cleanup_deadlines)
            self.assertEqual(cleanup_deadlines, [115] * len(cleanup_deadlines))
            self.assertEqual(clock.value, 110)

            consume_setup = False
            with fixture.sql_fixture_run(self.config) as second:
                self.assertEqual(second.deadline, 120)
                self.assertGreater(second.deadline, first_deadline)
            self.assertEqual(self.engine.databases, {"unrelated_sentinel": b"sentinel"})
            self.assertEqual(self.engine.users, {"unrelated_observer": "unrelated_sentinel"})

    def test_operation_ceiling_wins_and_new_queries_cannot_reset_run_deadline(self):
        clock = ScriptedClock(100)

        class Pipe:
            def fileno(self):
                return 7

        class Child:
            stdin = Pipe()
            stdout = Pipe()

        session = self.real_session(self.config, "fixture_admin", None, 105)
        session.client = Child()
        timeouts = []
        output = []

        def ready(readers, writers, errors, timeout):
            timeouts.append(timeout)
            return (readers, writers, errors)

        def write(fd, payload):
            marker = payload.split(b"SELECT '", 1)[1].split(b"'", 1)[0]
            output[:] = [marker + b"\n"]
            return len(payload)

        def read(fd, count):
            return output.pop(0)

        with patch.object(fixture.time, "monotonic", clock.monotonic), \
             patch.object(fixture.select, "select", side_effect=ready), \
             patch.object(fixture.os, "write", side_effect=write), \
             patch.object(fixture.os, "read", side_effect=read):
            self.assertEqual(session.query("SELECT 1"), [])
            self.assertEqual(timeouts, [3, 3])

            clock.advance(3)
            self.assertEqual(session.query("SELECT 2"), [])
            self.assertEqual(timeouts[-2:], [2, 2])

            clock.advance(2)
            with self.assertRaisesRegex(fixture.SqlFixtureError, "^query:unknown$"):
                session.query("SELECT 3")
            self.assertEqual(timeouts, [3, 3, 2, 2])


if __name__ == "__main__":
    unittest.main()
