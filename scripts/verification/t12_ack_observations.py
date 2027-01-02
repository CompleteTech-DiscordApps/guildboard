"""Synthetic receipt and ACK observation comparison for T12 fixtures.

This module compares independently supplied fixture identities. It does not
read a database, observe a transport, or prove product recovery behavior.
"""
from dataclasses import dataclass


@dataclass(frozen=True, order=True)
class OperationIdentity:
    """The scoped five-part operation identity from GB-T0.S1 §5."""

    guild_id: str
    board_id: str
    lineage_id: str
    actor_user_id: str
    operation_id: str

    def __post_init__(self):
        if any(type(part) is not str or not part for part in (
                self.guild_id, self.board_id, self.lineage_id,
                self.actor_user_id, self.operation_id)):
            raise ValueError('identity parts must be non-empty strings')


def _identity_set(values, name):
    if isinstance(values, (str, bytes)):
        raise ValueError(name)
    try:
        items = tuple(values)
    except TypeError as exc:
        raise ValueError(name) from exc
    if any(type(item) is not OperationIdentity for item in items):
        raise ValueError(name)
    return frozenset(items)


def observe(committed, handoffs, sender_observations, recovered, *,
            handoff_window_complete=True, sender_window_complete=True,
            recovery_window_complete=True):
    """Compare fixture sets and suppress conclusions from incomplete windows.

    Repeated receipts and observations collapse by the full five-part identity.
    A ``None`` category means its required observation window was incomplete;
    an empty tuple means the complete window had no discrepancies.
    """
    windows = (handoff_window_complete, sender_window_complete,
               recovery_window_complete)
    if any(type(value) is not bool for value in windows):
        raise ValueError('observation windows must be booleans')

    committed_set = _identity_set(committed, 'committed')
    handoff_set = _identity_set(handoffs, 'handoffs')
    sender_set = _identity_set(sender_observations, 'sender_observations')
    recovered_set = _identity_set(recovered, 'recovered')

    return {
        'evidenceClass': 'fixture',
        'windows': {
            'handoff_complete': handoff_window_complete,
            'sender_complete': sender_window_complete,
            'recovery_complete': recovery_window_complete,
        },
        'committed_never_handed_off': (
            tuple(sorted(committed_set - handoff_set))
            if handoff_window_complete else None
        ),
        'handed_off_but_unseen': (
            tuple(sorted(handoff_set - sender_set))
            if sender_window_complete else None
        ),
        'acknowledged_but_absent_after_restart': (
            tuple(sorted((sender_set & handoff_set) - recovered_set))
            if handoff_window_complete and recovery_window_complete else None
        ),
        'sender_without_handoff': (
            tuple(sorted(sender_set - handoff_set))
            if handoff_window_complete else None
        ),
    }
