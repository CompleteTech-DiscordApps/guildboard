"""Offline GB-T11.04.01.T1 rehearsal of the GB-T11.S1 on-call handoff.

One exercise covers one active breach per incident key. The caller supplies
all timing and routing choices in relative integer ticks. These fixture bounds
limit replay work. They set no operational policy and no page is sent.
"""

from collections.abc import Sequence
import re
from typing import NamedTuple


MAX_RECORDS = 256  # per input collection
MAX_STEPS = 16
MAX_TICK = 1_000_000


class Incident(NamedTuple):
    """Synthetic T11 deduplication key. Zero denotes no journey or aggregate cohort."""

    rule: int
    deployment: int
    profile: int
    journey: int
    cohort: int


class Page(NamedTuple):
    incident: Incident
    at: int


class Shift(NamedTuple):
    tier: int
    role: str
    start: int
    end: int


class Step(NamedTuple):
    tier: int
    offset: int


class Acknowledgement(NamedTuple):
    incident: Incident
    step: int
    role: str
    at: int


class Handoff(NamedTuple):
    step: int
    tier: int
    due: int
    deadline: int
    coverage: str
    role: str | None
    acknowledged_at: int | None
    overdue: bool


class IncidentReport(NamedTuple):
    first_trigger: int
    handoffs: tuple[Handoff, ...]
    paging: str
    alert_open: bool


def _records(rows, kind, limit=MAX_RECORDS):
    if (type(rows) not in (list, tuple) or len(rows) > limit
            or any(type(row) is not kind for row in rows)):
        raise ValueError(f"invalid {kind.__name__} records")


def _tick(value):
    return type(value) is int and 0 <= value <= MAX_TICK


def _symbol(value, minimum=1):
    return type(value) is int and minimum <= value <= 255


def _role(value):
    return type(value) is str and re.fullmatch(r"role_[A-Z]", value) is not None


def _incident(key):
    return (type(key) is Incident and _symbol(key.rule) and _symbol(key.deployment)
            and _symbol(key.profile) and _symbol(key.journey, 0) and _symbol(key.cohort, 0))


def _duty(coverage, tier, due):
    roles = [shift.role for shift in coverage
             if shift.tier == tier and shift.start <= due < shift.end]
    if not roles:
        return "gap", None
    if len(roles) > 1:
        return "ambiguous", None
    return "covered", roles[0]


def rehearse_incident_rota_v1(
    *,
    coverage: Sequence[Shift],
    schedule: Sequence[Step],
    pages: Sequence[Page],
    acknowledgements: Sequence[Acknowledgement],
    exhaust_after: int,
    as_of: int,
) -> dict[Incident, IncidentReport]:
    """Replay supplied lists or tuples through the inclusive observation tick.

    Incident symbols and tiers are 1..255, with the zero exceptions on Incident.
    Duty roles are role_A through role_Z. Shifts are [start, end). A step uses
    the sole assignment at its due tick, even if a shift changes afterwards.

    Schedule positions are one-based routing steps. Offsets increase from the
    earliest page for each incident. Each response window includes its due tick
    and excludes the next offset, or exhaust_after for the final step. Only a
    matching incident, step and assigned role within this window can stop
    escalation. Acknowledgement supplies no recovery evidence.

    All ticks, including the last deadline, must fit in 0..MAX_TICK. Invalid
    input raises ValueError. Future observations are validated but have no
    effect yet. No state carries between exercises.
    """
    _records(coverage, Shift)
    _records(schedule, Step, MAX_STEPS)
    _records(pages, Page)
    _records(acknowledgements, Acknowledgement)
    if not _tick(as_of) or not _tick(exhaust_after):
        raise ValueError("invalid exercise clock")
    for shift in coverage:
        if not (_symbol(shift.tier) and _role(shift.role)
                and _tick(shift.start) and _tick(shift.end) and shift.start < shift.end):
            raise ValueError("invalid shift")
    if not schedule or any(not _symbol(s.tier) or not _tick(s.offset) for s in schedule):
        raise ValueError("invalid schedule")
    deadlines = [step.offset for step in schedule[1:]] + [exhaust_after]
    windows = tuple(zip(schedule, deadlines, strict=True))
    if any(step.offset >= end for step, end in windows):
        raise ValueError("invalid schedule boundaries")

    triggers = {}
    for page in pages:
        if not _incident(page.incident) or not _tick(page.at):
            raise ValueError("invalid page")
        triggers[page.incident] = min(page.at, triggers.get(page.incident, page.at))
    if any(first + exhaust_after > MAX_TICK for first in triggers.values()):
        raise ValueError("final deadline exceeds exercise clock")

    answers = {}
    for ack in acknowledgements:
        if not (_incident(ack.incident) and type(ack.step) is int and 1 <= ack.step <= MAX_STEPS
                and _role(ack.role) and _tick(ack.at)):
            raise ValueError("invalid acknowledgement")
        if ack.at <= as_of:
            answers.setdefault((ack.incident, ack.step, ack.role), []).append(ack.at)

    reports = {}
    for incident, first in sorted(triggers.items()):
        if first > as_of:
            continue
        handoffs = []
        paging = "exhausted" if as_of >= first + exhaust_after else "waiting"
        for number, (step, end) in enumerate(windows, 1):
            due = first + step.offset
            if due > as_of:
                break
            deadline = first + end
            status, role = _duty(coverage, step.tier, due)
            times = answers.get((incident, number, role), ())
            answer = min((at for at in times if due <= at < deadline), default=None)
            overdue = answer is None and as_of >= deadline
            handoffs.append(Handoff(number, step.tier, due, deadline, status, role, answer, overdue))
            if answer is not None:
                paging = "acknowledged"
                break
        reports[incident] = IncidentReport(first, tuple(handoffs), paging, alert_open=True)
    return reports
