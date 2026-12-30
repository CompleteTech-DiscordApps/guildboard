"""Pure payload-only fanout accounting for proposed T12 synthetic profiles.

This accounts for payload bytes only. It sends no traffic and estimates no
runtime, protocol, presence, retransmission, storage, or VPS behavior.
"""

PROFILES = {
    "small": {
        "guilds": 1, "boards_per_guild": 1, "editors_per_board": 2,
        "viewers_per_board": 8, "operations_per_editor_second": 2,
        "operation_payload_bytes": 1024,
    },
    "baseline": {
        "guilds": 3, "boards_per_guild": 2, "editors_per_board": 4,
        "viewers_per_board": 16, "operations_per_editor_second": 4,
        "operation_payload_bytes": 1024,
    },
    "stress": {
        "guilds": 10, "boards_per_guild": 2, "editors_per_board": 8,
        "viewers_per_board": 42, "operations_per_editor_second": 5,
        "operation_payload_bytes": 2048,
    },
}

EXCLUDED = [
    "protocol and envelope overhead", "TLS and proxy overhead", "compression",
    "presence", "retransmissions", "assets", "stored-log growth",
]


def _integer(value, name, minimum=0):
    if type(value) is not int or value < minimum:
        raise ValueError(f"{name} must be an integer >= {minimum}")
    return value


def _identifier(value, name):
    if not isinstance(value, str) or not value:
        raise ValueError(f"{name} must be a non-empty string")
    return value


def even_profile_accounting(profile):
    """Reproduce one published profile's payload-only per-second arithmetic."""
    if profile not in PROFILES:
        raise ValueError("unknown profile")
    p = PROFILES[profile]
    boards = p["guilds"] * p["boards_per_guild"]
    population = p["editors_per_board"] + p["viewers_per_board"]
    offered_per_board = p["editors_per_board"] * p["operations_per_editor_second"]
    offered = boards * offered_per_board
    ingress = offered * p["operation_payload_bytes"]
    peers = population - 1
    return {
        "profile": profile,
        "boards": boards,
        "participants_per_board": population,
        "offered_operations_per_second": offered,
        "offered_payload_bytes_per_second": ingress,
        "peer_fanout_payload_bytes_per_second": offered * p["operation_payload_bytes"] * peers,
        "assumption": "each offered edit is accepted and delivered to every other participant on its board",
        "excluded": list(EXCLUDED),
    }


