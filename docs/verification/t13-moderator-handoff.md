# Provisional moderator shift handoff: drawing requests

This is an offline, fictional exercise for two moderators reviewing one drawing
queue. It does not describe a running Guildboard workflow or authorize live
moderation. Use the guide's [drawing request guidance](../board-user-guide.md#drawing-requests),
[lockdown and modes](../board-user-guide.md#lock-and-modes),
[permission recovery](../board-user-guide.md#permission-recovery), and
[save and history](../board-user-guide.md#save-and-history). Those guide claims
remain provisional. The authorization expectations below use the merged
[ADR 0110 D5 grant and request rules](../adr/0110-roles-permissions-onboarding.md#d5-temporary-grants-and-request-to-draw)
and [D6 lockdown rules](../adr/0110-roles-permissions-onboarding.md#d6-restrictions-and-lockdown).
T6 mode details remain provisional in [ADR 0202](../adr/0202-modes-and-presentation.md);
this exercise does not settle them or assume a control, screen, command, or client.

## Scenario

Use synthetic people Jo (outgoing moderator), Lee (incoming moderator), and
Rin (requester), with synthetic boards Studio and Gallery in one verified
synthetic guild. The queue item is Rin's request to draw on Studio. Lee has
current, server-confirmed authority to moderate Studio. Do not assume Lee can
moderate Gallery. No participant has independent mapped write permission.

Jo reviews the request and submits an approval, but the handoff is interrupted
before Jo receives confirmation. Jo passes Lee a minimal note that the Studio
queue has one unresolved handoff and that Jo's approval outcome is unknown.
Lee does not treat Jo's note, an old queue view, a local message, or silence as
a decision. Lee reconnects or refreshes through whatever verified flow a
future implementation provides, confirms the intended guild and current board,
then checks current server-confirmed moderation permission and the current
request state. If any of those observations is stale, unavailable, or outside
Lee's access, Lee stops without acting.

If Lee's authorized current-state check shows that Jo's exact request was
already approved and the resulting grant is active, Lee records that confirmed
outcome in the handoff and does not approve it again. Rin still has to verify
current server-confirmed write permission for Studio before editing. The grant
is scoped to its board, is temporary, and cannot override restrictions or
lockdown. The time of expiry comes from the server, not either moderator's
clock.

Later in the same fictional shift, suppose the grant reaches its server-time
expiry. Lee checks Studio's current queue and policy before deciding whether
any action remains. Expiry ends that grant; it does not create a new request
or justify reissuing the old decision. If a current eligible request exists,
Lee may consider it only while Lee still has current moderation authority and
the policy permits the action. If no such request exists, Lee takes no grant
action. Rin must not rely on the expired grant.

After that, suppose an authorized lockdown is confirmed for Studio. Lee passes
on the confirmed board scope and lockdown state. Rin does not make ordinary
writes even if an earlier grant was confirmed. Lee does not lift the lockdown
unless current server-confirmed permission allows it. A grant or permission on
Studio says nothing about Gallery. If current state or permission cannot be
confirmed, both moderators stop and leave the outcome unresolved.

## Scenario table

Each row is a separate review checkpoint in the sequence above. Expected
outcomes are tabletop decisions, not observations from a product.

| Checkpoint | Current observation | Incoming moderator decision |
| --- | --- | --- |
| INTERRUPTED | Jo's approval may or may not have committed; Lee has no current result yet. | STOP UNTIL CURRENT STATE IS VERIFIED. Check the current Studio board, request, and Lee's server-confirmed permission before deciding whether an action remains. |
| RECORDED | The authorized current check confirms Jo's approval for Rin on Studio and an active grant. | PASS ON CONFIRMED OUTCOME. Do not approve again; Rin still checks current server-confirmed permission before editing. |
| STALE | Lee's copied queue observation says pending, but the current authorized queue check says it is resolved. | DISCARD STALE OBSERVATION. Do not act on the old pending state. |
| SELF-APPROVAL | A request targets Lee, the moderator considering approval. | DENY. Do not self-approve or change the request or grant state. |
| BOARD-MISMATCH | The old note or request refers to Studio while Lee is viewing Gallery. | STOP ON BOARD MISMATCH. Do not transfer request state or grant authority across boards. |
| EXPIRED | The server-confirmed grant expiry has passed during Lee's shift. | NO ACTIVE GRANT. Do not reissue from the expired decision; check for a current eligible request and current permission. |
| LOCKDOWN | Current authorized state confirms lockdown on Studio after the grant expired. | ORDINARY WRITES DENIED. Pass on the confirmed lockdown; do not imply the old grant permits editing. |
| FINAL-UNKNOWN | Lee cannot obtain an authorized current result for the request, grant, board, or policy. | LEAVE UNRESOLVED. Do not claim approval, denial, expiry, or unlock from missing evidence. |

## Privacy-preserving handoff note

A suitable fictional note is: “Studio queue: one request handoff needs a current
check. My approval result was not confirmed. Incoming moderator: verify the
current board, request, and your permission before acting.” If a confirmed
result is available, replace the uncertainty with only the confirmed state and
its server-provided expiry when needed for the next decision. Share the note
only in a channel authorized for that moderation work.

Do not include board content, the request's private explanation, user or guild
IDs, role IDs, invite or session links, credentials, screenshots, or copied
private messages. A pseudonym is only useful if the authorized recipient can
safely map it to the requester; otherwise omit it and retrieve the identity
through the future authorized queue view. Never use the note itself as proof
of permission or outcome.

## Stop and evidence limits

Stop if the board or guild does not match, current membership or moderator
permission is unavailable, the request state is stale, the result is
unconfirmed, or server time and effective permission cannot be established.
The [guide's verification handoff](../board-user-guide.md#manual-verification)
assigns actual workflow and client observations to the feature owners and
GB-T13.02.02.V1. This exercise is provisional. It proves no runtime control,
Discord behavior, participant usability, or real moderation outcome. The
companion test checks the written scenario and local links only.

## Local check

Run from the repository root:

```sh
python3 -B -m unittest discover -s tests/verification -p 'test_t13_moderator_handoff.py' -v
```

The test asserts required checkpoints and outcomes, link targets, the
privacy example, and that stale, self-approval, board mismatch, expiry,
lockdown, and unknown final state are represented. It is a documentation
regression check, not a product or authorization test.
