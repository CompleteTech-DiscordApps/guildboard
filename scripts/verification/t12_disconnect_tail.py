"""Count synthetic observations for a bounded T12 disconnect interval only."""
from __future__ import annotations
from dataclasses import dataclass
from typing import Iterable

# Keep the explicit gap tuple bounded for incomplete synthetic traces.
MAX_EXPLICIT_GAPS = 10_000

@dataclass(frozen=True, order=True)
class Client:
    guild_index: int
    board_index: int
    editor_index: int

@dataclass(frozen=True)
class Observation:
    """Synthetic commit, cursor, rejection, or retry observation."""
    guild_index: int
    board_index: int
    lineage: str
    revision: int | None
    observed_ns: int
    outcome: str = "accepted"
    editor_index: int | None = None
    cursor_revision: int | None = None

@dataclass(frozen=True)
class DisconnectTailResult:
    client: Client
    start_ns: int
    end_ns: int
    offers: int
    accepted_observations: int
    rejected_observations: int
    retry_observations: int
    foreign_board_observations: int
    foreign_guild_observations: int
    pre_cursor_lineage: str | None
    pre_cursor: int | None
    cursor_conflict: bool
    end_cut_lineage: str | None
    end_cut: int | None
    missed_revisions: tuple[tuple[str, int], ...]
    lineage_changed: bool
    gaps: tuple[int, ...]
    conflicts: tuple[tuple[str, int], ...]
    event_limit: int
    within_proposed_experiment: bool | None

    @property
    def missed_count(self) -> int:
        return len(self.missed_revisions)

    @property
    def exceeded_proposed_experiment(self) -> bool | None:
        if self.within_proposed_experiment is None:
            return None
        return not self.within_proposed_experiment


def _nat(value: object) -> bool:
    return type(value) is int and value >= 0


def _client(value: Client | tuple[int, int, int]) -> Client:
    if isinstance(value, Client):
        result = value
    elif isinstance(value, tuple) and len(value) == 3:
        result = Client(*value)
    else:
        raise ValueError("client must identify one guild, board, and editor")
    if not all(_nat(v) for v in (result.guild_index, result.board_index, result.editor_index)):
        raise ValueError("client indexes must be nonnegative integers")
    return result


