"""Offline topology and promotion decisions for GB-T10.S1 v1."""

from dataclasses import dataclass, replace
import re
import unittest


ENVIRONMENT_TOPOLOGY = {
    "development": ("local-linux", ()),
    "staging": ("godaddy-linux-vps", (80, 443)),
    "production": ("godaddy-linux-vps", (80, 443)),
}
RELEASE_DIGEST = re.compile(r"sha256:[0-9a-f]{64}")
UNROUTED = "unrouted"


@dataclass(frozen=True)
class Topology:
    version: int
    environment: str
    host: str
    public_http_ports: tuple[int, ...]
    websocket_edge: str
    api_listener: str
    sql_listener: str
    asset_storage: str
    secret_scope: str


def topology_errors(topology: Topology) -> tuple[str, ...]:
    """Return only invalid field names for this topology projection."""
    invalid = []
    if type(topology.version) is not int or topology.version != 1:
        invalid.append("version")
    environment = topology.environment
    if not isinstance(environment, str) or environment not in ENVIRONMENT_TOPOLOGY:
        invalid.append("environment")
    else:
        host, ports = ENVIRONMENT_TOPOLOGY[environment]
        if topology.host != host:
            invalid.append("host")
        if topology.public_http_ports != ports or any(
            type(port) is not int for port in topology.public_http_ports
        ):
            invalid.append("public_http_ports")
    if topology.websocket_edge != "nginx":
        invalid.append("websocket_edge")
    if topology.api_listener not in ("loopback", "private-network"):
        invalid.append("api_listener")
    if topology.sql_listener not in ("unix-socket", "private-network"):
        invalid.append("sql_listener")
    if topology.asset_storage != "persistent-private":
        invalid.append("asset_storage")
    if topology.secret_scope != "runtime-only":
        invalid.append("secret_scope")
    return tuple(sorted(invalid))


@dataclass(frozen=True)
class Promotion:
    version: int
    environment: str
    candidate: str
    previous: str | None
    staging_pass: str | None
    verified_recovery_cut: bool | None
    pre_switch_ready: bool | None
    observed_active: str | None
    compatible_previous: bool | None
    previous_ready: bool | None
    event: str


def decide_promotion(promotion: Promotion) -> str:
    """Return a decision from synthetic, already-collected observations."""
    previous = promotion.previous
    first_release = previous is None
    digests = (promotion.candidate,) if first_release else (promotion.candidate, previous)
    if (
        type(promotion.version) is not int
        or promotion.version != 1
        or promotion.environment not in ("staging", "production")
        or promotion.event not in ("promote", "interrupted", "failed")
        or promotion.candidate == previous
        or not all(
            isinstance(digest, str) and RELEASE_DIGEST.fullmatch(digest)
            for digest in digests
        )
    ):
        return "CONFIG_INVALID"
    expected_route = UNROUTED if first_release else previous
    if promotion.observed_active not in (expected_route, promotion.candidate):
        return "RECONCILE_ROUTE"
    if promotion.event in ("interrupted", "failed"):
        if (
            first_release
            or promotion.compatible_previous is not True
            or promotion.previous_ready is not True
        ):
            return "HOLD_FOR_RECOVERY"
        if promotion.observed_active == previous:
            return "KEEP_PREVIOUS"
        return "ROLL_BACK_BINARY"
    if promotion.observed_active == promotion.candidate:
        return "VERIFY_CANDIDATE"
    if (
        promotion.verified_recovery_cut is not True
        or promotion.pre_switch_ready is not True
        or (not first_release and promotion.compatible_previous is not True)
    ):
        return "PREREQUISITE_UNAVAILABLE"
    if promotion.environment == "production" and promotion.staging_pass != promotion.candidate:
        return "PREREQUISITE_UNAVAILABLE"
    return "READY_TO_SWITCH"


@dataclass(frozen=True)
class RecoveryEvidence:
    previous: str | None
    observed_active: str | None
    compatible_previous: bool | None
    previous_ready: bool | None
    candidate_admission_stopped: bool | None
    candidate_quiescent: bool | None
    admitted_work: frozenset[str] | None
    settled_work: frozenset[str]
    commit_unknown_work: frozenset[str]


