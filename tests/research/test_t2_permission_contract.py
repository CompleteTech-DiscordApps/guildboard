"""Offline examples of the GB-T2.S1 synthetic permission contract."""

from dataclasses import asdict, replace
from pathlib import Path
import runpy
import unittest


FIXTURE = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                             "scripts/research/t2_permission_contract.py"))
Authority = FIXTURE["Authority"]
Effects = FIXTURE["Effects"]
Grant = FIXTURE["Grant"]
attempt = FIXTURE["attempt"]

ACTIONS = ("read", "edit", "moderate", "configure")
ROLES = ("viewer", "writer", "moderator", "administrator")
AUTHORITY = Authority(
    actor="actor-a", guild="guild-a", board="board-a", generation=0, now=1,
    session_live=True, session_until=8, evidence_until=8, member=True,
    visible=True, policy_known=True, write_mode=True, locked=False, denied=frozenset(),
    object_id="object-a", may_edit_object=True, target_actor="actor-b",
)
FULL_AUTHORITY = replace(AUTHORITY, roles=ROLES)
PRIOR = Effects(revision=2, receipts=3, events=5, outbox=7, releases=11,
                control_audit=13)
AFTER = {
    "read": replace(PRIOR, releases=12),
    "edit": replace(PRIOR, revision=3, receipts=4, events=6, outbox=8),
    "moderate": replace(PRIOR, control_audit=14),
    "configure": replace(PRIOR, control_audit=14),
}


def request(action, **updates):
    message = {"version": 1, "action": action, "guild": "guild-a",
               "board": "board-a"}
    if action != "read":
        message["expected_generation"] = 0
        message["target"] = "object-a" if action == "edit" else "actor-b"
    return message | updates


