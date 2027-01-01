"""Offline GB-T11.S1 board-open indicator for one synthetic launch.

The caller supplies trusted eligibility, cut selections and observations.
Tokens stand for synthetic identities only. A version represents the exact
verified immutable bytes for that asset, including length and digest. Even a
warm hit means current scoped verification at the indicated tick (ADR 0200).
This fixture performs no reads, authorization, collection or metric export.
"""

from dataclasses import dataclass, field
from itertools import groupby
from operator import attrgetter

from scripts.verification.t11_histogram_bounds import MAX_SAFE_INTEGER


# Fixture work limits. The inclusive journey trial comes from GB-T11.S1.
MAX_CUTS = 64
MAX_REQUIRED = 4096
MAX_EVENTS = 16_384
TRIAL_DEADLINE_MS = 5000

Asset = tuple[str, str]  # scoped asset ID and version
_PROFILES = ("in_profile", "abuse", "unsupported", "out_of_profile", "unknown")
_PRECEDENCE = {"ready": 0, "warm_hit": 0, "dependency_failed": 1, "invalidated": 2}


@dataclass(frozen=True)
class Scope:
    guild: str
    board: str
    journey: str


@dataclass(frozen=True)
class Launch:
    scope: Scope
    at_ms: int
    clock_id: str
    cohort: str
    authorization: str
    profile: str


@dataclass(frozen=True)
class Cut:
    scope: Scope
    lineage: str
    revision: int


@dataclass(frozen=True)
class Manifest:
    """Select this cut, replacing both board and asset evidence at this tick."""

    cut: Cut
    at_ms: int
    clock_id: str
    required: tuple[Asset, ...]


@dataclass(frozen=True)
class Observation:
    """A board observation when asset is None, otherwise one asset version.

    Within a cut, attempts increase separately for the board and each asset.
    A failed or invalidated attempt needs a fresh attempt to become usable.
    """

    cut: Cut
    at_ms: int
    clock_id: str
    state: str
    asset: Asset | None = None
    attempt: int = 0

    @property
    def priority(self):
        # Terminal evidence takes precedence over readiness for one attempt.
        return self.attempt, _PRECEDENCE[self.state]


@dataclass
class _Window:
    """Active interval of one cut, including only matching observations."""

    start_ms: int
    required: set[Asset]
    end_ms: int = MAX_SAFE_INTEGER + 1
    events: list[Observation] = field(default_factory=list)


def _token(value):
    return type(value) is str and 1 <= len(value) <= 128 and value.strip() == value


