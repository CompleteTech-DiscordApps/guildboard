# Moderator self-check: request to draw

**GB-T13.02.02.V1 — synthetic paper exercise.** Use this worksheet to rehearse
one reader requesting drawing access and one independent moderator reviewer.
It follows the [drawing-request guidance](../board-user-guide.md#drawing-requests) and the
[role-mapping guidance](../board-user-guide.md#map-roles). It describes no
running interface, command, or client behavior. Use only the planned action
names in the guide; record any actual candidate behavior separately.

## Purpose and guardrails

This exercise covers a reader's drawing request, not a moderator's request.
Under the merged [ADR 0110 request and grant rules](../adr/0110-roles-permissions-onboarding.md#d5-temporary-grants-and-request-to-draw),
`request.submit` is for a reader without moderator authority; a moderator cannot
submit a request to draw. A moderator who needs a temporary grant must receive
a direct grant from another authorized moderator in `moderated` mode. Grants
are issued and used only in that mode. A moderator with both mapped board
moderation and edit capabilities can edit in `moderated` mode without a grant.
In `open` mode, a member with mapped edit capability can edit and grants are
inactive. Other policy checks still apply. See [ADR 0202 Matrix A](../adr/0202-modes-and-presentation.md#matrix-a-content-write-permission-across-modes-roles-grants-lockdowns-and-presentation)
for the mode rules. The requester cannot approve their own request. This
exercise does not decide how role mappings take precedence, identify an
escalation contact, or establish what an interface exposes.

Use synthetic references throughout. A display name is not enough to establish
who made a request: two people can share one. An authorized reviewer must
verify the intended guild and board, the request's board scope, and the
requester through the candidate's verified identity and authorized current
request state. Do not use a name match, a copied note, or a request ID by
itself as proof of identity or scope. Never reveal another board's request
while resolving a mismatch.

If current authority, identity, board scope, or request state cannot be
verified, do not decide. A pending request, a missing row, or an interrupted
response is not an approval or denial. Do not repeat an action whose result is
unknown; first use an authorized current-state check. Stop both participants
when there is no second reviewer, when the reviewer loses moderation
capability, or when the result remains unknown.

## Synthetic setup

- Guild: `guild-cobalt`.
- Intended board: `board-studio-17`, label `Studio`.
- Similar-name board: `board-studio-71`, label `Studio`.
- Requester (reader without moderator authority): `user-fern-12`, display name
  `River`.
- Different requester: `user-fern-39`, also display name `River`.
- Independent reviewer: `user-fern-24`, display name `Mica`.
- Request: `request-studio-204`, associated in the synthetic source record
  with `user-fern-12` and `board-studio-17`.

These values are invented fixtures, not platform identifiers or observations.
Before a branch, the facilitator supplies the current synthetic facts. Do not
assume that either reviewer has authority on both boards. The requester may
ask to draw as a reader, but cannot approve or grant themselves permission. A
moderator who needs a grant follows the direct-grant rule above and is outside
these request branches.

## Two-person branches

Each row is a separate paper branch. The first person initiates or observes;
the independent reviewer checks only through authority available to them.
Record the evidence and decision without inventing a control or status label.

| Branch | Check and prompt | Two-person decision |
| --- | --- | --- |
| Independent review available | Reviewer verifies `guild-cobalt`, exact board reference `board-studio-17`, request `request-studio-204`, and requester `user-fern-12` in authorized current state. Ask: “What source ties this request to this board and person?” | Reviewer may consider the request only while independently authorized for that board. Requester does not decide their own request. Record the confirmed decision and any confirmed grant separately. |
| No second reviewer | No other independently authorized reviewer is available. | Both stop. Leave the request undecided; the requester has no moderator authority and cannot substitute for a reviewer. |
| Same display name, wrong identity | A visible or copied entry says `River`, but current authorized identity resolves to `user-fern-39`, not `user-fern-12`. | Stop on identity mismatch. Do not approve the similarly named person's request as `user-fern-12`; ask an authorized owner to resolve the identity through an approved source. |
| Board mismatch | The request reference is `board-studio-17`, but the reviewer is viewing `board-studio-71`, or cannot verify the intended board. | Both stop. Do not transfer a request or decision between boards. Do not expose the other board's request details. |
| Reviewer capability lost | The independent reviewer was authorized earlier but current evidence no longer confirms moderation capability before a decision. | Reviewer stops without deciding. Do not rely on an earlier session, role label, note, or visible control. The requester also stops and waits for a currently authorized reviewer. |
| Decision outcome unknown | The reviewer sent a decision, then the response was interrupted and no authorized current result is available. | Both stop. Do not claim approval, denial, grant, or rollback; do not send a fresh decision to settle the old one. Resume only after an authorized current-state check resolves the outcome. |

## Nonvisual identification prompts

Use these prompts without relying on location, color, icon shape, or visual
similarity. They are questions for a paper facilitator, not claims that a
screen reader or product control exists.

1. Ask each person to state the synthetic guild reference and the exact board
   reference being reviewed. Can they distinguish `board-studio-17` from
   `board-studio-71` without using the shared label `Studio`?
2. Ask for the request reference and the authorized identity reference linked
   to it. Can they distinguish `user-fern-12` from `user-fern-39` when both
   display as `River`? If the source does not make that link available, mark
   identity unresolved and stop.
3. Ask the reviewer to describe, in words, what current evidence establishes
   their independent moderation capability for this board. If it cannot be
   verified at decision time, stop.
4. Ask both people to read back whether the result is confirmed or unknown.
   A timeout, missing row, or silence must be described as unresolved, not as
   a decision.

Record any actual spoken or assistive-technology output verbatim only when an
implemented candidate is available and approved for observation. Do not
invent a keyboard shortcut, announcement, focus destination, or interface
element.

## Blank evidence record

Copy one record per branch. Keep every entry synthetic; leave unavailable
facts blank and mark the branch blocked or unresolved instead of guessing.

| Field | Entry |
| --- | --- |
| Branch and date |  |
| Candidate revision / evidence level |  |
| Synthetic guild reference |  |
| Intended board reference and label |  |
| Board reference actually checked |  |
| Request reference |  |
| Requester identity reference / display name |  |
| Reviewer identity reference |  |
| Source for current board, requester, and request association |  |
| Source for current independent reviewer capability |  |
| Identity and board nonvisual read-back |  |
| Action considered; no control assumed |  |
| Confirmed decision or reason outcome is unknown |  |
| Grant and expiry evidence, if confirmed |  |
| Stop condition reached and who stopped |  |
| Outcome: NOT RUN / PASS / FAIL / BLOCKED / UNRESOLVED |  |
| Defect, next responsible role, and follow-up |  |

## Limits and handoff

This worksheet checks synthetic scenario completeness and local references
only. It does not prove role mapping precedence, an escalation route, current
runtime authorization, actual interface behavior, Discord behavior, or
participant usability. Exact role precedence and escalation contacts remain
unresolved. The moderation/policy owner and identity owner must supply
candidate evidence; the GB-T13.02.02.V1 verification owner and relevant UX
owners must record actual candidate and accessible-client observations before
any supported workflow is claimed. A paper pass is not product acceptance.
