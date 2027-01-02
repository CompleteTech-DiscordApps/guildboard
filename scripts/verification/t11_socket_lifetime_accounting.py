"""Account for bounded synthetic socket and distinct board lifetimes."""

MAX_EVENTS = 100_000
MAX_GAUGES = 10_000
MAX_ID_LENGTH = 128


def _identifier(value):
    return type(value) is str and 0 < len(value) <= MAX_ID_LENGTH


def _time(value):
    return type(value) is int and value >= 0


def _count(value):
    return type(value) is int and value >= 0


def _parse(events, gauges, start, end, opening_state):
    if not _time(start) or not _time(end) or start >= end:
        raise ValueError("invalid accounting window")
    if not isinstance(events, (list, tuple)) or len(events) > MAX_EVENTS:
        raise ValueError("invalid event inventory")
    if not isinstance(gauges, (list, tuple)) or len(gauges) > MAX_GAUGES:
        raise ValueError("invalid gauge inventory")

    parsed = []
    for item in events:
        if not isinstance(item, dict):
            raise ValueError("invalid event")
        generation = item.get("generation")
        timestamp = item.get("timestamp")
        sequence = item.get("sequence")
        kind = item.get("kind")
        socket = item.get("socket")
        if not _identifier(generation) or not _time(timestamp) or not _count(sequence):
            raise ValueError("invalid event position")
        if (not _identifier(kind) or kind not in {"open", "attach", "detach", "close"}
                or not _identifier(socket)):
            raise ValueError("invalid event action")
        if kind in {"attach", "detach"}:
            guild, board = item.get("guild"), item.get("board")
            if not _identifier(guild) or not _identifier(board):
                raise ValueError("invalid board scope")
        else:
            guild = board = None
        parsed.append((generation, timestamp, sequence, kind, socket, guild, board))

    if isinstance(opening_state, str):
        if opening_state not in {"known_empty", "unknown"}:
            raise ValueError("invalid opening state")
        states = {event[0]: opening_state for event in parsed}
    elif isinstance(opening_state, dict):
        states = dict(opening_state)
        if any(not _identifier(g) or not _identifier(state)
               or state not in {"known_empty", "unknown"}
               for g, state in states.items()):
            raise ValueError("invalid opening state")
        if any(g not in states for g, *_ in parsed):
            raise ValueError("missing generation opening state")
    else:
        raise ValueError("invalid opening state")

    parsed_gauges = []
    for item in gauges:
        if not isinstance(item, dict):
            raise ValueError("invalid gauge step")
        timestamp = item.get("timestamp")
        if not _time(timestamp):
            raise ValueError("invalid gauge timestamp")
        sockets, boards = item.get("active_sockets"), item.get("active_boards")
        if not _count(sockets) or not _count(boards):
            raise ValueError("invalid gauge readings")
        parsed_gauges.append((timestamp, sockets, boards))
    return parsed, parsed_gauges, states


def _integrate_gauges(gauges, start, end):
    ordered = sorted(gauges, key=lambda row: row[0])
    if not ordered or ordered[0][0] > start:
        return None, None
    if len({row[0] for row in ordered}) != len(ordered):
        return None, None
    sockets_ms = boards_ms = 0
    current_sockets = current_boards = None
    cursor = start
    for timestamp, sockets, boards in ordered:
        if timestamp <= start:
            current_sockets, current_boards = sockets, boards
            continue
        if timestamp >= end:
            break
        sockets_ms += current_sockets * (timestamp - cursor)
        boards_ms += current_boards * (timestamp - cursor)
        cursor = timestamp
        current_sockets, current_boards = sockets, boards
    sockets_ms += current_sockets * (end - cursor)
    boards_ms += current_boards * (end - cursor)
    return sockets_ms, boards_ms


