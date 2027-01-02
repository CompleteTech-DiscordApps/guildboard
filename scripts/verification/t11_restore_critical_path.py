"""Explain measured work in a synthetic T11 drill using only supplied links.

A link records that a child waited for the end of a particular attempt. That
end can be an interruption before a retry. The graph says nothing about which
steps a restore must perform, whether they succeeded or whether RTO was met.
"""

from dataclasses import dataclass
from graphlib import CycleError, TopologicalSorter

from scripts.verification.t11_restore_stage_overlap import STAGES, Interval, summarize


MAX_ATTEMPTS = 4096
MAX_LINKS = 16384


@dataclass(frozen=True)
class Work:
    """Work through the designated finish with measured durations held fixed.

    total_ms counts each required attempt once, including parallel work.
    path and stages give the attempt IDs and stage names in chain order.
    The longest path excludes gaps. Ties use the lexicographically first tuple
    of attempt IDs. Every attempt on any longest path has zero slack_ms.
    observed_slack_ms instead measures how much later each observed end could
    be with the same finish time if downstream gaps can be consumed. These
    margins apply to individual attempts and cannot be added together.
    """

    path: tuple[str, ...]
    stages: tuple[str, ...]
    longest_ms: int
    total_ms: int
    slack_ms: dict[str, int]
    observed_slack_ms: dict[str, int]

    @property
    def critical_attempts(self) -> tuple[str, ...]:
        return tuple(sorted(name for name, slack in self.slack_ms.items() if slack == 0))


@dataclass(frozen=True)
class Analysis:
    """Observations for the finish and its transitive prerequisites.

    gap_ms is the gap on each link. wait_ms measures the delay after the last
    prerequisite ended, or after trial start for a root. A gap on one incoming
    link may include time spent waiting for another. Elapsed time includes all
    waits from trial start to the recorded end of the finish attempt.
    """

    elapsed_ms: int | None
    duration_ms: dict[str, int | None]
    gap_ms: dict[tuple[str, str], int | None]
    wait_ms: dict[str, int | None]
    interrupted: tuple[str, ...]
    outside_finish: tuple[str, ...]
    work: Work | None

    @property
    def missing_timings(self) -> tuple[str, ...]:
        return tuple(sorted(name for name, ms in self.duration_ms.items() if ms is None))


def _valid_id(value):
    return type(value) is str and 0 < len(value) <= 128 and value.strip() == value


def _graph(attempts, links, finish):
    if type(attempts) is not dict or not 1 <= len(attempts) <= MAX_ATTEMPTS:
        raise ValueError("invalid attempt collection")
    for name, interval in attempts.items():
        if not _valid_id(name) or type(interval) is not Interval:
            raise ValueError("invalid attempt")
        if type(interval.stage) is not str or interval.stage not in STAGES:
            raise ValueError("unsupported stage")
    if not _valid_id(finish) or finish not in attempts:
        raise ValueError("unknown finish attempt")
    if type(links) not in (list, tuple) or len(links) > MAX_LINKS:
        raise ValueError("invalid prerequisite collection")

    incoming = {name: set() for name in attempts}
    for link in links:
        if type(link) not in (tuple, list) or len(link) != 2:
            raise ValueError("expected a prerequisite and child")
        if any(not _valid_id(name) or name not in attempts for name in link):
            raise ValueError("unknown attempt in link")
        parent, child = link
        if parent in incoming[child]:
            raise ValueError("duplicate prerequisite")
        incoming[child].add(parent)

    # Give the result maps a stable iteration order across input permutations.
    parents = {name: sorted(incoming[name]) for name in sorted(attempts)}

    try:
        order = tuple(TopologicalSorter(parents).static_order())
    except CycleError:
        raise ValueError("prerequisite cycle") from None
    required = {finish}
    for name in reversed(order):
        if name in required:
            required.update(parents[name])
    return parents, order, required


def _work(attempts, parents, order, duration, finish):
    # Forward pass gives the longest work ending at each attempt. The reverse
    # pass counts only work still needed after it, so each duration counts once.
    children = {name: [] for name in order}
    through = {}
    for name in order:
        through[name] = duration[name] + max((through[p] for p in parents[name]), default=0)
        for parent in parents[name]:
            children[parent].append(name)

    after = {}
    for name in reversed(order):
        after[name] = max((duration[c] + after[c] for c in children[name]), default=0)

    # Walk one longest path without enumerating exponentially many ties.
    path = []
    choices = [name for name in order if not parents[name]]
    while choices:
        step = min(choices, key=lambda n: (-(duration[n] + after[n]), n))
        path.append(step)
        choices = children[step]

    longest = through[finish]
    deadline = attempts[finish].end_ms
    return Work(
        path=tuple(path),
        stages=tuple(attempts[n].stage for n in path),
        longest_ms=longest,
        total_ms=sum(duration.values()),
        slack_ms={n: longest - through[n] - after[n] for n in order},
        observed_slack_ms={n: deadline - attempts[n].end_ms - after[n] for n in order},
    )


def _check_ordering(start_ms, attempts, parents, order):
    earliest_end = {}
    for name in order:
        attempt = attempts[name]
        # Carry known lower bounds across missing observations. They can
        # disprove an ordering but must never stand in for measured times.
        bound = max((earliest_end[p] for p in parents[name]), default=start_ms)
        for timestamp in (attempt.start_ms, attempt.end_ms):
            if timestamp is not None:
                if timestamp < bound:
                    raise ValueError("child precedes prerequisite completion")
                bound = timestamp
        earliest_end[name] = bound


def _difference(end, start):
    return None if end is None or start is None else end - start


def analyze(start_ms: int, clock_id: str, attempts: dict[str, Interval],
            links: list[tuple[str, str]] | tuple[tuple[str, str], ...],
            finish: str) -> Analysis:
    """Analyze one clock domain, using a unique ID for every attempt and retry.

    Each (prerequisite, child) pair is explicit. Attempts with no path to the
    finish are listed separately and may extend beyond its end. All supplied
    intervals and links must be valid, including those outside the finish.
    Malformed graphs, incomparable clocks and impossible times raise ValueError.

    Both endpoints of every required attempt are needed for work and slack.
    A timed interruption contributes its measured work and remains flagged.
    Missing endpoints leave affected observations and work unknown.
    """
    parents, order, required = _graph(attempts, links, finish)
    outside = tuple(sorted(attempts.keys() - required))
    if outside:
        summarize(start_ms, None, clock_id, tuple(attempts[n] for n in outside))
    required_order = tuple(n for n in order if n in required)
    trial = summarize(start_ms, attempts[finish].end_ms, clock_id,
                      tuple(attempts[n] for n in required_order))
    _check_ordering(start_ms, attempts, parents, order)

    duration = {}
    gaps = {}
    waits = {}
    for name in required_order:
        attempt = attempts[name]
        duration[name] = _difference(attempt.end_ms, attempt.start_ms)
        for parent in parents[name]:
            gaps[parent, name] = _difference(attempt.start_ms, attempts[parent].end_ms)
        ends = [attempts[p].end_ms for p in parents[name]]
        ready = None if None in ends else max(ends, default=start_ms)
        waits[name] = _difference(attempt.start_ms, ready)

    work = None
    if None not in duration.values():
        work = _work(attempts, parents, required_order, duration, finish)
    return Analysis(
        elapsed_ms=trial.elapsed_ms,
        duration_ms=duration,
        gap_ms=gaps,
        wait_ms=waits,
        interrupted=tuple(sorted(n for n in required if attempts[n].status == "interrupted")),
        outside_finish=outside,
        work=work,
    )
