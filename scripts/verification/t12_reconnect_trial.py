"""Classify fixture reconnect observations against the proposed T12 matrix.

This is an offline evidence assessor. It does not implement transport, board
recovery, acknowledgements, or a runtime client. Observed state and independent
expected state are supplied by the caller and are never modified.
"""

from collections.abc import Mapping


MAX_OFFLINE_SECONDS = 30
MAX_MISSED_OPERATIONS = 500
RECONNECT_P95_CANDIDATE_MS = 3000


def _is_nonnegative_int(value):
    return type(value) is int and value >= 0


def _board(value):
    if not isinstance(value, Mapping):
        return None
    board_id = value.get('board_id')
    lineage_id = value.get('lineage_id')
    capture_id = value.get('capture_id')
    revision = value.get('revision')
    digest = value.get('digest')
    accepted_ids = value.get('accepted_operation_ids')
    if (type(board_id) is not str or not board_id
            or type(lineage_id) is not str or not lineage_id
            or type(capture_id) is not str or not capture_id
            or not _is_nonnegative_int(revision)
            or type(digest) is not str or not digest
            or type(accepted_ids) is not tuple
            or any(type(item) is not str or not item for item in accepted_ids)
            or len(set(accepted_ids)) != len(accepted_ids)):
        return None
    return board_id, lineage_id, revision, digest, accepted_ids, capture_id


def _draft_ids(value):
    if type(value) is not tuple:
        return None
    ids = []
    for draft in value:
        if (not isinstance(draft, Mapping) or type(draft.get('draft_id')) is not str
                or not draft['draft_id'] or draft.get('accepted') is not False):
            return None
        ids.append(draft['draft_id'])
    if len(set(ids)) != len(ids):
        return None
    return set(ids)


def assess(sample):
    """Return fixture eligibility and integrity observations for one sample.

    Required captures are ``expected_board``, ``before`` and ``after``. Each
    capture contains ``board`` and ``drafts``. Board state includes lineage,
    revision, digest, and accepted operation IDs. Timing is measured from
    ``transport_restored_ms`` to ``convergence_confirmed_ms``.
    """
    result = {
        'evidence_class': 'fixture',
        'timing_sample_eligible': False,
        'latency_ms': None,
        'draft_loss': [],
        'false_acknowledgements': [],
        'integrity_findings': [],
        'eligibility_findings': [],
    }
    if not isinstance(sample, Mapping):
        result['eligibility_findings'].append('invalid_input')
        return result

    duration = sample.get('offline_seconds')
    missed = sample.get('missed_operations')
    restored = sample.get('transport_restored_ms')
    connected = sample.get('connected_status_ms')
    converged = sample.get('convergence_confirmed_ms')
    expected = _board(sample.get('expected_board'))
    before = sample.get('before')
    after = sample.get('after')
    if (not _is_nonnegative_int(duration) or not _is_nonnegative_int(missed)
            or not _is_nonnegative_int(restored) or not _is_nonnegative_int(connected)
            or not _is_nonnegative_int(converged) or expected is None
            or not isinstance(before, Mapping) or not isinstance(after, Mapping)):
        result['eligibility_findings'].append('invalid_input')
        return result

    before_board = _board(before.get('board'))
    after_board = _board(after.get('board'))
    before_drafts = _draft_ids(before.get('drafts'))
    after_drafts = _draft_ids(after.get('drafts'))
    if None in (before_board, after_board, before_drafts, after_drafts):
        result['eligibility_findings'].append('invalid_capture')
        return result

    result['latency_ms'] = converged - restored if converged >= restored else None
    if converged < restored:
        result['integrity_findings'].append('convergence_precedes_transport_restore')
    if connected < restored:
        result['integrity_findings'].append('connected_precedes_transport_restore')
    if connected < converged:
        result['integrity_findings'].append('connected_before_convergence')

    if before_board[:2] != expected[:2] or after_board[:2] != expected[:2]:
        result['integrity_findings'].append('board_scope_or_lineage_mismatch')
    if len({before_board[5], after_board[5], expected[5]}) != 3:
        result['integrity_findings'].append('capture_ids_not_independent')
    if after_board[:5] != expected[:5]:
        result['integrity_findings'].append('accepted_board_not_converged')
    # A revision match cannot establish that the board contents are current.
    if after_board[2] == expected[2] and after_board[3] != expected[3]:
        result['integrity_findings'].append('stale_board_with_matching_revision')

    result['draft_loss'] = sorted(before_drafts - after_drafts)
    if result['draft_loss']:
        result['integrity_findings'].append('unaccepted_draft_lost')

    acknowledgements = sample.get('acknowledged_operation_ids')
    if (type(acknowledgements) is not tuple
            or any(type(item) is not str or not item for item in acknowledgements)
            or len(set(acknowledgements)) != len(acknowledgements)):
        result['eligibility_findings'].append('invalid_acknowledgement_inventory')
        return result
    accepted_after = set(after_board[4])
    result['false_acknowledgements'] = sorted(set(acknowledgements) - accepted_after)
    if result['false_acknowledgements']:
        result['integrity_findings'].append('acknowledged_operation_not_accepted')

    if duration != MAX_OFFLINE_SECONDS:
        result['eligibility_findings'].append('offline_duration_outside_matrix_case')
    if missed > MAX_MISSED_OPERATIONS:
        result['eligibility_findings'].append('missed_operations_above_matrix_ceiling')
    if result['latency_ms'] is None:
        result['eligibility_findings'].append('invalid_latency')
    elif result['latency_ms'] > RECONNECT_P95_CANDIDATE_MS:
        result['eligibility_findings'].append('latency_above_candidate_sample_limit')
    if result['integrity_findings']:
        result['eligibility_findings'].append('integrity_gate_failed')

    result['timing_sample_eligible'] = not result['eligibility_findings']
    return result
