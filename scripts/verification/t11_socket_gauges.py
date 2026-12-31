"""Reconcile bounded synthetic socket and board gauge samples."""

from collections import defaultdict

MAX_EVENTS = 100_000
MAX_SAMPLES = 10_000
MAX_ID_LENGTH = 128


def _identifier(value):
    return type(value) is str and 0 < len(value) <= MAX_ID_LENGTH


def _nonnegative(value):
    return type(value) is int and value >= 0


def _validate(events, samples):
    if not isinstance(events, (list, tuple)) or len(events) > MAX_EVENTS:
        raise ValueError("invalid event inventory")
    if not isinstance(samples, (list, tuple)) or len(samples) > MAX_SAMPLES:
        raise ValueError("invalid sample inventory")

    parsed_events = []
    for event in events:
        if not isinstance(event, dict):
            raise ValueError("invalid event")
        generation = event.get("generation")
        sequence = event.get("sequence")
        kind = event.get("kind")
        socket = event.get("socket")
        if not _identifier(generation) or not _nonnegative(sequence):
            raise ValueError("invalid event position")
        if kind not in {"open", "attach", "detach", "close"} or not _identifier(socket):
            raise ValueError("invalid event action")
        if kind in {"attach", "detach"}:
            guild = event.get("guild")
            board = event.get("board")
            if not _identifier(guild) or not _identifier(board):
                raise ValueError("invalid board scope")
        else:
            guild = board = None
        parsed_events.append((generation, sequence, kind, socket, guild, board))

    parsed_samples = []
    for sample in samples:
        if not isinstance(sample, dict):
            raise ValueError("invalid sample")
        generation = sample.get("generation")
        through = sample.get("through")
        readings = sample.get("readings")
        if not _identifier(generation) or not _nonnegative(through):
            raise ValueError("invalid sample position")
        if readings is not None:
            if not isinstance(readings, dict) or set(readings) != {"active_sockets", "active_boards"}:
                raise ValueError("invalid gauge readings")
            if any(not _nonnegative(value) for value in readings.values()):
                raise ValueError("invalid gauge readings")
        parsed_samples.append((generation, through, readings))

    return parsed_events, parsed_samples


def reconcile(events, samples):
    """Compare independent gauge cuts with a bounded synthetic event replay.

    Events have a unique sequence within each process generation. Sequence gaps
    and duplicate positions make affected cuts unresolved. A new generation
    starts from an empty process state. A sample with ``readings=None`` records
    an expected but missing independent gauge sample. The result contains only
    aggregate counts and discrepancies, never socket, guild, or board IDs.
    """
    parsed_events, parsed_samples = _validate(events, samples)
    grouped = defaultdict(list)
    for event in parsed_events:
        grouped[event[0]].append(event)

    results = []
    for generation, through, readings in parsed_samples:
        generation_events = sorted(grouped.get(generation, ()), key=lambda item: item[1])
        unresolved = readings is None
        sockets = set()
        attachments = {}
        last_sequence = -1
        seen = set()
        for _, sequence, kind, socket, guild, board in generation_events:
            if sequence > through:
                break
            if sequence in seen:
                unresolved = True
                continue
            seen.add(sequence)
            if sequence != last_sequence + 1:
                unresolved = True
            last_sequence = sequence
            if kind == "open":
                if socket in sockets:
                    unresolved = True
                else:
                    sockets.add(socket)
            elif kind == "attach":
                if socket not in sockets:
                    unresolved = True
                elif socket in attachments and attachments[socket] != (guild, board):
                    unresolved = True
                else:
                    attachments[socket] = (guild, board)
            elif kind == "detach":
                if socket not in sockets:
                    unresolved = True
                elif attachments.get(socket) == (guild, board):
                    del attachments[socket]
            else:  # close is intentionally idempotent for repeated close events.
                sockets.discard(socket)
                attachments.pop(socket, None)

        if through != last_sequence and through >= 0:
            unresolved = True

        if unresolved:
            results.append({"generation": generation, "through": through, "status": "unresolved"})
            continue

        expected = {
            "active_sockets": len(sockets),
            "active_boards": len(set(attachments.values())),
        }
        discrepancies = {
            name: {"expected": expected[name], "observed": readings[name]}
            for name in expected if expected[name] != readings[name]
        }
        results.append({
            "generation": generation,
            "through": through,
            "status": "compared",
            "discrepancies": discrepancies,
        })
    return results
