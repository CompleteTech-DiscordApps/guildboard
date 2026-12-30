"""Deterministic pipe framing tests for the real SQL session query method."""
from collections import deque
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from scripts.verification import t12_sql_fixture as fixture


class FakePipes:
    def __init__(self, chunks, write_limit=7):
        self.chunks = deque(chunks)
        self.write_limit = write_limit
        self.written = bytearray()
        self.read_sizes = []
        self.write_calls = 0
        self.stdin = SimpleNamespace(fileno=lambda: 10)
        self.stdout = SimpleNamespace(fileno=lambda: 11)

    def select(self, reads, writes, errors, timeout):
        if errors or timeout <= 0:
            raise AssertionError("unexpected readiness request")
        return reads, writes, []

    def write(self, fd, data):
        if fd != 10 or not data:
            raise AssertionError("unexpected write")
        count = min(len(data), self.write_limit)
        self.written.extend(data[:count])
        self.write_calls += 1
        return count

    def read(self, fd, count):
        if fd != 11 or count != 4096:
            raise AssertionError("read must be bounded to 4096 bytes")
        self.read_sizes.append(count)
        if not self.chunks:
            return b""
        chunk = self.chunks.popleft()
        if len(chunk) > count:
            self.chunks.appendleft(chunk[count:])
            chunk = chunk[:count]
        return chunk


class SqlFramingTests(unittest.TestCase):
    def setUp(self):
        self.tokens = iter(["a" * 32, "b" * 32, "c" * 32])
        self.enterContext(patch.object(fixture.secrets, "token_hex", side_effect=lambda n: next(self.tokens)))
        self.enterContext(patch.object(fixture.time, "monotonic", return_value=100.0))

    def session(self, chunks, write_limit=7):
        pipes = FakePipes(chunks, write_limit)
        session = fixture._Session(SimpleNamespace(operation_timeout_seconds=3), "user", None, 110)
        session.client = pipes
        self.enterContext(patch.object(fixture.select, "select", side_effect=pipes.select))
        self.enterContext(patch.object(fixture.os, "read", side_effect=pipes.read))
        self.enterContext(patch.object(fixture.os, "write", side_effect=pipes.write))
        return session, pipes

    @staticmethod
    def marker(token):
        return b"gb_end_" + token.encode("ascii") * 32

    @staticmethod
    def request(sql, marker):
        return sql.encode("ascii") + b";\nSELECT '" + marker + b"';\n"

    def test_fragmented_marker_rows_partial_writes_and_next_query(self):
        first, second = self.marker("a"), self.marker("b")
        session, pipes = self.session([b"one\n\ntwo\n" + first[:12], first[12:] + b"\n",
                                       b"third\nfourth\n" + second + b"\n"], 3)
        self.assertEqual(session.query("SELECT 1"), [b"one", b"", b"two"])
        self.assertEqual(session.query("SELECT 2"), [b"third", b"fourth"])
        self.assertEqual(bytes(pipes.written), self.request("SELECT 1", first) + self.request("SELECT 2", second))
        self.assertGreater(pipes.write_calls, 2)
        self.assertEqual(pipes.read_sizes, [4096, 4096, 4096])
        self.assertFalse(session.tainted)

    def test_consecutive_marker_only_responses_return_empty_lists(self):
        first, second = self.marker("a"), self.marker("b")
        first_sql, second_sql = "SELECT 1 WHERE FALSE", "SELECT 2 WHERE FALSE"
        responses = [first + b"\n", second + b"\n"]
        for chunks in (responses, [b"".join(responses)]):
            with self.subTest(reads=len(chunks)):
                self.tokens = iter(["a" * 32, "b" * 32])
                session, pipes = self.session(chunks)
                self.assertEqual(session.query(first_sql), [])
                self.assertEqual(session.query(second_sql), [])
                self.assertEqual(bytes(pipes.written),
                                 self.request(first_sql, first) + self.request(second_sql, second))
                self.assertEqual(pipes.read_sizes, [4096] * len(chunks))
                self.assertFalse(session.tainted)

    def test_response_ceiling_includes_marker_and_newlines(self):
        marker = self.marker("a")
        row = b"x" * (65536 - len(marker) - 2)
        session, pipes = self.session([row + b"\n" + marker + b"\n"])
        self.assertEqual(session.query("SELECT boundary"), [row])
        self.assertEqual(bytes(pipes.written), self.request("SELECT boundary", marker))
        self.assertEqual(len(row) + len(marker) + 2, 65536)
        self.assertTrue(all(size == 4096 for size in pipes.read_sizes))

    def assert_uncertain_and_fenced(self, session, pipes, sql, marker):
        with self.assertRaises(fixture.SqlFixtureError) as raised:
            session.query(sql)
        self.assertEqual((raised.exception.phase, raised.exception.outcome), ("query", "unknown"))
        self.assertEqual(bytes(pipes.written), self.request(sql, marker))
        self.assertTrue(session.tainted)
        before = bytes(pipes.written), pipes.write_calls, len(pipes.read_sizes)
        with self.assertRaises(fixture.SqlFixtureError) as raised:
            session.query("SELECT retry")
        self.assertEqual((raised.exception.phase, raised.exception.outcome), ("query", "unavailable"))
        self.assertEqual((bytes(pipes.written), pipes.write_calls, len(pipes.read_sizes)), before)

    def test_one_byte_over_ceiling_is_uncertain_and_fenced(self):
        marker = self.marker("a")
        row = b"x" * (65537 - len(marker) - 2)
        session, pipes = self.session([row + b"\n" + marker + b"\n"])
        self.assert_uncertain_and_fenced(session, pipes, "SELECT oversized", marker)
        self.assertEqual(len(row) + len(marker) + 2, 65537)
        self.assertTrue(all(size == 4096 for size in pipes.read_sizes))

    def test_eof_in_line_or_marker_fences_session_and_fresh_session_works(self):
        marker = self.marker("a")
        for tail in (b"unfinished row", marker[:15]):
            with self.subTest(tail=tail):
                self.tokens = iter(["a" * 32, "b" * 32])
                session, pipes = self.session([b"complete row\n" + tail])
                self.assert_uncertain_and_fenced(session, pipes, "SELECT incomplete", marker)
                next_marker = self.marker("b")
                fresh, fresh_pipes = self.session([b"fresh\n" + next_marker + b"\n"])
                self.assertEqual(fresh.query("SELECT fresh"), [b"fresh"])
                self.assertEqual(bytes(fresh_pipes.written), self.request("SELECT fresh", next_marker))


if __name__ == "__main__":
    unittest.main()
