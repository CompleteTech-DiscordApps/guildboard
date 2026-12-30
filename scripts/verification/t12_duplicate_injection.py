"""Inject deterministic duplicate deliveries into a synthetic T12 offer stream."""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Iterable, Iterator

from scripts.verification.t12_offered_schedule import Offer


DUPLICATE_SPACING = 20


@dataclass(frozen=True)
class Delivery:
    """A delivery attempt for one immutable logical command."""

    command: Offer
    attempt: int


def inject_duplicates(
    source: Iterable[Offer], *, spacing: int = DUPLICATE_SPACING
) -> Iterator[Delivery]:
    """Yield each offer once and copy every ``spacing``th offer as attempt 2.

    The source's offers remain the new-work total. Copies preserve every
    logical identity and content field; only the delivery attempt label differs.
    The stream is consumed incrementally, including when a consumer cancels.
    """
    if type(spacing) is not int or spacing <= 0:
        raise ValueError("spacing must be a positive integer")

    def generate() -> Iterator[Delivery]:
        for index, offer in enumerate(source, start=1):
            yield Delivery(command=offer, attempt=1)
            if index % spacing == 0:
                yield Delivery(command=replace(offer), attempt=2)

    return generate()
