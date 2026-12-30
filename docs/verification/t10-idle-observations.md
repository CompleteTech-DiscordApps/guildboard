# Offline paired idle observations

This worksheet supports the `vps-network` row in the accepted T12 verification
evidence contract. It is synthetic fixture analysis only. It makes no network
connections and provides no Discord, proxy, GoDaddy VPS, TLS, WSS, or product
behavior verdict.

## Record a trial

Create one observation for each side using the same `run_id` and `client`:
`direct` and `discord_path`. Keep the `build` and `deployment` labels identical
across the pair. Record event timestamps in milliseconds on that observation's
own monotonic capture clock; durations are calculated within each trace, never
by comparing timestamps from different clocks. Use only safe synthetic labels.

Events use these categories:

| Kind | Fields | Meaning in this fixture |
| --- | --- | --- |
| `upgrade` | `successful` | Marks the start only when true. |
| `heartbeat` | — | Traffic observed; the interval ending at it is not silent and the clock restarts there. |
| `disconnect` | — | Ends the current idle interval and records a disconnect. |
| `resume` | `authorized`, `current_state` | Reports authorization and whether current state was supplied; neither is inferred from reconnect alone. |

Set `captured_until_ms` to the last observed time. Set `capture_complete` to
false after a truncated or interrupted trace. An incomplete capture is not
counted as silent-trial coverage. The analyzer reports missing complete silent
trials in `below_60s`, `exactly_60s`, and `above_60s` bands; the exact boundary
is kept separate, and intervals containing heartbeat traffic never count as
silent. These are fixture classifications, not claims about a real timeout.

## Run

From the repository root:

```sh
python3 -m unittest discover -s tests/verification -p test_t10_idle_observations.py -v
python3 -I scripts/verification/t10_idle_observations.py /path/to/synthetic-input.json
```

The JSON input has an `observations` array. Each item contains `run_id`, `side`,
`client`, `build`, `deployment`, `captured_until_ms`, optional
`capture_complete`, and `events`. Each event contains `kind` and `at_ms`, plus
the applicable boolean fields above. The output identifies itself as
`evidence_class: fixture`. A missing direct or Discord-path observation is
reported as unpaired; differing build or deployment labels are reported as a
pair mismatch. No values are silently joined across those boundaries.
Input is capped at 1 MiB, 256 observations, and 256 events per observation.

## Scope and pending evidence

The focused tests exercise successful upgrade, heartbeat versus silent gaps,
the 60-second boundary, interrupted capture, pair mismatch, missing proxy-side
observations, and an authorized resume lacking current state. They do not run
the external `vps-network` row. Approved GoDaddy scope, actual Discord proxy
journeys, hosted checks, independent exact-head review, and dated real-platform
receipts remain with their named owners under GB-T12.04.01.V1 and the T12
evidence contract.