def account_fanout(boards, submissions, *, expected_original_submissions=None,
                   expected_accepted_events=None):
    """Account explicit synthetic populations and offered submissions.

    `boards` is a sequence of {id, guild, participants[, declared_population]}.
    `submissions` is a sequence of {board, sender, payload_bytes, accepted}.
    Each input submission contributes offered ingress; only accepted submissions
    contribute accepted payload and peer fanout. Sender is excluded from peers.
    """
    if not isinstance(boards, (list, tuple)) or not isinstance(submissions, (list, tuple)):
        raise ValueError("boards and submissions must be sequences")
    board_map = {}
    guild_people = {}
    guild_memberships = {}
    for raw in boards:
        if not isinstance(raw, dict):
            raise ValueError("board must be an object")
        if set(raw) - {"id", "guild", "participants", "declared_population"}:
            raise ValueError("unknown board field")
        board_id = _identifier(raw.get("id"), "board id")
        guild = _identifier(raw.get("guild"), "guild id")
        participants = raw.get("participants")
        if not isinstance(participants, (list, tuple)) or not participants:
            raise ValueError("board population must be a non-empty sequence")
        people = [_identifier(person, "participant id") for person in participants]
        if len(set(people)) != len(people):
            raise ValueError("duplicate participant in board population")
        if "declared_population" in raw and _integer(raw["declared_population"], "declared population") != len(people):
            raise ValueError("declared population does not match board population")
        if board_id in board_map:
            raise ValueError("duplicate board id")
        board_map[board_id] = {
            "guild": guild, "participants": set(people),
            "original_submissions": 0, "accepted_events": 0,
            "offered_payload_bytes": 0, "accepted_payload_bytes": 0,
            "peer_fanout_payload_bytes": 0, "senders": {},
        }
        guild_people.setdefault(guild, set()).update(people)
        guild_memberships[guild] = guild_memberships.get(guild, 0) + len(people)

    for event in submissions:
        if not isinstance(event, dict) or set(event) != {"board", "sender", "payload_bytes", "accepted"}:
            raise ValueError("submission must contain board, sender, payload_bytes, accepted")
        board_id = _identifier(event["board"], "submission board")
        sender = _identifier(event["sender"], "sender")
        if board_id not in board_map:
            raise ValueError("submission references unknown board")
        board = board_map[board_id]
        if sender not in board["participants"]:
            raise ValueError("sender is outside board population")
        payload = _integer(event["payload_bytes"], "payload bytes")
        accepted = event["accepted"]
        if type(accepted) is not bool:
            raise ValueError("accepted must be a boolean")
        board["original_submissions"] += 1
        board["offered_payload_bytes"] += payload
        sender_total = board["senders"].setdefault(sender, {
            "original_submissions": 0, "accepted_events": 0,
            "offered_payload_bytes": 0, "accepted_payload_bytes": 0,
            "peer_fanout_payload_bytes": 0,
        })
        sender_total["original_submissions"] += 1
        sender_total["offered_payload_bytes"] += payload
        if accepted:
            board["accepted_events"] += 1
            board["accepted_payload_bytes"] += payload
            peers_payload = payload * (len(board["participants"]) - 1)
            board["peer_fanout_payload_bytes"] += peers_payload
            sender_total["accepted_events"] += 1
            sender_total["accepted_payload_bytes"] += payload
            sender_total["peer_fanout_payload_bytes"] += peers_payload

    total_submissions = sum(b["original_submissions"] for b in board_map.values())
    total_accepted = sum(b["accepted_events"] for b in board_map.values())
    if expected_original_submissions is not None and _integer(expected_original_submissions, "expected_original_submissions") != total_submissions:
        raise ValueError("expected_original_submissions does not match input")
    if expected_accepted_events is not None and _integer(expected_accepted_events, "expected_accepted_events") != total_accepted:
        raise ValueError("expected_accepted_events does not match input")

    guilds = {}
    for board_id, board in board_map.items():
        guild = board["guild"]
        summary = guilds.setdefault(guild, {
            "board_count": 0, "board_client_memberships": 0,
            "unique_connected_participants": len(guild_people[guild]),
            "original_submissions": 0, "accepted_events": 0,
            "offered_payload_bytes": 0, "accepted_payload_bytes": 0,
            "peer_fanout_payload_bytes": 0,
        })
        summary["board_count"] += 1
        summary["board_client_memberships"] += len(board["participants"])
        for field in ("original_submissions", "accepted_events", "offered_payload_bytes", "accepted_payload_bytes", "peer_fanout_payload_bytes"):
            summary[field] += board[field]

    boards_out = {}
    for board_id, board in board_map.items():
        boards_out[board_id] = {
            "guild": board["guild"], "participants": len(board["participants"]),
            "original_submissions": board["original_submissions"],
            "accepted_events": board["accepted_events"],
            "offered_payload_bytes": board["offered_payload_bytes"],
            "accepted_payload_bytes": board["accepted_payload_bytes"],
            "peer_fanout_payload_bytes": board["peer_fanout_payload_bytes"],
            "senders": board["senders"],
        }
    return {
        "original_submissions": total_submissions,
        "accepted_events": total_accepted,
        "offered_payload_bytes": sum(b["offered_payload_bytes"] for b in board_map.values()),
        "accepted_payload_bytes": sum(b["accepted_payload_bytes"] for b in board_map.values()),
        "peer_fanout_payload_bytes": sum(b["peer_fanout_payload_bytes"] for b in board_map.values()),
        "boards": boards_out,
        "guilds": guilds,
        "accounting_scope": "payload only; no network or runtime work performed",
        "excluded": list(EXCLUDED),
    }