def recovery_complete(evidence: RecoveryEvidence) -> bool:
    """Evaluate in-memory evidence for replacement recovery or first-release isolation."""
    if evidence.previous is None:
        route_verified = evidence.observed_active == UNROUTED
    else:
        route_verified = (
            evidence.observed_active == evidence.previous
            and evidence.compatible_previous is True
            and evidence.previous_ready is True
        )
    # Commit-unknown entries represent work with retained, scoped retry evidence.
    accounted_work = evidence.settled_work | evidence.commit_unknown_work
    return (
        route_verified
        and evidence.candidate_admission_stopped is True
        and evidence.candidate_quiescent is True
        and evidence.admitted_work == accounted_work
        and evidence.settled_work.isdisjoint(evidence.commit_unknown_work)
    )


STAGING = Topology(
    version=1,
    environment="staging",
    host="godaddy-linux-vps",
    public_http_ports=(80, 443),
    websocket_edge="nginx",
    api_listener="loopback",
    sql_listener="unix-socket",
    asset_storage="persistent-private",
    secret_scope="runtime-only",
)
PREVIOUS = "sha256:" + "a" * 64
CANDIDATE = "sha256:" + "b" * 64
UNEXPECTED = "sha256:" + "c" * 64
READY = Promotion(
    version=1,
    environment="production",
    candidate=CANDIDATE,
    previous=PREVIOUS,
    staging_pass=CANDIDATE,
    verified_recovery_cut=True,
    pre_switch_ready=True,
    observed_active=PREVIOUS,
    compatible_previous=True,
    previous_ready=True,
    event="promote",
)
FIRST_RELEASE = replace(
    READY, previous=None, observed_active=UNROUTED,
    compatible_previous=None, previous_ready=None,
)


class TopologyTests(unittest.TestCase):
    def test_development_staging_and_production(self):
        development = replace(
            STAGING, environment="development", host="local-linux", public_http_ports=()
        )
        production = replace(
            STAGING, environment="production", api_listener="private-network",
            sql_listener="private-network",
        )
        for topology in (development, STAGING, production):
            with self.subTest(environment=topology.environment):
                self.assertEqual(topology_errors(topology), ())

    def test_invalid_or_nonprivate_topology(self):
        for field, value in (
            ("version", 2),
            ("version", True),
            ("environment", "other"),
            ("host", "managed-node"),
            ("public_http_ports", (80,)),
            ("public_http_ports", (80, 443, 3306)),
            ("public_http_ports", (80.0, 443)),
            ("websocket_edge", "direct"),
            ("api_listener", "public"),
            ("sql_listener", "public"),
            ("asset_storage", "ephemeral-private"),
            ("asset_storage", "persistent-public"),
            ("secret_scope", "build-image"),
        ):
            with self.subTest(field=field, value=value):
                self.assertEqual(topology_errors(replace(STAGING, **{field: value})), (field,))

    def test_diagnostics_contain_only_sorted_field_names(self):
        invalid = replace(STAGING, environment="development", secret_scope="unexpected-value")
        self.assertEqual(topology_errors(invalid), ("host", "public_http_ports", "secret_scope"))


