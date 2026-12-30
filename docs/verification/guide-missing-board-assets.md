# Walkthrough: a board opens with an image unavailable

This is a provisional walkthrough for participants and moderators. It describes
what to establish and when to pause; it does not name product controls or claim
client support. The T5 publication and recovery boundaries below come from the
proposed [GB-T5.S1 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md),
especially §§3–5. They are not evidence that an application implements them.
The accepted [T0 system contract](../specifications/GB-T0-S1-system-contract.md)
governs authority, accepted edits and protected reads. No Discord, browser,
device or production behavior is established here.

## What an accepted edit tells you

An accepted edit establishes that the server committed that operation under its
current authorization and durable acceptance rules. It does not establish that
an image file can currently be fetched or decoded, that every image on the board
is available, or that a restored board is complete. A visible placeholder or
missing image alone cannot distinguish loading delay, access loss, an upload
interruption or incomplete recovery.

If the edit outcome is pending or unknown, do not describe it as saved. Keep the
original outcome unresolved and use only an authorized retry path after access
and board state have been re-established. If access is denied or unclear, stop
editing and ask a board moderator or administrator to confirm access. Do not
re-upload, copy a private link, open storage directly, or use another account or
route to get around authorization.

## Distinguish the situation

| Scenario | What the participant can establish | What remains unknown | Pause or escalation |
| --- | --- | --- | --- |
| [Temporary loading](#temporary-loading) | The board is readable and an image is still loading or not yet displayed. Other authorized board content remains available. | Whether the image will load, whether a particular client can display it, or whether the asset is unavailable. | Avoid repeated edits that depend on the image. If the board remains readable, wait for the authorized board view to settle; ask a moderator if the image remains unavailable. |
| [Loss of board access](#loss-of-board-access) | The current session cannot establish read access to the board. A denial does not establish that the image or board data was deleted. | Whether access changed, expired, or is temporarily unavailable; any protected board or asset contents. | Stop editing and retries. Ask a moderator or administrator to check current board access through authorized means. |
| [Interrupted upload](#interrupted-upload) | The upload did not produce a confirmed accepted publication. T5's proposed boundary makes private durable bytes precede a reachable board reference. | Whether an interrupted request reached a durable publication or whether a retry is safe, until the authorized receipt/state is checked. | Do not call it saved or repeat it as a new upload while the outcome is unknown. Ask a moderator to help re-establish authorized board state; retry only through the same authorized flow if it confirms that is safe. |
| [Incomplete restored board](#incomplete-restored-board) | The board view after recovery does not establish a complete snapshot, asset set or authorized read of every referenced image. | Whether recovery has completed, which references are valid, and whether the image belongs in the active restored lineage. | Pause edits that depend on missing content. Ask a moderator or administrator to confirm recovery status; do not treat a partial view as a complete restore. |
| [Healthy control](#healthy-control) | The board is readable and the expected synthetic image is visible in the authorized view. | This does not prove other images, clients, permissions or recovery paths work. | Continue only with ordinary authorized editing; record this control alongside the unavailable-image scenario. |
| [Access changes during retry](#access-changes-during-retry) | Access is no longer available when an unresolved operation is retried. The denial does not settle whether the earlier operation committed. | The earlier operation's outcome and any protected board or asset state. | Stop retrying and editing. Ask a moderator or administrator to restore or confirm read access, then reconcile the original operation under the authorized flow. Do not mint a replacement edit to guess the outcome. |

## Scenario walkthroughs

### Temporary loading

For a synthetic board with read access, record whether the board remains
readable while one expected image is unavailable. The participant can report
that the image did not appear in that observation. They cannot infer a failed
upload, deletion, or permanent client limitation from that alone. Avoid edits
whose meaning depends on the missing image. Escalate to the moderator if the
authorized view does not settle.

### Loss of board access

If the board can no longer be read, stop immediately. Do not inspect an image
reference, retry a content request, or continue from a cached view. Ask a
moderator or administrator to confirm current access. Report only that read
access was unavailable and when it was observed; do not attach board content.

### Interrupted upload

An interrupted upload is distinct from a missing image during ordinary loading.
Until the authorized receipt and board state establish publication, do not say
the image was accepted or saved. Under the proposed T5 boundary, an interrupted
pre-publication transfer must not make a reachable board reference; however,
the participant cannot determine the interruption point from the display alone.
Pause dependent edits and request moderator help. Use the original authorized
flow only after it establishes whether retry is appropriate.

### Incomplete restored board

A restored board is not complete merely because some board content is visible.
The proposed T5 recovery boundary distinguishes a complete verified cut from
partial or uncertain recovery and requires authorized asset reachability as
part of the cut. If an image is absent after restoration, do not infer that a
new edit can repair the restore or that an old operation should be replayed.
Pause dependent edits and ask a moderator or administrator to confirm the
recovery state.

### Healthy control

Use a synthetic board with an image expected to be available and an authorized
reader. Confirm only that the board and that image were visible in this
observation. This control helps distinguish a single unavailable-image report
from a walkthrough setup that cannot read any board; it does not establish
general client support or production reliability.

### Access changes during retry

Start with a synthetic unresolved edit outcome while the participant has
authorized read access. Before retry, change the fixture so read access is
denied. The retry must not expose a receipt or protected board state, and it
must not be reported as success or failure of the original edit. Stop at the
denial, preserve the uncertainty, and escalate. Only after read access is
re-established may an authorized flow reconcile the same original operation.
This is a scenario expectation from the T0/T5 boundaries, not a claim that a
client control currently exists.

## Synthetic observation worksheet

Use one row per scenario. Keep this worksheet synthetic; do not collect real
board content, asset references, account details or screenshots.

| Scenario link | Affected audience | Observation to record | Escalation path | Safe evidence fields |
| --- | --- | --- | --- | --- |
| [Temporary loading](#temporary-loading) | Participant; moderator if it persists | Read access available; image visible or unavailable; dependent edits paused | Participant → board moderator | Scenario ID, synthetic fixture label, UTC observation time, outcome category, read-access state |
| [Loss of board access](#loss-of-board-access) | Participant; moderator or administrator | Read denied or unavailable; editing and retries stopped | Participant → board moderator; administrator if moderator cannot confirm access | Scenario ID, synthetic fixture label, UTC observation time, denial category; no protected response body |
| [Interrupted upload](#interrupted-upload) | Uploader; moderator | Upload outcome unknown or unconfirmed; no saved claim made | Uploader → board moderator | Scenario ID, synthetic fixture label, UTC observation time, interruption category, whether authorized state was reconciled |
| [Incomplete restored board](#incomplete-restored-board) | Participants; moderator or administrator | Restored view incomplete or uncertain; dependent edits paused | Participant → moderator; administrator/recovery owner for recovery confirmation | Scenario ID, synthetic fixture label, UTC observation time, completeness category, escalation role |
| [Healthy control](#healthy-control) | Participant; moderator observing | Board readable and expected synthetic image visible | Moderator if control fails | Scenario ID, synthetic fixture label, UTC observation time, visible/unavailable outcome |
| [Access changes during retry](#access-changes-during-retry) | Participant retrying; moderator | Access state before/after, retry denied, original outcome remains unresolved | Participant → board moderator; administrator if access cannot be confirmed | Scenario ID, synthetic fixture label, UTC observation time, access transition category, unresolved/settled outcome category |

Safe evidence is limited to those fields and non-sensitive notes about the
observation. Never record a filename, image URL, storage path, asset ID or hash,
board/guild/channel/user identifier, token, cookie, operation ID, board text,
image contents, or an unredacted screenshot. Do not use direct storage access to
diagnose the case. Exact product controls, error messages and supported clients
remain unresolved and must be supplied by their owners before a real-user
walkthrough.

## Evidence limits and handoff

This walkthrough and its text checks are documentation evidence only. T5's
publication/recovery contract and ADR 0300 remain proposed in this repository;
their boundaries do not prove implementation. A maintainer and the T5/T7
owners must confirm the intended guide scope, approved user-visible controls,
client support, and scenario observations against an implemented candidate.
Any Discord, browser, assistive-technology, or production recovery claim needs
dated evidence from that environment.
