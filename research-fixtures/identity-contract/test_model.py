"""Deterministic GB-T1.S1 checks using inert authority records and a fake clock."""

from copy import deepcopy
from dataclasses import replace
import unittest

from model import ExchangeEvidence, Membership, Session, State, Transaction
from model import authorize, exchange, refresh, revoke


class IdentityContractTest(unittest.TestCase):
    def setUp(self):
        self.now = 100
        self.transaction = Transaction("transaction-a", "binding-a", "201", "301", 105)
        self.evidence = ExchangeEvidence("transaction-a", "binding-a", "101")
        self.membership = Membership("101", "201", "301", ("401",), self.now, 1)
        self.pending = State(self.transaction)
        self.intent = {
            "version": 1,
            "transaction_id": "transaction-a",
            "binding": "binding-a",
            "guild_id": "201",
            "channel_id": "301",
        }

    def open_session(self):
        status, state = exchange(self.pending, self.intent, self.evidence, self.membership, self.now)
        self.assertEqual(status, "OK")
        return state

    def access_request(self, state):
        return {
            "version": 1,
            "session_id": state.session.session_id,
            "generation": state.session.generation,
            "guild_id": "201",
            "channel_id": "301",
        }

    def assert_unchanged(self, transition, expected, state, *args):
        before = deepcopy(state)
        status, after = transition(state, *args)
        self.assertEqual(status, expected)
        self.assertEqual(state, before)
        self.assertEqual(after, before)

    def test_exchange_consumes_transaction_and_issues_scoped_authority_once(self):
        state = self.open_session()
        self.assertEqual(
            state,
            State(None, Session("session-1", 1, "101", "201", "301", 220, self.membership), 1),
        )
        self.assertEqual(self.pending, State(self.transaction))
        self.assertEqual(authorize(state, self.access_request(state), self.now), "OK")
        self.assert_unchanged(
            exchange, "UNAUTHENTICATED", state, self.intent, self.evidence, self.membership, self.now
        )

    def test_exchange_rejects_malformed_and_unknown_versions(self):
        cases = (
            ("INVALID_MESSAGE", {key: value for key, value in self.intent.items() if key != "channel_id"}),
            ("INVALID_MESSAGE", self.intent | {"user_id": "101"}),
            ("INVALID_MESSAGE", self.intent | {"version": True}),
            ("INVALID_MESSAGE", self.intent | {"guild_id": "0201"}),
            ("INVALID_MESSAGE", self.intent | {"guild_id": "18446744073709551616"}),
            ("INVALID_MESSAGE", self.intent | {"channel_id": "٣٠١"}),
            ("INVALID_MESSAGE", self.intent | {"channel_id": 301}),
            ("INVALID_MESSAGE", self.intent | {"binding": "x" * 65}),
            ("INVALID_MESSAGE", self.intent | {"binding": " "}),
            ("UNSUPPORTED_VERSION", self.intent | {"version": 2}),
        )
        for status, intent in cases:
            with self.subTest(status=status, intent=intent):
                self.assert_unchanged(exchange, status, self.pending, intent, self.evidence, self.membership, self.now)

    def test_binding_mismatch_leaves_the_same_transaction_available_for_one_exchange(self):
        status, after_mismatch = exchange(
            self.pending, self.intent | {"binding": "binding-b"}, self.evidence, self.membership, self.now
        )
        self.assertEqual(status, "UNAUTHENTICATED")
        self.assertEqual(after_mismatch, self.pending)

        status, after_success = exchange(
            after_mismatch, self.intent, self.evidence, self.membership, self.now
        )
        self.assertEqual(status, "OK")
        self.assertIsNotNone(after_success.session)
        self.assertIsNone(after_success.transaction)
        self.assert_unchanged(
            exchange, "UNAUTHENTICATED", after_success, self.intent, self.evidence, self.membership, self.now
        )

    def test_exchange_requires_bound_fresh_transaction_and_trusted_evidence(self):
        cases = (
            ("UNAUTHENTICATED", self.intent | {"binding": "binding-b"}, self.evidence, self.now),
            ("UNAUTHENTICATED", self.intent | {"transaction_id": "transaction-b"}, self.evidence, self.now),
            ("UNAUTHENTICATED", self.intent, replace(self.evidence, binding="binding-b"), self.now),
            ("UNAUTHENTICATED", self.intent, replace(self.evidence, transaction_id="transaction-b"), self.now),
            ("UNAUTHENTICATED", self.intent, self.evidence, self.transaction.expires_at),
            ("DEPENDENCY_UNAVAILABLE", self.intent, self.evidence, None),
            ("DEPENDENCY_UNAVAILABLE", self.intent, None, self.now),
        )
        for status, intent, evidence, now in cases:
            with self.subTest(status=status, intent=intent, evidence=evidence, now=now):
                self.assert_unchanged(exchange, status, self.pending, intent, evidence, self.membership, now)

    def test_exchange_requires_exact_user_guild_channel_provenance(self):
        cases = (
            (self.intent | {"guild_id": "202"}, self.membership),
            (self.intent | {"channel_id": "302"}, self.membership),
            (self.intent, replace(self.membership, user_id="102")),
            (self.intent, replace(self.membership, guild_id="202")),
            (self.intent, replace(self.membership, channel_id="302")),
            (self.intent, replace(self.membership, allowed=False)),
        )
        for intent, membership in cases:
            with self.subTest(intent=intent, membership=membership):
                self.assert_unchanged(exchange, "NOT_FOUND", self.pending, intent, self.evidence, membership, self.now)

    def test_exchange_fails_closed_for_unavailable_stale_or_future_membership(self):
        for membership in (None, replace(self.membership, checked_at=70), replace(self.membership, checked_at=101)):
            with self.subTest(membership=membership):
                self.assert_unchanged(
                    exchange, "DEPENDENCY_UNAVAILABLE", self.pending, self.intent, self.evidence, membership, self.now
                )

    def test_session_checks_request_shape_scope_policy_and_membership_freshness(self):
        state = self.open_session()
        request = self.access_request(state)
        for status, overrides in (
            ("INVALID_MESSAGE", {"role_ids": ["401"]}),
            ("INVALID_MESSAGE", {"generation": True}),
            ("INVALID_MESSAGE", {"generation": 1 << 64}),
            ("UNSUPPORTED_VERSION", {"version": 2}),
            ("UNAUTHENTICATED", {"session_id": "session-other"}),
            ("UNAUTHENTICATED", {"generation": 2}),
            ("NOT_FOUND", {"guild_id": "202"}),
            ("NOT_FOUND", {"channel_id": "302"}),
        ):
            with self.subTest(overrides=overrides):
                self.assertEqual(authorize(state, request | overrides, self.now), status)
        self.assertEqual(authorize(state, request, self.now, required_role_id="401"), "OK")
        self.assertEqual(authorize(state, request, self.now, required_role_id="402"), "FORBIDDEN")
        self.assertEqual(authorize(state, request, self.now + 29), "OK")
        self.assertEqual(authorize(state, request, self.now + 30), "DEPENDENCY_UNAVAILABLE")
        self.assertEqual(authorize(state, request, None), "DEPENDENCY_UNAVAILABLE")

    def test_refreshed_session_rechecks_roles_and_preserves_hard_expiry(self):
        state = self.open_session()
        old_request = self.access_request(state)
        refreshed_at = state.session.expires_at - 1
        membership = replace(self.membership, checked_at=refreshed_at, version=2, role_ids=())
        status, updated = refresh(state, old_request, membership, refreshed_at)
        self.assertEqual(status, "OK")
        self.assertEqual(updated.session.session_id, state.session.session_id)
        self.assertEqual(updated.session.generation, state.session.generation)
        self.assertEqual(updated.session.expires_at, state.session.expires_at)
        self.assertEqual(updated.session.membership, membership)
        self.assertEqual(authorize(updated, old_request, refreshed_at), "OK")
        self.assertEqual(authorize(updated, old_request, refreshed_at, required_role_id="401"), "FORBIDDEN")
        self.assertEqual(authorize(updated, old_request, state.session.expires_at), "UNAUTHENTICATED")

    def test_socket_binding_authorizes_protected_use_across_routine_refresh(self):
        state = self.open_session()
        # Capture the ID, generation and scope as the transport would at upgrade.
        bound_request = self.access_request(state)
        self.assertEqual(authorize(state, bound_request, self.now), "OK")
        refreshed_at = self.now + 30
        self.assertEqual(authorize(state, bound_request, refreshed_at), "DEPENDENCY_UNAVAILABLE")

        membership = replace(self.membership, version=2, checked_at=refreshed_at)
        status, updated = refresh(state, bound_request, membership, refreshed_at)
        self.assertEqual(status, "OK")
        self.assertEqual(updated.session.membership, membership)
        self.assertEqual(authorize(updated, bound_request, refreshed_at, required_role_id="401"), "OK")
        self.assertEqual(authorize(updated, bound_request, refreshed_at + 29), "OK")
        self.assertEqual(authorize(updated, bound_request, refreshed_at + 30), "DEPENDENCY_UNAVAILABLE")

    def test_refresh_denials_do_not_overwrite_authority(self):
        state = self.open_session()
        request = self.access_request(state)
        current = replace(self.membership, checked_at=101, version=2)
        for status, scoped_request, evidence in (
            ("DEPENDENCY_UNAVAILABLE", request, None),
            ("DEPENDENCY_UNAVAILABLE", request, replace(current, version=1)),
            ("DEPENDENCY_UNAVAILABLE", request, replace(current, checked_at=71)),
            ("DEPENDENCY_UNAVAILABLE", request, replace(current, checked_at=99)),
            ("NOT_FOUND", request | {"guild_id": "202"}, current),
            ("NOT_FOUND", request, replace(current, channel_id="302")),
            ("UNAUTHENTICATED", request | {"generation": 2}, current),
        ):
            with self.subTest(status=status, request=scoped_request, evidence=evidence):
                self.assert_unchanged(refresh, status, state, scoped_request, evidence, 101)

        same_second = replace(current, checked_at=self.membership.checked_at)
        status, updated = refresh(state, request, same_second, 101)
        self.assertEqual(status, "OK")
        self.assertEqual(updated.session.membership, same_second)

    def test_authoritative_membership_loss_invalidates_current_session(self):
        state = self.open_session()
        request = self.access_request(state)
        removed = replace(self.membership, checked_at=101, version=2, allowed=False)
        status, updated = refresh(state, request, removed, 101)
        self.assertEqual(status, "UNAUTHENTICATED")
        self.assertIsNone(updated.session)
        self.assertEqual(authorize(updated, request, 101), "UNAUTHENTICATED")

    def test_revoke_requires_current_scope_and_works_when_membership_is_stale(self):
        state = self.open_session()
        request = self.access_request(state)
        for status, overrides in (
            ("INVALID_MESSAGE", {"role_ids": ["401"]}),
            ("NOT_FOUND", {"guild_id": "202"}),
            ("NOT_FOUND", {"channel_id": "302"}),
            ("UNAUTHENTICATED", {"session_id": "session-other"}),
            ("UNAUTHENTICATED", {"generation": 2}),
        ):
            with self.subTest(overrides=overrides):
                self.assert_unchanged(revoke, status, state, request | overrides, self.now)
        now = self.now + 30
        status, revoked = revoke(state, request, now)
        self.assertEqual(status, "OK")
        self.assertEqual(revoked, State(None, None, 2))
        self.assert_unchanged(revoke, "UNAUTHENTICATED", revoked, request, now)
        self.assert_unchanged(exchange, "UNAUTHENTICATED", revoked, self.intent, self.evidence, self.membership, self.now)

    def test_generation_exhaustion_allows_evidence_refresh_and_can_retire_authority(self):
        last_generation = (1 << 64) - 1
        pending = replace(self.pending, generation=last_generation - 1)
        status, state = exchange(pending, self.intent, self.evidence, self.membership, self.now)
        self.assertEqual(status, "OK")
        self.assertEqual(state.generation, last_generation)
        request = self.access_request(state)
        self.assertEqual(authorize(state, request, self.now, required_role_id="401"), "OK")
        refreshed_at = self.now + 1
        for role_ids in (self.membership.role_ids, ()):
            with self.subTest(role_ids=role_ids):
                current = replace(self.membership, role_ids=role_ids, checked_at=refreshed_at, version=2)
                status, updated = refresh(state, request, current, refreshed_at)
                self.assertEqual(status, "OK")
                self.assertEqual(updated, replace(state, session=replace(state.session, membership=current)))
                self.assertEqual(authorize(updated, request, refreshed_at), "OK")
                self.assertEqual(
                    authorize(updated, request, refreshed_at, required_role_id="401"),
                    "OK" if role_ids else "FORBIDDEN",
                )

        status, revoked = revoke(state, request, self.now)
        self.assertEqual(status, "OK")
        self.assertEqual(revoked, State(None, None, last_generation))
        self.assertEqual(authorize(revoked, request, self.now), "UNAUTHENTICATED")
        self.assert_unchanged(
            exchange,
            "DEPENDENCY_UNAVAILABLE",
            replace(pending, generation=last_generation),
            self.intent,
            self.evidence,
            self.membership,
            self.now,
        )

    def test_ordered_write_and_release_each_require_current_authority(self):
        state = self.open_session()
        request = self.access_request(state)
        effects = []

        def attempt(authority, candidate, now, effect, *, required_role_id=None):
            result = authorize(authority, candidate, now, required_role_id=required_role_id)
            if result == "OK":
                effects.append(effect)
            return result

        self.assertEqual(attempt(state, request | {"guild_id": "202"}, self.now, "foreign"), "NOT_FOUND")
        self.assertEqual(attempt(state, request | {"generation": True}, self.now, "malformed"), "INVALID_MESSAGE")
        self.assertEqual(attempt(state, request, self.now + 30, "stale"), "DEPENDENCY_UNAVAILABLE")
        self.assertEqual(attempt(state, request, self.now, "unauthorized", required_role_id="402"), "FORBIDDEN")
        self.assertEqual(effects, [])
        self.assertEqual(attempt(state, request, self.now, "released"), "OK")
        self.assertEqual(attempt(state, request, self.now, "committed", required_role_id="401"), "OK")
        status, revoked = revoke(state, request, self.now)
        self.assertEqual(status, "OK")
        self.assertEqual(attempt(revoked, request, self.now, "late write", required_role_id="401"), "UNAUTHENTICATED")
        self.assertEqual(attempt(revoked, request, self.now, "late acknowledgment"), "UNAUTHENTICATED")
        self.assertEqual(effects, ["released", "committed"])