def account(events, gauge_steps, start, end, *, opening_state="unknown"):
    """Return aggregate active time in milliseconds for ``[start, end)``.

    Each generation's ``opening_state`` is either ``known_empty`` (the supplied
    event history starts from an empty process) or ``unknown``. Events use
    timestamp and sequence; sequence orders equal-time events within a process.
    Gauge steps are independent timestamped active_sockets/active_boards counts,
    held until the next step. A gauge cross-check is available when a sample at
    or before the window start exists. Result data never includes identity labels.
    """
    parsed, gauges, states = _parse(events, gauge_steps, start, end, opening_state)
    by_generation = {}
    for row in parsed:
        if row[1] < end:
            by_generation.setdefault(row[0], []).append(row)

    unknown = (opening_state == "unknown" if isinstance(opening_state, str)
               else any(state == "unknown" for state in states.values()))
    active_sockets = set()
    attachments = {}
    cursor = start
    socket_ms = board_ms = 0
    left_censored = right_censored = 0
    invalid = False

    ordered = []
    for generation, generation_events in by_generation.items():
        generation_events.sort(key=lambda row: row[2])
        last_sequence = None
        last_timestamp = None
        for row in generation_events:
            _, timestamp, sequence, *_ = row
            if last_sequence is None:
                if sequence != 0:
                    invalid = True
            elif sequence != last_sequence + 1 or timestamp < last_timestamp:
                invalid = True
            last_sequence, last_timestamp = sequence, timestamp
            ordered.append(row)

    if invalid:
        unknown = True

    ordered.sort(key=lambda row: (row[1], row[2], row[0]))
    for generation, timestamp, _sequence, kind, socket, guild, board in ordered:
        scoped_socket = (generation, socket)
        if timestamp > cursor and timestamp > start:
            stop = min(timestamp, end)
            socket_ms += len(active_sockets) * (stop - cursor)
            board_ms += len({scope for scope in attachments.values()}) * (stop - cursor)
            cursor = stop
        if kind == "open":
            if scoped_socket in active_sockets:
                unknown = True
            else:
                active_sockets.add(scoped_socket)
        elif kind == "attach":
            if scoped_socket not in active_sockets or scoped_socket in attachments:
                unknown = True
            else:
                attachments[scoped_socket] = (guild, board)
        elif kind == "detach":
            if scoped_socket not in active_sockets or attachments.get(scoped_socket) != (guild, board):
                unknown = True
            else:
                del attachments[scoped_socket]
        else:
            if scoped_socket not in active_sockets:
                unknown = True
            else:
                active_sockets.remove(scoped_socket)
                attachments.pop(scoped_socket, None)

    if cursor < end:
        socket_ms += len(active_sockets) * (end - cursor)
        board_ms += len({scope for scope in attachments.values()}) * (end - cursor)

    # Count active lifetimes clipped by either edge, including board unions.
    # The left counts are reconstructed by replaying events strictly before start.
    left_sockets, left_attachments = set(), {}
    for generation, timestamp, _sequence, kind, socket, guild, board in ordered:
        if timestamp >= start:
            break
        key = (generation, socket)
        if kind == "open":
            left_sockets.add(key)
        elif kind == "attach" and key in left_sockets:
            left_attachments[key] = (guild, board)
        elif kind == "detach":
            left_attachments.pop(key, None)
        elif kind == "close":
            left_sockets.discard(key)
            left_attachments.pop(key, None)
    left_censored = len(left_sockets) + len(set(left_attachments.values()))
    right_censored = len(active_sockets) + len(set(attachments.values()))

    gauge_socket_ms, gauge_board_ms = _integrate_gauges(gauges, start, end)
    cross_check = "unavailable"
    if gauge_socket_ms is not None and not unknown:
        cross_check = "matched" if (gauge_socket_ms, gauge_board_ms) == (socket_ms, board_ms) else "mismatch"

    result = {
        "status": "unknown" if unknown else "complete",
        "active_socket_ms": None if unknown else socket_ms,
        "active_board_ms": None if unknown else board_ms,
        "censored": {"left": left_censored, "right": right_censored},
        "gauge_cross_check": cross_check,
    }
    if gauge_socket_ms is not None:
        result["gauge_active_socket_ms"] = gauge_socket_ms
        result["gauge_active_board_ms"] = gauge_board_ms
    return result
