"""Connection-local preflight drift, using only synthetic SQL ports."""
import unittest

import test_t12_sql_fixture as existing
from scripts.verification import t12_sql_fixture as fixture


class SessionPreflightTests(unittest.TestCase):
    setUp = existing.SqlFixtureTests.setUp
    assert_clean = existing.SqlFixtureTests.assert_clean

    def install_drift(self, index, rows):
        original = self.engine.session
        self.events = []

        def make_session(*args):
            session = original(*args)
            number = len(self.engine.sessions) - 1
            query, close = session.query, session.close

            def recorded_query(sql):
                self.events.append((number, 'query', sql))
                if number == index and sql.startswith('SELECT VERSION()'):
                    return rows
                return query(sql)

            def recorded_close():
                self.events.append((number, 'close', None))
                close()

            session.query, session.close = recorded_query, recorded_close
            return session

        fixture._Session.side_effect = make_session

    def test_later_preflight_drift_closes_session_and_cleans_owned_resources(self):
        valid = f'{self.engine.version}\t1\t1'.encode()
        variants = {
            'zero rows': [],
            'multiple rows': [valid, valid],
            'autocommit disabled': [f'{self.engine.version}\t1\t0'.encode()],
            'unexpected version': [b'unknown\t1\t1'],
            'networking enabled': [f'{self.engine.version}\t0\t1'.encode()],
        }
        for target, index, expected in (
            ('migration', 1, ('migration', 'unknown')),
            ('initial observer', 2, ('observer', 'unknown')),
            ('caller writer', 3, ('preflight', 'blocked')),
            ('caller observer', 3, ('preflight', 'blocked')),
        ):
            for variant, rows in variants.items():
                with self.subTest(target=target, variant=variant):
                    self.engine = existing.SyntheticEngine()
                    self.migration.reset_mock()
                    self.install_drift(index, rows)
                    entered = []
                    with self.assertRaises(fixture.SqlFixtureError) as caught:
                        with fixture.sql_fixture_run(self.config) as run:
                            entered.append('run')
                            context = run.writer() if target == 'caller writer' else run.observer()
                            with context as session:
                                entered.append('caller')
                                session.query('SELECT synthetic_value')
                    self.assertEqual((caught.exception.phase, caught.exception.outcome), expected)
                    self.assertEqual(caught.exception.inventory, ())
                    self.assertEqual(entered, ['run'] if target.startswith('caller') else [])
                    self.assertEqual(self.migration.call_count, 0 if target == 'migration' else 1)
                    if self.migration.call_count:
                        self.assertIsNot(self.migration.call_args.args[0], self.engine.sessions[index])
                    target_events = [event[1:] for event in self.events if event[0] == index]
                    self.assertEqual(len(target_events), 2)
                    self.assertEqual(target_events[0][0], 'query')
                    self.assertTrue(target_events[0][1].startswith('SELECT VERSION()'))
                    self.assertEqual(target_events[1], ('close', None))
                    close_position = self.events.index((index, 'close', None))
                    cleanup = [event for event in self.events[close_position + 1:]
                               if event[1] == 'query' and event[2].startswith('DROP')]
                    self.assertEqual(len(cleanup), 2)
                    self.assertTrue(all(event[0] > index for event in cleanup))
                    self.assert_clean()

    def test_passing_control_allows_migration_observer_and_caller_queries(self):
        self.install_drift(-1, [])
        with fixture.sql_fixture_run(self.config) as run:
            with run.writer() as writer:
                writer.query('UPDATE synthetic_value')
            with run.observer() as observer:
                self.assertEqual(observer.query('SELECT synthetic_value'), [b'changed'])
        self.assertEqual(self.migration.call_count, 1)
        self.assertTrue(any(event[2] == 'SELECT phase FROM schema_installation WHERE singleton=1'
                            for event in self.events))
        self.assert_clean()


if __name__ == '__main__':
    unittest.main()
