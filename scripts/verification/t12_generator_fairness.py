"""Summarize synthetic load-generator service by scheduled offer identity.

Fixture accounting only: this module does not change the offered schedule or
apply an acceptance threshold. The full immutable ``Offer`` value is the join
key, so sequence numbers reused in another scope cannot cross-match.
"""

from __future__ import annotations

from pathlib import Path

try:
    from .t12_offered_schedule import Offer, offered_schedule
except ImportError:  # direct execution with scripts/verification on sys.path
    from t12_offered_schedule import Offer, offered_schedule


def _event_set(events: list[Offer] | tuple[Offer, ...], label: str,
               offered: set[Offer]) -> set[Offer]:
    if not isinstance(events, (list, tuple)):
        raise ValueError(f"{label} observations must be a list or tuple")
    seen: set[Offer] = set()
    for event in events:
        if not isinstance(event, Offer) or event not in offered:
            raise ValueError(f"unmatched {label} offer")
        if event in seen:
            raise ValueError(f"duplicate {label} offer")
        seen.add(event)
    return seen


def summarize_fairness(
    profile_id: str,
    started_offers: list[Offer] | tuple[Offer, ...],
    finished_offers: list[Offer] | tuple[Offer, ...],
    *,
    matrix_path: Path | None = None,
) -> dict[str, object]:
    """Join starts and finishes to actual offers and report scoped fractions.

    A finished offer must have a matching start. Each fraction uses that
    editor's actual number of scheduled offers as its denominator, which may
    differ between profiles or editors. Terminal observations count as finish
    regardless of outcome; no pass threshold is applied.
    """
    kwargs = {} if matrix_path is None else {"matrix_path": matrix_path}
    offers = list(offered_schedule(profile_id, **kwargs))
    offered = set(offers)
    started = _event_set(started_offers, "start", offered)
    finished = _event_set(finished_offers, "finish", offered)
    if not finished <= started:
        raise ValueError("finish without matching start")

    editors: dict[tuple[int, int, int], list[Offer]] = {}
    for offer in offers:
        editors.setdefault((offer.guild_index, offer.board_index, offer.editor_index), []).append(offer)

    editor_rows: list[dict[str, object]] = []
    board_rows: dict[tuple[int, int], list[dict[str, object]]] = {}
    for identity in sorted(editors):
        guild, board, editor = identity
        local_offers = sorted(editors[identity], key=lambda item: (item.deadline_ns, item.sequence))
        offered_count = len(local_offers)
        started_count = sum(offer in started for offer in local_offers)
        finished_count = sum(offer in finished for offer in local_offers)
        longest = current = 0
        for offer in local_offers:
            if offer not in started:
                current += 1
                longest = max(longest, current)
            else:
                current = 0
        row: dict[str, object] = {
            "guild_index": guild,
            "board_index": board,
            "editor_index": editor,
            "offered_count": offered_count,
            "started_count": started_count,
            "finished_count": finished_count,
            "offered_fraction": 1.0,
            "started_fraction": started_count / offered_count,
            "finished_fraction": finished_count / offered_count,
            "longest_unstarted_run": longest,
        }
        editor_rows.append(row)
        board_rows.setdefault((guild, board), []).append(row)

    boards: list[dict[str, object]] = []
    for (guild, board), rows in sorted(board_rows.items()):
        worst = min(rows, key=lambda row: (
            row["finished_fraction"], row["started_fraction"], row["editor_index"]
        ))
        boards.append({
            "guild_index": guild,
            "board_index": board,
            "worst_served_editor": worst["editor_index"],
            "worst_finished_fraction": worst["finished_fraction"],
        })

    return {
        "profile": profile_id,
        "offered_count": len(offers),
        "started_count": len(started),
        "finished_count": len(finished),
        "offered_fraction": 1.0 if offers else 0.0,
        "started_fraction": len(started) / len(offers) if offers else 0.0,
        "finished_fraction": len(finished) / len(offers) if offers else 0.0,
        "editors": editor_rows,
        "boards": boards,
    }