class PromotionTests(unittest.TestCase):
    def test_ready_to_switch_and_repeated_promotion(self):
        self.assertEqual(decide_promotion(READY), "READY_TO_SWITCH")
        switched = replace(READY, observed_active=CANDIDATE, pre_switch_ready=None)
        self.assertEqual(decide_promotion(switched), "VERIFY_CANDIDATE")

    def test_staging_can_admit_rehearsal_traffic_before_staging_pass(self):
        staging = replace(READY, environment="staging", staging_pass=None)
        self.assertEqual(decide_promotion(staging), "READY_TO_SWITCH")
        unready = replace(staging, pre_switch_ready=False)
        self.assertEqual(decide_promotion(unready), "PREREQUISITE_UNAVAILABLE")

    def test_invalid_configuration_has_precedence(self):
        for changes in (
            {"version": 2},
            {"version": True},
            {"environment": "development"},
            {"event": "other"},
            {"candidate": None},
            {"candidate": PREVIOUS},
            {"candidate": "sha256:" + "b" * 63},
            {"previous": ""},
            {"previous": "sha256:" + "A" * 64},
            {"previous": PREVIOUS + "\n"},
        ):
            with self.subTest(changes=changes):
                rejected = replace(READY, observed_active=None, **changes)
                self.assertEqual(decide_promotion(rejected), "CONFIG_INVALID")

    def test_missing_prerequisite_prevents_switch(self):
        for field, value in (
            ("staging_pass", PREVIOUS),
            ("staging_pass", None),
            ("verified_recovery_cut", False),
            ("verified_recovery_cut", None),
            ("pre_switch_ready", False),
            ("pre_switch_ready", None),
            ("compatible_previous", False),
            ("compatible_previous", None),
        ):
            with self.subTest(field=field, value=value):
                blocked = replace(READY, **{field: value})
                self.assertEqual(decide_promotion(blocked), "PREREQUISITE_UNAVAILABLE")

    def test_unknown_or_unexpected_route_requires_reconciliation(self):
        for event in ("promote", "interrupted", "failed"):
            for observed in (None, UNEXPECTED, UNROUTED):
                with self.subTest(event=event, observed=observed):
                    unknown = replace(
                        READY, event=event, observed_active=observed, compatible_previous=None
                    )
                    self.assertEqual(decide_promotion(unknown), "RECONCILE_ROUTE")

    def test_interruption_or_failure_with_compatible_previous_release(self):
        for event in ("interrupted", "failed"):
            before_switch = replace(READY, event=event, pre_switch_ready=False)
            after_switch = replace(before_switch, observed_active=CANDIDATE)
            with self.subTest(event=event):
                self.assertEqual(decide_promotion(before_switch), "KEEP_PREVIOUS")
                self.assertEqual(decide_promotion(after_switch), "ROLL_BACK_BINARY")

    def test_incompatible_or_unknown_previous_release_holds_for_recovery(self):
        for event in ("interrupted", "failed"):
            for observed in (PREVIOUS, CANDIDATE):
                for compatible in (False, None):
                    with self.subTest(event=event, observed=observed, compatible=compatible):
                        blocked = replace(
                            READY, event=event, observed_active=observed,
                            compatible_previous=compatible,
                        )
                        self.assertEqual(decide_promotion(blocked), "HOLD_FOR_RECOVERY")

    def test_first_release_requires_verified_empty_route(self):
        for environment, staging_pass in (("staging", None), ("production", CANDIDATE)):
            first = replace(FIRST_RELEASE, environment=environment, staging_pass=staging_pass)
            for observed, expected in (
                (UNROUTED, "READY_TO_SWITCH"),
                (None, "RECONCILE_ROUTE"),
                (UNEXPECTED, "RECONCILE_ROUTE"),
                (CANDIDATE, "VERIFY_CANDIDATE"),
            ):
                with self.subTest(environment=environment, observed=observed):
                    self.assertEqual(
                        decide_promotion(replace(first, observed_active=observed)), expected
                    )

    def test_first_release_keeps_readiness_recovery_and_staging_gates(self):
        for environment, staging_pass in (("staging", None), ("production", CANDIDATE)):
            first = replace(FIRST_RELEASE, environment=environment, staging_pass=staging_pass)
            for field in ("pre_switch_ready", "verified_recovery_cut"):
                for value in (False, None):
                    with self.subTest(environment=environment, field=field, value=value):
                        blocked = replace(first, **{field: value})
                        self.assertEqual(decide_promotion(blocked), "PREREQUISITE_UNAVAILABLE")
        for staging_pass in (None, UNEXPECTED):
            with self.subTest(staging_pass=staging_pass):
                blocked = replace(FIRST_RELEASE, staging_pass=staging_pass)
                self.assertEqual(decide_promotion(blocked), "PREREQUISITE_UNAVAILABLE")

    def test_first_release_interruption_requires_isolation(self):
        for event in ("interrupted", "failed"):
            for observed, expected in (
                (UNROUTED, "HOLD_FOR_RECOVERY"),
                (CANDIDATE, "HOLD_FOR_RECOVERY"),
                (None, "RECONCILE_ROUTE"),
            ):
                with self.subTest(event=event, observed=observed):
                    failed = replace(
                        FIRST_RELEASE, event=event, observed_active=observed,
                        compatible_previous=True, previous_ready=True,
                    )
                    self.assertEqual(decide_promotion(failed), expected)

    def test_compatible_but_unready_previous_release_holds_for_recovery(self):
        for environment in ("staging", "production"):
            for observed in (PREVIOUS, CANDIDATE):
                for ready in (False, None):
                    with self.subTest(environment=environment, observed=observed, ready=ready):
                        blocked = replace(
                            READY, environment=environment, event="interrupted",
                            observed_active=observed, previous_ready=ready,
                        )
                        self.assertEqual(decide_promotion(blocked), "HOLD_FOR_RECOVERY")