def analyze_disconnect_tail(offers: Iterable[object], observations: Iterable[Observation], *,
                            client: Client | tuple[int, int, int], start_ns: int,
                            duration_ns: int = 30_000_000_000,
                            event_limit: int = 500) -> DisconnectTailResult:
    """Summarize half-open `[start_ns, start_ns + duration_ns)` observations.

    Accepted observations count unique identities, including conflicting ones.
    Contradictory records appear in ``conflicts`` and are excluded from missed.
    Inputs are sorted/indexed semantically, so input order does not matter.
    A conflicting cursor makes the experiment status unknown (None).
    More than MAX_EXPLICIT_GAPS missing revisions raises ValueError.
    """
    selected = _client(client)
    if not _nat(start_ns) or not _nat(duration_ns) or duration_ns == 0:
        raise ValueError("start_ns and positive duration_ns must be nonnegative integers")
    if not _nat(event_limit):
        raise ValueError("event_limit must be a nonnegative integer")
    end_ns = start_ns + duration_ns
    offer_count = sum(1 for offer in offers
        if getattr(offer, "guild_index", None) == selected.guild_index
        and getattr(offer, "board_index", None) == selected.board_index
        and getattr(offer, "editor_index", None) == selected.editor_index
        and type(getattr(offer, "deadline_ns", None)) is int
        and start_ns <= offer.deadline_ns < end_ns)
    rows = list(observations)
    for row in rows:
        if not isinstance(row, Observation):
            raise ValueError("observations must contain Observation values")
        if (not _nat(row.guild_index) or not _nat(row.board_index) or not row.lineage
            or not isinstance(row.lineage, str) or not _nat(row.observed_ns)
            or row.outcome not in {"accepted", "rejected", "retry"}
            or (row.revision is not None and not _nat(row.revision))
            or (row.cursor_revision is not None and not _nat(row.cursor_revision))
            or (row.editor_index is not None and not _nat(row.editor_index))
            or (row.cursor_revision is None and row.revision is None)):
            raise ValueError("invalid synthetic observation")

    cursors = [r for r in rows if r.guild_index == selected.guild_index
        and r.board_index == selected.board_index and r.editor_index == selected.editor_index
        and r.cursor_revision is not None and r.observed_ns <= start_ns]
    latest_time = max((r.observed_ns for r in cursors), default=None)
    latest_cursors = [r for r in cursors if r.observed_ns == latest_time]
    cursor_values = {(r.lineage, r.cursor_revision) for r in latest_cursors}
    cursor_conflict = len(cursor_values) > 1
    if not latest_cursors or cursor_conflict:
        pre_lineage = pre_cursor = None
    else:
        pre_lineage, pre_cursor = next(iter(cursor_values))

    inside = [r for r in rows if r.cursor_revision is None
              and start_ns <= r.observed_ns < end_ns]
    foreign_guild = sum(r.guild_index != selected.guild_index for r in inside)
    foreign_board = sum(r.guild_index == selected.guild_index and r.board_index != selected.board_index
                        for r in inside)
    board = [r for r in inside if r.guild_index == selected.guild_index
             and r.board_index == selected.board_index]
    accepted = [r for r in board if r.outcome == "accepted"]
    rejected = sum(r.outcome == "rejected" for r in board)
    retries = sum(r.outcome == "retry" for r in board)
    variants: dict[tuple[str, int], set[tuple[int, int | None]]] = {}
    for r in accepted:
        if r.revision is not None:
            variants.setdefault((r.lineage, r.revision), set()).add((r.observed_ns, r.editor_index))
    conflicts = tuple(sorted(k for k, v in variants.items() if len(v) > 1))
    clean = set(variants) - set(conflicts)
    lineages = {lineage for lineage, _ in variants}
    lineage_changed = len(lineages) > 1 or bool(pre_lineage and lineages and pre_lineage not in lineages)

    if lineages:
        end_lineage = max(accepted, key=lambda r: (r.observed_ns, r.lineage)).lineage
        bad_cut = any(l == end_lineage for l, _ in conflicts) or cursor_conflict
        cuts = [rev for lin, rev in clean if lin == end_lineage]
        if end_lineage == pre_lineage and pre_cursor is not None:
            cuts.append(pre_cursor)
        end_cut = None if bad_cut else max(cuts, default=None)
    else:
        end_lineage, end_cut = pre_lineage, (None if cursor_conflict else pre_cursor)
    if cursor_conflict:
        missed, gaps = (), ()
    elif not lineage_changed and pre_lineage is not None and end_lineage == pre_lineage and pre_cursor is not None:
        missed = tuple(sorted((lin, rev) for lin, rev in clean
                              if lin == pre_lineage and rev > pre_cursor))
        missed_revisions = {rev for _, rev in missed}
        if end_cut is not None and end_cut - pre_cursor - len(missed_revisions) > MAX_EXPLICIT_GAPS:
            raise ValueError("too many gaps to represent explicitly")
        gaps = () if end_cut is None else tuple(
            rev for rev in range(pre_cursor + 1, end_cut + 1) if rev not in missed_revisions)
    else:
        missed = tuple(sorted((lin, rev) for lin, rev in clean
                              if lin != pre_lineage or pre_cursor is None or rev > pre_cursor))
        gaps = ()
    return DisconnectTailResult(selected, start_ns, end_ns, offer_count, len(variants), rejected,
        retries, foreign_board, foreign_guild, pre_lineage, pre_cursor, cursor_conflict,
        end_lineage, end_cut, missed, lineage_changed, gaps, conflicts, event_limit,
        None if cursor_conflict else len(missed) <= event_limit)
