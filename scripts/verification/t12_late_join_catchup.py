"""Measure synthetic participant catch-up against an observed moving board head.

This summarizes supplied observations only. It does not define a replay protocol,
validate a runtime, or apply acceptance thresholds.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Sequence


MAX_ROWS = 100_000
MAX_ID_LENGTH = 128
KINDS = {'head', 'snapshot_started', 'snapshot_installed', 'subscribed', 'applied',
         'observation_end'}


def _id(value: Any, name: str) -> str:
    if type(value) is not str or not value or len(value) > MAX_ID_LENGTH:
        raise ValueError(f'invalid {name}')
    return value


def _integer(value: Any, name: str) -> int:
    if type(value) is not int or value < 0:
        raise ValueError(f'invalid {name}')
    return value


def _parse(row: Any) -> dict[str, Any]:
    if type(row) is not dict:
        raise ValueError('record must be an object')
    kind = row.get('kind')
    if kind not in KINDS:
        raise ValueError('invalid kind')
    required = {'kind', 'guild', 'board', 'timestamp', 'order', 'lineage'}
    if kind in {'head', 'snapshot_installed', 'applied'}:
        required |= {'revision'}
    if kind in {'snapshot_installed', 'applied'}:
        required |= {'participant', 'revision'}
    elif kind in {'snapshot_started', 'subscribed', 'observation_end'}:
        required |= {'participant'}
    if set(row) != required:
        raise ValueError('invalid record fields')
    parsed = dict(row)
    for field in ('guild', 'board', 'lineage'):
        parsed[field] = _id(row[field], field)
    parsed['timestamp'] = _integer(row['timestamp'], 'timestamp')
    parsed['order'] = _integer(row['order'], 'order')
    if 'participant' in row:
        parsed['participant'] = _id(row['participant'], 'participant')
    if 'revision' in row:
        parsed['revision'] = _integer(row['revision'], 'revision')
    return parsed


def summarize(records: Sequence[dict[str, Any]]) -> dict[str, Any]:
    """Return deterministic per-participant lag diagnostics for synthetic records.

    Every record has a timestamp and caller-supplied integer order. The order
    disambiguates records sharing a timestamp within a scoped board. Board head
    observations apply to every participant on that exact guild/board scope.
    """
    if not isinstance(records, (list, tuple)) or len(records) > MAX_ROWS:
        raise ValueError('invalid records')
    parsed = [_parse(record) for record in records]
    seen_order = set()
    for record in parsed:
        key = (record['guild'], record['board'], record['timestamp'], record['order'])
        if key in seen_order:
            raise ValueError('duplicate board ordering key')
        seen_order.add(key)
    parsed.sort(key=lambda r: (r['guild'], r['board'], r['timestamp'], r['order'],
                               r['kind'], r.get('participant', ''), r['lineage'],
                               r.get('revision', -1)))

    board_heads: dict[tuple[str, str], dict[str, int]] = defaultdict(dict)
    participant_rows: dict[tuple[str, str, str], list[dict[str, Any]]] = defaultdict(list)
    for record in parsed:
        board_key = (record['guild'], record['board'])
        if record['kind'] == 'head':
            board_heads[board_key][record['lineage']] = record['revision']
        elif 'participant' in record:
            key = (*board_key, record['participant'])
            participant_rows[key].append(record)

    results = []
    for (guild, board, participant), rows in sorted(participant_rows.items()):
        rows = sorted(
            [*rows, *(head for head in parsed if head['kind'] == 'head'
                      and head['guild'] == guild and head['board'] == board)],
            key=lambda r: (r['timestamp'], r['order'], r['kind'], r.get('participant', '')),
        )
        installed = False
        subscribed = False
        ended = False
        participant_lineage = None
        applied = None
        first_catchup = None
        divergences = []
        maximum_lag = 0
        was_caught_up = False
        prior_lag = None
        head_state: dict[str, int] = {}
        end_head = None
        end_lineages: set[str] = set()

        def comparable_head() -> int | None:
            if participant_lineage is None:
                return None
            return head_state.get(participant_lineage)

        for record in rows:
            if record['kind'] == 'head':
                head_state[record['lineage']] = record['revision']
            elif record['kind'] == 'snapshot_installed':
                installed = True
                participant_lineage = record['lineage']
                applied = record['revision']
            elif record['kind'] == 'subscribed':
                subscribed = True
                if participant_lineage is None:
                    participant_lineage = record['lineage']
            elif record['kind'] == 'applied':
                if participant_lineage is None:
                    participant_lineage = record['lineage']
                if record['lineage'] == participant_lineage:
                    applied = record['revision']
            elif record['kind'] == 'observation_end':
                ended = True
                end_head = comparable_head()
                end_lineages = set(head_state)
            head = comparable_head()
            if installed and subscribed and head is not None and applied is not None:
                lag = max(0, head - applied)
                maximum_lag = max(maximum_lag, lag)
                if lag == 0:
                    if first_catchup is None:
                        first_catchup = {'timestamp': record['timestamp'], 'order': record['order']}
                    was_caught_up = True
                elif was_caught_up and prior_lag == 0:
                    divergences.append({'timestamp': record['timestamp'], 'order': record['order'],
                                        'lag': lag})
                elif divergences and prior_lag and prior_lag > 0:
                    divergences[-1]['lag'] = max(divergences[-1]['lag'], lag)
                prior_lag = lag
            # The end record is part of the observed interval; later rows are not.
            if ended:
                break

        # Distinguish absence of comparable head coverage from another lineage.
        all_heads = end_lineages if ended else set(board_heads.get((guild, board), {}))
        if not installed or not subscribed:
            coverage = 'incomplete_join'
        elif participant_lineage in all_heads:
            coverage = 'covered'
        elif all_heads:
            coverage = 'incomparable_lineage'
        else:
            coverage = 'missing_head'
        final_head = end_head
        tail = (max(0, final_head - applied)
                if ended and coverage == 'covered' and applied is not None else None)
        results.append({
            'guild': guild,
            'board': board,
            'participant': participant,
            'lineage': participant_lineage,
            'coverage': coverage if ended else ('observation_not_ended' if coverage == 'covered' else coverage),
            'first_catchup': first_catchup,
            'subsequent_divergences': divergences,
            'maximum_revision_lag': maximum_lag,
            'unresolved_tail': tail,
        })
    return {'participants': results}
