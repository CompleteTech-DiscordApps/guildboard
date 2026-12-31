"""Reconcile registered synthetic offers with independently observed attempts."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

from scripts.verification.t12_duplicate_injection import Delivery
from scripts.verification.t12_offered_schedule import Offer


@dataclass(frozen=True)
class Amplification:
    """Counts and payload bytes from one offer/delivery reconciliation."""

    logical_commands: int
    never_submitted: int
    total_submissions: int
    extra_submissions: int
    offered_payload_bytes: int
    never_submitted_payload_bytes: int
    submitted_payload_bytes: int
    extra_payload_bytes: int


def measure_amplification(
    offers: Iterable[Offer],
    deliveries: Iterable[Delivery],
    *,
    reorder_bound: int = 0,
) -> Amplification:
    """Reconcile attempts by offer sequence, allowing bounded reordering.

    ``reorder_bound`` is the maximum distance, in offer sequence numbers, that
    an observed attempt may trail the greatest sequence already observed.
    Attempt identity is ``(sequence, attempt)`` and must be unique. Attempt 1
    is the original submission; each attempt numbered 2 or greater is extra
    work, even when its original attempt was never observed.
    """
    if type(reorder_bound) is not int or reorder_bound < 0:
        raise ValueError("reorder_bound must be a non-negative integer")

    registered: dict[int, Offer] = {}
    offered_payload_bytes = 0
    for offer in offers:
        if type(offer) is not Offer or type(offer.sequence) is not int:
            raise ValueError("invalid offer")
        if offer.sequence < 0 or type(offer.payload_bytes) is not int or offer.payload_bytes < 0:
            raise ValueError("invalid offer")
        if offer.sequence in registered:
            raise ValueError("duplicate offer identity")
        registered[offer.sequence] = offer
        offered_payload_bytes += offer.payload_bytes

    identities: set[tuple[int, int]] = set()
    submitted_originals: set[int] = set()
    total_submissions = 0
    extra_submissions = 0
    submitted_payload_bytes = 0
    extra_payload_bytes = 0
    highest_sequence: int | None = None

    for delivery in deliveries:
        if type(delivery) is not Delivery or type(delivery.command) is not Offer:
            raise ValueError("invalid delivery")
        sequence = delivery.command.sequence
        attempt = delivery.attempt
        if type(sequence) is not int or type(attempt) is not int or attempt < 1:
            raise ValueError("invalid attempt identity")
        expected = registered.get(sequence)
        if expected is None:
            raise ValueError("delivery has no registered offer")
        if delivery.command != expected:
            raise ValueError("attempt changed registered command fields")
        identity = (sequence, attempt)
        if identity in identities:
            raise ValueError("ambiguous repeated attempt identity")
        if highest_sequence is not None and highest_sequence - sequence > reorder_bound:
            raise ValueError("attempt exceeds reorder bound")
        identities.add(identity)
        highest_sequence = sequence if highest_sequence is None else max(highest_sequence, sequence)
        total_submissions += 1
        submitted_payload_bytes += expected.payload_bytes
        if attempt == 1:
            submitted_originals.add(sequence)
        else:
            extra_submissions += 1
            extra_payload_bytes += expected.payload_bytes

    never_submitted_sequences = set(registered) - submitted_originals
    return Amplification(
        logical_commands=len(registered),
        never_submitted=len(never_submitted_sequences),
        total_submissions=total_submissions,
        extra_submissions=extra_submissions,
        offered_payload_bytes=offered_payload_bytes,
        never_submitted_payload_bytes=sum(
            registered[sequence].payload_bytes for sequence in never_submitted_sequences
        ),
        submitted_payload_bytes=submitted_payload_bytes,
        extra_payload_bytes=extra_payload_bytes,
    )
