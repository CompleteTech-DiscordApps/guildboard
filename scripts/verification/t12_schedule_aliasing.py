"""Diagnose operation coverage in the T12 offered schedule for GB-T11.02.02.T1.

Run python3 -B -m scripts.verification.t12_schedule_aliasing for fixture JSON.
Only scheduled offers enter the comparison. It makes no inference about starts,
completions, capacity or acceptance.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import replace
from itertools import islice, product
from math import gcd

from scripts.verification.t12_offered_schedule import (
    _CATEGORIES,
    _MATRIX,
    _profiles,
    Offer,
    offered_schedule,
)


Editor = tuple[int, int, int]
MIX_LENGTH = len(_CATEGORIES)
OPERATIONS = tuple(dict.fromkeys(_CATEGORIES))


def _editor(offer: Offer) -> Editor:
    return offer.guild_index, offer.board_index, offer.editor_index


def _valid_editor(editor: Editor) -> bool:
    return (
        isinstance(editor, tuple)
        and len(editor) == 3
        and all(type(index) is int and index >= 0 for index in editor)
    )


def assignment_pairs(
    offers: Iterable[Offer], editors: Sequence[Editor]
) -> Iterator[tuple[Offer, Offer]]:
    """Pair each original offer with a synthetic reassignment in the same round.

    With N editors and M mix slots, each editor advances N slots per round.
    It visits M/g distinct slots before repeating, all in one residue class
    modulo g = gcd(N, M). Shift the roster by one after each such period,
    resetting after g periods. Each editor then visits all M slots in M full
    rounds. Rotate a truncated final round among its present editors only.
    """
    roster = tuple(editors)
    n = len(roster)
    if not n or not all(map(_valid_editor, roster)) or len(set(roster)) != n:
        raise ValueError("expected a nonempty roster of distinct editor triples")

    shared = gcd(n, MIX_LENGTH)
    period = n * (MIX_LENGTH // shared)
    stream = iter(offers)
    start = 0
    previous_deadline = -1
    while batch := tuple(islice(stream, n)):
        shift = (start // period) % shared
        for position, offer in enumerate(batch):
            sequence = start + position
            if (
                not isinstance(offer, Offer)
                or type(offer.sequence) is not int
                or offer.sequence != sequence
                or type(offer.deadline_ns) is not int
                or offer.deadline_ns <= previous_deadline
                or offer.deadline_ns != batch[0].deadline_ns
                or not _valid_editor(_editor(offer))
                or _editor(offer) != roster[position]
                or offer.operation != _CATEGORIES[sequence % MIX_LENGTH]
            ):
                raise ValueError("expected an ordered prefix of the offered schedule")
            guild, board, editor = roster[(position + shift) % len(batch)]
            yield offer, replace(offer, guild_index=guild, board_index=board, editor_index=editor)
        previous_deadline = batch[0].deadline_ns
        start += len(batch)


def _coverage(
    roster: Sequence[Editor], observed: Counter[tuple[Editor, str]], period: int
) -> dict:
    """Summarize the observed prefix alongside the theoretical full-round period."""
    counts = {key: {op: observed[key, op] for op in OPERATIONS} for key in roster}
    return {
        "period_per_editor": period,
        "period_offers": len(counts) * period,
        "totals": {op: sum(row[op] for row in counts.values()) for op in OPERATIONS},
        "missing": {op: sum(row[op] == 0 for row in counts.values()) for op in OPERATIONS},
        "without_create_delete_compound": sum(
            row["create"] == row["delete"] == row["compound"] == 0 for row in counts.values()
        ),
        "editors": [{"editor": key, "counts": row} for key, row in counts.items()],
    }


def analyze_schedule(offers: Iterable[Offer], editors: Sequence[Editor]) -> dict:
    """Count categories for every roster position, including unseen editors.

    The roster gives the full (guild, board, editor) order at each deadline.
    Periods measure mix position recurrence, even if some positions share a
    category. The comparison holds at most one round of offers in memory.
    """
    roster = tuple(editors)
    actual: Counter[tuple[Editor, str]] = Counter()
    rotated: Counter[tuple[Editor, str]] = Counter()
    for original, synthetic in assignment_pairs(offers, roster):
        actual[_editor(original), original.operation] += 1
        rotated[_editor(synthetic), synthetic.operation] += 1

    shared = gcd(len(roster), MIX_LENGTH)
    return {
        "evidence": "fixture",
        "editor_count": len(roster),
        "mix_length": MIX_LENGTH,
        "gcd": shared,
        "offered_count": actual.total(),
        "actual": _coverage(roster, actual, MIX_LENGTH // shared),
        "rotated": _coverage(roster, rotated, MIX_LENGTH),
    }


def registered_reports() -> dict[str, dict]:
    """Use the same profile dimensions, mix and unchanged generator as T12."""
    reports = {}
    for name, profile in _profiles(_MATRIX).items():
        roster = tuple(product(
            range(profile["guilds"]),
            range(profile["boards_per_guild"]),
            range(profile["editors_per_board"]),
        ))
        reports[name] = analyze_schedule(offered_schedule(name), roster)
    return reports


if __name__ == "__main__":
    print(json.dumps(registered_reports(), sort_keys=True, indent=2))
