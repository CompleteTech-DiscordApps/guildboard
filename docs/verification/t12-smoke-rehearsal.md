# Paper rehearsal: production smoke handoff

This is an offline rehearsal of the handoff for `GB-T12.04.02.V1` ([#417](https://github.com/CompleteTech-DiscordApps/guildboard/issues/417)). It is not a smoke run, a deployment, or an execution receipt. Every observation below is a planned prompt for a future authorized run. The committed [regression matrix](t12-regression-matrix.json) marks the deployed build smoke and deployed Discord client smoke as `blocked`; this rehearsal does not change those statuses.

## Exercise setup

Use this page with synthetic names and hypothetical outcomes only. Do not connect to Discord, a server, a device, or a deployment. The future run owner is Quality Engineering. The person recording the stop is the named smoke verifier; they preserve the attempt and notify Quality Engineering and the relevant platform or client owner. A disposition of `STOP` keeps the run from advancing and leaves issue #417 blocked until the responsible owner supplies the missing prerequisite and qualifying evidence.

| Paper step | Existing MVP observation | Existing matrix row and required case IDs | Rehearsal prompt |
| --- | --- | --- | --- |
| Startup | `activity-startup` | `deployed-client-smoke` / `discord-win`: `verified-build`, `activity-startup`; `discord-startup` / `discord-win`: `activity-startup`, `authenticated-guild` | Confirm the hypothetical build identity and startup observation match the authorized candidate and client. |
| Authorized board open | `authenticated-guild`, `whiteboard` | `deployed-client-smoke` / `discord-win`: `verified-build`, `authenticated-guild`, `deployed-client-journey`; `integrated` / `hosted`: `authenticated-guild`, `whiteboard` | Confirm the named synthetic principal is authorized for the synthetic board and the observed open corresponds to that scope. |
| Controlled edit | `moderator-role`, `whiteboard` | `integrated` / `hosted`: `moderator-role`, `whiteboard`; `deployed-client-smoke` / `discord-win`: `deployed-client-journey` | Record the expected controlled edit and the independently observed result. A paper prompt is not evidence that a write was authorized or durable. |
| Peer observation | `simultaneous-moderators`, `live-sync` | `integrated` / `hosted`: `simultaneous-moderators`, `live-sync`; `deployed-client-smoke` / `discord-win`: `deployed-client-journey` | Compare the second synthetic participant's observation with the expected edit and record any mismatch as a regression. |
| Reconnect | `reconnect` | `integrated` / `hosted`: `reconnect`; `deployed-client-smoke` / `discord-win`: `reconnect`, `deployed-client-journey` | Record the planned reconnect observation and whether the expected accepted state is seen after reconnect. |

The row and case names above are exact identifiers from the audited matrix. Rows of class `hosted_ci`, `real_discord`, or `real_godaddy` describe their actual evidence boundaries; this paper exercise supplies none of that evidence. `GB-T12.MVP1` remains the integrated acceptance issue, not an extra smoke case.

## Stop branches

| Synthetic branch | Stop decision | Recorder and next owner |
| --- | --- | --- |
| Wrong candidate or build identity cannot be matched | `STOP — BLOCKED`; do not start observations against a substitute candidate. | Smoke verifier records the mismatch; Quality Engineering identifies the supported candidate. |
| Deployment authorization is absent or cannot be verified | `STOP — BLOCKED`; no deployment or smoke activity is authorized. | Smoke verifier records the missing authorization; the approved deployment owner must provide the authorization and target binding. |
| Observation is incomplete, lacks an independent observer, or cannot be bound to the exact case and environment | `STOP — BLOCKED`; retain the incomplete attempt and do not infer a pass. | Smoke verifier records which fields or cases are absent; Quality Engineering and the relevant client/platform owner supply a qualifying observation. |
| Cleanup fails or its completion cannot be independently confirmed | `STOP — BLOCKED`; retain the failure and leave affected scope quarantined for its authorized owner to reconcile. | Smoke verifier records cleanup status and affected synthetic scope; the resource owner reconciles before a fresh run. |
| An expected result is contradicted by an observed regression | `STOP — FAIL`; preserve the failing observation and create or route a defect through the authorized issue process. Do not retry away the failure. | Smoke verifier records the discrepancy; Quality Engineering triages with the responsible runtime, client, or platform owner. |

A successful paper walkthrough only checks that the handoff has prompts and stop paths. It does not establish product behavior, clean up real resources, or satisfy #417, #416, #353, #407, #410, #257, G2, or G3. The current blockers and the missing supported candidate, approved GoDaddy deployment/network evidence, integrated regression, and supported Discord client evidence remain for their named owners.

## Blank recording form

Leave blank for a future authorized smoke run. Do not fill this form with rehearsal outcomes.

- Exact candidate build and full commit SHA:
- Environment and exact client/platform build:
- Deployment authorization reference and approved target:
- Controlled synthetic scope (tenant, principals, board, actions):
- Matrix row IDs and exact case IDs attempted:
- Redacted evidence references and digests:
- Independent observation and cleanup observer:
- Cleanup result and any unresolved resources:
- Disposition (`PASS`, `FAIL`, `BLOCKED`, `NOT RUN`) with reason:
- Failed/interrupted attempts and defect references:
- Recorder, date/time, and responsible owner for pending work:
