# Provisional role mapping rehearsal

**GB-T13.02.02.V1 — synthetic paper exercise.** This worksheet helps a guild
administrator plan observations around a role mapping change while a participant
is connected. It is a rehearsal, not a product workflow or evidence that any
Guildboard control exists. All outcomes below are provisional expectations for
an implementation candidate and must be checked against its accepted behavior.

This exercise follows the existing [map-roles guide claim](../board-user-guide.md#map-roles).
The claim inventory records that claim as `planned` with no evidence; this
worksheet does not upgrade its status. Consult [ADR 0100](../adr/0100-identity-membership-sessions.md)
for the requirement to deny when trusted membership evidence is missing, stale
or unavailable, and [ADR 0110](../adr/0110-roles-permissions-onboarding.md)
for the campaign's role mapping decision. Exact user interface, role precedence,
first administrator selection and product commands are outside this paper
exercise. Nothing here establishes a supported control or real Discord behavior.

## Setup on paper

Use two distinct synthetic boards, `Board-A` and `Board-B`, and three distinct
synthetic accounts:

- `Admin-A`: a proposed administrator actor. Before each action, record how the
  candidate establishes current authority for the intended guild.
- `Participant-P`: connected to `Board-A` before the rehearsal begins. Record
  the visible permission state before and after each scenario.
- `Observer-O`: a separate account used to observe only what its current access
  permits. Record when an outcome cannot be observed without additional access.

Keep the account identities separate throughout. Do not transfer an account's
session, reuse an account as another role, or infer `Board-B` access from
`Board-A`. Use only synthetic role identifiers and synthetic membership facts.
The paper setup does not select or recommend roles, precedence, an onboarding
path, or a portal control.

Before each scenario, record the candidate revision, the two board labels, the
three account labels, the starting mapping as supplied by the exercise owner,
and the current visible state on each board. Do not invent a default mapping.
If the starting mapping, account authority, membership evidence, or board
visibility is unavailable, mark the scenario blocked and identify the owner
who must supply it.

## Rehearsal scenarios

For each row, first capture the visible state on both boards. Then follow the
scenario description using only the candidate's documented and available
workflow. Record the visible result for each account, the evidence gap, and the
next owner. Do not count a prompt, spinner, request, or interrupted response as
confirmation of a mapping change.

| Scenario | Paper action | Provisional expected visible outcome | Evidence gap to record | Next owner |
| --- | --- | --- | --- | --- |
| Confirmed change while connected | Admin-A requests one mapping change while Participant-P remains connected to Board-A. Record the candidate's explicit confirmation and inspect both boards with all three accounts. | Only a confirmed, authorized change is treated as changed. Participant-P's current authority is rechecked; a connected session alone does not establish continuing authority. Record Board-B separately; do not infer its outcome from Board-A. | Candidate control and confirmation; current authority evidence; exact visible state and timing on each board; whether any client feedback is accurate. | Moderation and policy owners (T2), with T1/T7 consumers; guide verification owner for participant observations. |
| Refused change | Admin-A attempts a change that the candidate refuses, or use a supplied synthetic refusal. Inspect both boards and any visible mapping record. | No new mapping is represented as applied. Participant-P's pre-action authority is not silently upgraded. Record the refusal only to the extent visible to each account. | Refusal reason and public outcome; whether any partial state or misleading success appears; candidate policy for the supplied refusal. | Moderation and policy owners (T2); security owner if a refusal leaks protected details or leaves side effects. |
| Membership information unavailable | Supply the candidate with unavailable or stale membership evidence for Admin-A at the change boundary. Inspect the visible outcome and both boards. | The mapping change is not confirmed. The candidate fails closed; no account is told that authority was newly granted. | Which evidence source was unavailable, its freshness, visible denial or unavailable state, and whether the candidate keeps the action pending. | Identity and membership owners (T1), then moderation and policy owners (T2). |
| Response interrupted | Interrupt the response after Admin-A submits the change, at a point where commit status is unknown. Do not submit again yet. | The result remains unknown until authoritative current mapping and authority are checked. No success or rollback is inferred from the interruption. | Whether the candidate exposes a durable outcome; what authoritative state can be inspected; any receipt or audit evidence available to the authorized owner. | Moderation and policy owners (T2), with API/transport owners (T8) for response and receipt evidence. |

## Before repeating an uncertain action

After a refusal, unavailable membership result, or interrupted response, stop
before repeating the action. Have an authorized owner verify current authority
for the intended guild and inspect the current mapping through the candidate's
verified source of truth. Confirm that the observation is current, scoped to the
intended guild, and sufficient to distinguish an applied change from no change.
Then record the observed state and who supplied it. If current authority or the
mapping cannot be verified, keep the outcome unresolved and hand it to the
owners above. Never treat a retry, a connected participant, a client display, or
an unconfirmed response as proof that the earlier action did or did not apply.

## Fillable observation record

Use one row per account and scenario. Keep notes synthetic and omit credentials,
tokens, real account identifiers, private board content, and secrets.

| Scenario | Account | Board | Before: visible state | After: visible state | Expected outcome met? | Evidence gap | Next owner | Observer notes / candidate revision |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |
|  |  |  |  |  |  |  |  |  |

## Limits and handoff

This worksheet checks scenario completeness and source links only. It does not
run a Guildboard application, exercise authorization, prove concurrent session
revocation, establish a Discord or browser outcome, or establish that any
provisional expectation is implemented. The existing `map-roles` claim remains
planned; actual role mapping and supported workflows remain open under
[GB-T13.02.02.T1](../board-user-guide.md#map-roles) and
[GB-T13.02.02.V1 (#435)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/435).
The moderation/policy, identity, transport, client and guide verification
owners must supply candidate behavior and retain dated observations before
any supported claim is made.