def _number(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_INTEGER


def _scope(value):
    return (type(value) is Scope and _token(value.guild)
            and _token(value.board) and _token(value.journey))


def _asset(value):
    return type(value) is tuple and len(value) == 2 and all(map(_token, value))


def _validate(launch, manifests, observations, complete):
    if (type(launch) is not Launch or not _scope(launch.scope)
            or not _number(launch.at_ms) or not _token(launch.clock_id)
            or type(launch.cohort) is not str or launch.cohort not in ("cold", "warm", "unknown")
            or type(launch.authorization) is not str
            or launch.authorization not in ("allowed", "denied", "unknown")
            or type(launch.profile) is not str or launch.profile not in _PROFILES
            or type(complete) is not bool):
        raise ValueError("invalid launch evidence")
    if (type(manifests) not in (tuple, list) or len(manifests) > MAX_CUTS
            or type(observations) not in (tuple, list) or len(observations) > MAX_EVENTS):
        raise ValueError("invalid board-open batch")

    # Validate before hashing or comparing replays (True == 1 in Python).
    for rows, kind in ((manifests, Manifest), (observations, Observation)):
        for row in rows:
            if (type(row) is not kind or type(row.cut) is not Cut or not _scope(row.cut.scope)
                    or not _token(row.cut.lineage) or not _number(row.cut.revision)
                    or not _token(row.clock_id) or not _number(row.at_ms)):
                raise ValueError("invalid cut or timing evidence")
    for row in manifests:
        if (row.cut.scope != launch.scope or type(row.required) is not tuple
                or len(row.required) > MAX_REQUIRED or not all(map(_asset, row.required))
                or len({key for key, _ in row.required}) != len(row.required)):
            raise ValueError("invalid required asset manifest")
    for row in observations:
        if (type(row.state) is not str or row.state not in _PRECEDENCE or not _number(row.attempt)
                or (row.asset is not None and not _asset(row.asset))
                or (row.asset is None and row.state == "warm_hit")):
            raise ValueError("invalid board-open observation")


def _eligibility(launch):
    if launch.authorization == "denied":
        return "excluded_denied"
    if launch.profile in ("abuse", "unsupported", "out_of_profile"):
        return "excluded_" + launch.profile
    if launch.authorization == "unknown" or launch.profile == "unknown":
        return "unknown_eligibility"
    return None


def _cut_windows(launch, manifests):
    """Index non-overlapping cuts in selection order. Never revive a lineage."""
    windows = {}
    retired = set()
    previous = None
    for row in sorted(set(manifests), key=attrgetter("at_ms")):
        cut = row.cut
        if row.at_ms < launch.at_ms or cut in windows or cut.lineage in retired:
            raise ValueError("invalid cut selection")
        if previous:
            if row.at_ms == previous.at_ms:
                raise ValueError("ambiguous cut replacement")
            if previous.cut.lineage != cut.lineage:
                retired.add(previous.cut.lineage)
            elif cut.revision <= previous.cut.revision:
                raise ValueError("stale cut replacement")
            windows[previous.cut].end_ms = row.at_ms
        windows[cut] = _Window(row.at_ms, set(row.required))
        previous = row
    return windows


def _first_overlap(window):
    """Sweep simultaneous changes as one tick, with no transient success."""
    latest = {}
    ready = set()
    by_time = attrgetter("at_ms")
    for tick, changes in groupby(sorted(window.events, key=by_time), by_time):
        for event in changes:
            item = event.asset
            previous = latest.get(item)
            if previous and event.priority <= previous.priority:
                continue
            latest[item] = event
            if event.state in ("ready", "warm_hit"):
                ready.add(item)
            else:
                ready.discard(item)
        if len(ready) == len(window.required) + 1:  # includes the board
            return tick, len(window.required), 0, False

    failed = {item for item, event in latest.items() if event.state == "dependency_failed"}
    return None, len(ready - {None}), len(failed - {None}), bool(failed)


def evaluate_t11_board_open_assets_v1(
    launch: Launch,
    manifests: list[Manifest] | tuple[Manifest, ...],
    observations: list[Observation] | tuple[Observation, ...],
    *,
    complete_through_deadline: bool = False,
) -> dict:
    """Evaluate one original launch, retaining its cache cohort and clock.

    Supply the selected manifests and observations in any order. Each cut
    owns [selection, next selection). Its unique required IDs inherit the
    cut's scope. Other versions, optional assets and foreign observations
    cannot contribute. A missing manifest differs from an explicit empty one.
    Use nonnegative integer milliseconds on the launch's monotonic origin.

    Count assets at the first overlap or, absent that, on the last cut.
    Missing excludes known failures. Only independent, continuous evidence
    through the inclusive deadline can turn absence alone into a timeout.
    Malformed or contradictory inputs raise ValueError without echoing data.
    """
    _validate(launch, manifests, observations, complete_through_deadline)
    exclusion = _eligibility(launch)
    unique = set(observations)
    result = {
        "cohort": launch.cohort, "outcome": exclusion or "unknown",
        "eligible": int(exclusion is None), "reason": exclusion or "coverage_unknown",
        "usable_ms": None, "elapsed_ms": None,
        "required_count": 0, "ready_count": 0, "failed_count": 0, "missing_count": 0,
        "duplicate_count": len(observations) - len(unique), "ignored_count": 0,
    }
    if exclusion or not manifests:
        return result

    if any(row.clock_id != launch.clock_id for row in manifests):
        result["reason"] = "incomparable_clocks"
        return result
    windows = _cut_windows(launch, manifests)
    mixed_clocks = False
    for event in unique:
        window = windows.get(event.cut)
        if window is None or (event.asset is not None and event.asset not in window.required):
            result["ignored_count"] += 1
        elif event.clock_id != launch.clock_id:
            mixed_clocks = True
        elif event.at_ms < launch.at_ms:
            raise ValueError("observation precedes launch")
        elif not window.start_ms <= event.at_ms < window.end_ms:
            result["ignored_count"] += 1
        else:
            window.events.append(event)
    if mixed_clocks:
        result["reason"] = "incomparable_clocks"
        return result

    for window in windows.values():
        count = len(window.required)
        tick, ready, failed, blocked = _first_overlap(window)
        result.update(required_count=count, ready_count=ready, failed_count=failed,
                      missing_count=count - ready - failed)
        if tick is not None:
            elapsed = tick - launch.at_ms
            timely = elapsed <= TRIAL_DEADLINE_MS
            result.update(usable_ms=tick, elapsed_ms=elapsed,
                          outcome="good" if timely else "bad",
                          reason="success" if timely else "deadline_elapsed")
            return result

    if blocked:
        result.update(outcome="bad", reason="dependency_unavailable")
    elif complete_through_deadline:
        result.update(outcome="bad", reason="deadline_elapsed")
    return result