class PermissionContractTests(unittest.TestCase):
    def assertDenied(self, message, authority, expected, effects=PRIOR):
        result, remaining = attempt(message, authority, effects)
        self.assertEqual(result, expected)
        self.assertIs(remaining, effects)

    def test_fixture_version(self):
        self.assertEqual(FIXTURE["VERSION"], 1)

    def test_each_role_has_only_its_enumerated_capabilities(self):
        matrix = (
            ((), ()),
            (("unmapped",), ()),
            (("viewer",), ("read",)),
            (("writer",), ("read", "edit")),
            (("moderator",), ("read", "moderate")),
            (("administrator",), ("read", "configure")),
            (("viewer", "writer", "moderator", "unmapped"),
             ("read", "edit", "moderate")),
        )
        for roles, allowed in matrix:
            authority = replace(AUTHORITY, roles=roles)
            for action in ACTIONS:
                with self.subTest(roles=roles, action=action):
                    if action in allowed:
                        self.assertEqual(attempt(request(action), authority, PRIOR),
                                         ("ALLOWED", AFTER[action]))
                    else:
                        self.assertDenied(request(action), authority, "FORBIDDEN")

    def test_malformed_requests_are_rejected(self):
        valid = request("edit")
        for key in valid:
            with self.subTest(missing=key):
                message = {name: value for name, value in valid.items() if name != key}
                self.assertDenied(message, FULL_AUTHORITY, "INVALID_MESSAGE")

        cases = (
            None,
            list(valid.items()),
            request("read", expected_generation=0),
            request("edit", administrator=True),
            request("edit", version=True),
            request("edit", version="1"),
            request("unrecognized"),
            request("edit") | {"action": []},
            request("edit", guild=""),
            request("edit", guild="Guild-a"),
            request("edit", board="böard-a"),
            request("edit", target="x" * 33),
            request("edit", target=17),
            request("edit", expected_generation=-1),
            request("edit", expected_generation=2**64),
            request("edit", expected_generation=False),
            request("edit", expected_generation="0"),
        )
        for message in cases:
            with self.subTest(message=message):
                self.assertDenied(message, FULL_AUTHORITY, "INVALID_MESSAGE")
        self.assertDenied(request("edit", version=2), FULL_AUTHORITY,
                          "UNSUPPORTED_VERSION")

    def test_supported_id_and_generation_bounds_can_be_used(self):
        object_id = "x" * 32
        generation = 2**64 - 1
        authority = replace(FULL_AUTHORITY, object_id=object_id,
                            generation=generation)
        message = request("edit", target=object_id, expected_generation=generation)
        self.assertEqual(attempt(message, authority, PRIOR),
                         ("ALLOWED", AFTER["edit"]))

    def test_inaccessible_scopes_and_targets_share_not_found(self):
        current = replace(FULL_AUTHORITY, generation=1)
        for action in ACTIONS:
            message = request(action)
            cases = [
                (message | {"guild": "guild-b"}, current),
                (message | {"board": "board-b"}, current),
                (message, replace(current, member=False)),
                (message, replace(current, visible=False)),
            ]
            if action != "read":
                target_field = "object_id" if action == "edit" else "target_actor"
                cases.extend([
                    (message | {"target": "outside"}, current),
                    (message, replace(current, **{target_field: None})),
                ])
            for candidate, authority in cases:
                with self.subTest(message=candidate, authority=authority):
                    self.assertDenied(candidate, authority, "NOT_FOUND")

    def test_control_requires_a_distinct_target_actor(self):
        authority = replace(FULL_AUTHORITY, target_actor=FULL_AUTHORITY.actor)
        for action in ("moderate", "configure"):
            with self.subTest(action=action):
                self.assertDenied(request(action, target=authority.actor), authority,
                                  "FORBIDDEN")

    def test_session_and_clock_denials_precede_scope_for_every_action(self):
        session_cases = (
            ({"session_live": False}, "UNAUTHENTICATED"),
            ({"now": 3, "session_until": 3}, "UNAUTHENTICATED"),
            ({"now": None}, "DEPENDENCY_UNAVAILABLE"),
            ({"session_until": None}, "DEPENDENCY_UNAVAILABLE"),
        )
        scope_cases = (
            ({}, {}),
            ({"guild": "guild-b"}, {}),
            ({"board": "board-b"}, {}),
            ({}, {"member": False}),
            ({}, {"visible": False}),
        )
        for action in ACTIONS:
            for session, expected in session_cases:
                for selectors, scope in scope_cases:
                    with self.subTest(action=action, session=session,
                                      selectors=selectors, scope=scope):
                        authority = replace(FULL_AUTHORITY, **session, **scope)
                        self.assertDenied(request(action, **selectors), authority, expected)

    def test_bound_scope_and_current_evidence_precede_membership_and_visibility(self):
        evidence_cases = (
            {"now": 3, "evidence_until": 3},
            {"evidence_until": None},
            {"policy_known": False},
            {"generation": None},
            {"denied": None},
        )
        for action in ACTIONS:
            for evidence in evidence_cases:
                authority = replace(FULL_AUTHORITY, **evidence)
                for facts in ({}, {"member": False}, {"visible": False}):
                    with self.subTest(action=action, evidence=evidence, facts=facts):
                        self.assertDenied(request(action), replace(authority, **facts),
                                          "DEPENDENCY_UNAVAILABLE")
                for selectors in ({"guild": "guild-b"}, {"board": "board-b"}):
                    with self.subTest(action=action, evidence=evidence, selectors=selectors):
                        self.assertDenied(request(action, **selectors), authority,
                                          "NOT_FOUND")

    def test_session_and_membership_evidence_allow_actions_before_expiry(self):
        authority = replace(FULL_AUTHORITY, now=2, session_until=3, evidence_until=3)
        for action in ACTIONS:
            with self.subTest(action=action):
                self.assertEqual(attempt(request(action), authority, PRIOR),
                                 ("ALLOWED", AFTER[action]))

    def test_omitted_session_facts_deny_every_action(self):
        authority = Authority(actor="actor-a", guild="guild-a", board="board-a",
                              roles=ROLES, object_id="object-a", target_actor="actor-b")
        for action in ACTIONS:
            with self.subTest(action=action):
                self.assertDenied(request(action), authority, "UNAUTHENTICATED")

    def test_omitted_restrictions_deny_every_action(self):
        facts = asdict(FULL_AUTHORITY)
        del facts["denied"]
        authority = Authority(**facts)
        for action in ACTIONS:
            with self.subTest(action=action):
                self.assertDenied(request(action), authority, "DEPENDENCY_UNAVAILABLE")

    def test_resolved_object_requires_explicit_edit_authority(self):
        writer = Authority(
            actor="actor-a", guild="guild-a", board="board-a", roles=("writer",),
            generation=0, now=1, session_live=True, session_until=8, evidence_until=8,
            member=True, visible=True, policy_known=True, write_mode=True,
            locked=False, denied=frozenset(), object_id="object-a",
        )
        self.assertEqual(attempt(request("read"), writer, PRIOR),
                         ("ALLOWED", AFTER["read"]))
        self.assertDenied(request("edit"), writer, "FORBIDDEN")
        self.assertEqual(attempt(request("edit"), replace(writer, may_edit_object=True),
                                 PRIOR), ("ALLOWED", AFTER["edit"]))

    def test_grant_adds_only_edit_before_its_expiry(self):
        grant = Grant("actor-a", "guild-a", "board-a", expires_at=3)
        viewer = replace(AUTHORITY, roles=("viewer",), now=2, grant=grant)
        for action in ("read", "edit"):
            with self.subTest(action=action):
                self.assertEqual(attempt(request(action), viewer, PRIOR),
                                 ("ALLOWED", AFTER[action]))
        for action in ("moderate", "configure"):
            with self.subTest(action=action):
                self.assertDenied(request(action), viewer, "FORBIDDEN")
        self.assertDenied(request("edit"), replace(viewer, roles=()), "FORBIDDEN")

    def test_expired_and_out_of_scope_grants_add_no_permission(self):
        grant = Grant("actor-a", "guild-a", "board-a", expires_at=3)
        viewer = replace(AUTHORITY, roles=("viewer",), grant=grant)
        cases = (
            replace(viewer, now=3),
            replace(viewer, now=4),
            replace(viewer, grant=replace(grant, actor="actor-b")),
            replace(viewer, grant=replace(grant, guild="guild-b")),
            replace(viewer, grant=replace(grant, board="board-b")),
        )
        for authority in cases:
            with self.subTest(authority=authority):
                self.assertDenied(request("edit"), authority, "FORBIDDEN")

    def test_read_restriction_applies_to_every_protected_action(self):
        authority = replace(FULL_AUTHORITY, denied=frozenset({"read"}))
        for action in ACTIONS:
            with self.subTest(action=action):
                self.assertDenied(request(action), authority, "FORBIDDEN")

    def test_edit_restrictions_override_both_role_and_grant(self):
        writer = replace(AUTHORITY, roles=("writer",))
        grant = Grant("actor-a", "guild-a", "board-a", expires_at=3)
        viewer = replace(AUTHORITY, roles=("viewer",), grant=grant)
        hard_denials = (
            {"denied": frozenset({"edit"})},
            {"locked": True},
            {"write_mode": False},
            {"may_edit_object": False},
        )
        for authority in (writer, viewer):
            for changes in hard_denials:
                with self.subTest(roles=authority.roles, changes=changes):
                    restricted = replace(authority, **changes)
                    self.assertDenied(request("edit"), restricted, "FORBIDDEN")
                    self.assertEqual(attempt(request("read"), restricted, PRIOR),
                                     ("ALLOWED", AFTER["read"]))

    def test_unpermitted_control_outcome_is_independent_of_target(self):
        viewer = replace(AUTHORITY, roles=("viewer",))
        for action in ("moderate", "configure"):
            restricted = replace(FULL_AUTHORITY, denied=frozenset({action}))
            for authority in (viewer, restricted):
                cases = (
                    (request(action), authority),
                    (request(action), replace(authority, target_actor=None)),
                    (request(action, target="outside"), authority),
                )
                for message, current in cases:
                    with self.subTest(action=action, message=message, authority=current):
                        self.assertDenied(message, current, "FORBIDDEN")

    def test_revocation_fences_new_edits_and_preserves_earlier_commit(self):
        writer = replace(AUTHORITY, roles=("writer",))
        viewer = replace(AUTHORITY, roles=("viewer",))
        grant = Grant("actor-a", "guild-a", "board-a", expires_at=3)
        for current in (writer, replace(viewer, grant=grant)):
            with self.subTest(roles=current.roles):
                revoked = replace(viewer, generation=current.generation + 1)
                pending = request("edit")

                self.assertDenied(pending, revoked, "POLICY_STALE")
                status, committed = attempt(pending, current, PRIOR)
                self.assertEqual((status, committed), ("ALLOWED", AFTER["edit"]))

                self.assertDenied(pending, revoked, "POLICY_STALE", committed)
                self.assertDenied(request("edit", expected_generation=revoked.generation),
                                  revoked, "FORBIDDEN", committed)

    def test_regrant_requires_a_fresh_edit_at_the_restored_generation(self):
        viewer = replace(AUTHORITY, roles=("viewer",))
        writer = replace(AUTHORITY, roles=("writer",))
        grant = Grant("actor-a", "guild-a", "board-a", expires_at=3)
        for previous in (writer, replace(viewer, grant=grant)):
            with self.subTest(roles=previous.roles):
                prepared = request("edit", expected_generation=previous.generation)
                self.assertEqual(attempt(prepared, previous, PRIOR),
                                 ("ALLOWED", AFTER["edit"]))

                revoked = replace(viewer, generation=previous.generation + 1)
                revoked_intent = request("edit", expected_generation=revoked.generation)
                self.assertDenied(revoked_intent, revoked, "FORBIDDEN")

                restored = replace(previous, generation=revoked.generation + 1)
                self.assertDenied(prepared, restored, "POLICY_STALE")
                self.assertDenied(revoked_intent, restored, "POLICY_STALE")
                fresh = request("edit", expected_generation=restored.generation)
                self.assertEqual(attempt(fresh, restored, PRIOR),
                                 ("ALLOWED", AFTER["edit"]))

    def test_release_rechecks_current_session_after_an_earlier_read(self):
        message = request("read")
        status, released = attempt(message, FULL_AUTHORITY, PRIOR)
        self.assertEqual((status, released), ("ALLOWED", AFTER["read"]))
        for changes, expected in (
            ({"session_live": False}, "UNAUTHENTICATED"),
            ({"member": False}, "NOT_FOUND"),
            ({"denied": frozenset({"read"})}, "FORBIDDEN"),
        ):
            with self.subTest(changes=changes):
                revoked = replace(FULL_AUTHORITY, generation=1, **changes)
                self.assertDenied(message, revoked, expected, released)


if __name__ == "__main__":
    unittest.main()