class RecoveryCompletionTests(unittest.TestCase):
    complete = RecoveryEvidence(
        previous=PREVIOUS,
        observed_active=PREVIOUS,
        compatible_previous=True,
        previous_ready=True,
        candidate_admission_stopped=True,
        candidate_quiescent=True,
        admitted_work=frozenset({"accepted-operation", "commit-unknown-operation"}),
        settled_work=frozenset({"accepted-operation"}),
        commit_unknown_work=frozenset({"commit-unknown-operation"}),
    )

    def test_previous_route_with_active_candidate_work_is_incomplete(self):
        interrupted = replace(READY, event="interrupted", observed_active=PREVIOUS)
        self.assertEqual(decide_promotion(interrupted), "KEEP_PREVIOUS")
        draining = replace(self.complete, candidate_quiescent=False)
        self.assertFalse(recovery_complete(draining))
        self.assertTrue(recovery_complete(self.complete))

    def test_missing_or_conflicting_work_evidence_blocks_completion(self):
        for changes in (
            {"admitted_work": None},
            {"settled_work": frozenset()},
            {"commit_unknown_work": frozenset()},
            {"commit_unknown_work": frozenset({"commit-unknown-operation", "accepted-operation"})},
            {"commit_unknown_work": frozenset({"commit-unknown-operation", "foreign-operation"})},
        ):
            with self.subTest(changes=changes):
                self.assertFalse(recovery_complete(replace(self.complete, **changes)))
        empty = replace(
            self.complete, admitted_work=frozenset(), settled_work=frozenset(),
            commit_unknown_work=frozenset(),
        )
        self.assertTrue(recovery_complete(empty))
        self.assertFalse(recovery_complete(replace(empty, admitted_work=None)))

    def test_recovery_requires_verified_route_and_candidate_fence(self):
        for field, value in (
            ("observed_active", CANDIDATE),
            ("observed_active", None),
            ("previous_ready", False),
            ("compatible_previous", None),
            ("candidate_admission_stopped", False),
            ("candidate_admission_stopped", None),
            ("candidate_quiescent", None),
        ):
            with self.subTest(field=field, value=value):
                self.assertFalse(recovery_complete(replace(self.complete, **{field: value})))

    def test_first_release_failure_requires_isolation_and_work_accounting(self):
        isolated = replace(
            self.complete, previous=None, observed_active=UNROUTED,
            compatible_previous=None, previous_ready=None,
        )
        self.assertTrue(recovery_complete(isolated))
        for changes in (
            {"observed_active": None},
            {"observed_active": CANDIDATE},
            {"candidate_admission_stopped": False},
            {"candidate_quiescent": False},
            {"commit_unknown_work": frozenset()},
        ):
            with self.subTest(changes=changes):
                self.assertFalse(recovery_complete(replace(isolated, **changes)))
