"""Summarize bounded synthetic generator scheduling lag for GB-T12 offline trials.

Times are integer nanoseconds from one declared monotonic clock domain. This
module observes supplied schedules and starts; it does not create workloads,
measure service latency, or decide whether a run passes a target.
"""
from dataclasses import dataclass


MAX_OBSERVATIONS = 100_000
MAX_TIME_NS = 2**63 - 1
MAX_IDENTIFIER_LENGTH = 128
PHASES = ("warmup", "steady")
DEFAULT_PERCENTILES = (50, 95, 99)


@dataclass(frozen=True)
class Observation:
    """One offered command and its optional start, all times in nanoseconds."""

    generator: str
    command_id: str
    command: str
    phase: str
    clock_domain: str
    planned_ns: int
    started_ns: int | None


def _identifier(value):
    return (type(value) is str and 1 <= len(value) <= MAX_IDENTIFIER_LENGTH
            and value.strip() == value)


def _nearest_rank(values, percentile):
    """Return the nearest-rank percentile from a nonempty sorted sequence."""
    rank = (percentile * len(values) + 99) // 100
    return values[rank - 1]


def summarize_generator_lag(observations, *, known_commands, clock_domain,
                             percentiles=DEFAULT_PERCENTILES):
    """Return offered/start counts and nearest-rank lag percentiles per generator.

    `observations` is a sequence of :class:`Observation` values. Each
    `(generator, command_id)` pair identifies one offered command; command IDs
    may be reused by different generators. `known_commands` is the set of
    allowed command names and every observation must use `clock_domain`.
    `started_ns=None` retains an offered but unstarted command in its phase's
    counts. Lag is `started_ns - planned_ns`; negative lag is invalid.

    The result has separate `warmup` and `steady` records for each generator.
    Each phase contains `offered`, `started`, `unstarted`, and `lag_percentiles_ns`
    (a string-keyed mapping for the requested percentiles). Empty start sets
    have an empty percentile mapping. Input validation is atomic: invalid input
    raises ValueError before a result is returned.
    """
    if (type(observations) not in (tuple, list)
            or len(observations) > MAX_OBSERVATIONS):
        raise ValueError("observations")
    if (type(known_commands) not in (set, frozenset) or not known_commands
            or any(not _identifier(command) for command in known_commands)):
        raise ValueError("known_commands")
    if not _identifier(clock_domain):
        raise ValueError("clock_domain")
    if (type(percentiles) not in (tuple, list) or not percentiles
            or any(type(p) is not int or not 1 <= p <= 100 for p in percentiles)
            or len(set(percentiles)) != len(percentiles)):
        raise ValueError("percentiles")

    seen = set()
    generators = {}
    for item in observations:
        if type(item) is not Observation:
            raise ValueError("observation")
        if (not _identifier(item.generator) or not _identifier(item.command_id)
                or not _identifier(item.command) or item.command not in known_commands
                or item.phase not in PHASES or type(item.phase) is not str
                or not _identifier(item.clock_domain)
                or item.clock_domain != clock_domain):
            raise ValueError("observation fields")
        if (type(item.planned_ns) is not int or not 0 <= item.planned_ns <= MAX_TIME_NS
                or (item.started_ns is not None and
                    (type(item.started_ns) is not int
                     or not 0 <= item.started_ns <= MAX_TIME_NS))):
            raise ValueError("time")
        if item.started_ns is not None and item.started_ns < item.planned_ns:
            raise ValueError("negative lag")
        key = (item.generator, item.command_id)
        if key in seen:
            raise ValueError("duplicate start or offered command")
        seen.add(key)
        phases = generators.setdefault(item.generator, {
            phase: {"offered": 0, "started": 0, "unstarted": 0, "lags": []}
            for phase in PHASES
        })
        row = phases[item.phase]
        row["offered"] += 1
        if item.started_ns is None:
            row["unstarted"] += 1
        else:
            row["started"] += 1
            row["lags"].append(item.started_ns - item.planned_ns)

    result = {}
    for generator in sorted(generators):
        result[generator] = {}
        for phase in PHASES:
            row = generators[generator][phase]
            values = sorted(row["lags"])
            result[generator][phase] = {
                "offered": row["offered"],
                "started": row["started"],
                "unstarted": row["unstarted"],
                "lag_percentiles_ns": {
                    str(p): _nearest_rank(values, p) for p in percentiles
                } if values else {},
            }
    return result
