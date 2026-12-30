# GB-T13 export and deletion walkthrough

**Evidence level: documentation and synthetic examples. Product verification: pending.**
This walkthrough is for board participants and administrators. It describes how
to reason about an export and a later deletion request using the current
provisional contracts; it does not establish that an export or deletion workflow
is implemented. See the [provisional board guide](../board-user-guide.md), the
[privacy disclosure draft](../privacy-disclosure-draft.md), and the
[T9 inventory and handoff](../workstreams/T9.md) and the [T9 S1 privacy inventory](../specifications/GB-T9-S1-security-privacy-contract.md#privacy-inventory).

## Before exporting

A participant should confirm they are in the intended guild and board and have
current read access. Export access is separately protected; being able to read
a board does not by itself prove that an export is available. The accepted
privacy contract requires current authorization at protected release points.
If the service offers no verified export action, stop and ask an authorized
administrator to confirm whether the capability is available. Do not use an
unverified route or send board contents through an improvised channel.

An administrator should confirm the destination board and the participant's
current access using authorized views. Do not use a test account to inspect a
board it cannot read, or infer board existence from an unavailable result.
Current audit and export policy details remain subject to the pending privacy
approval; see [T9](../workstreams/T9.md).

## Export and deletion lifecycle

Use these scenario keys when discussing an outcome. They are documented
lifecycle distinctions, not runtime status labels.

| Key | Situation | What the participant or administrator can conclude | Safe next step |
| --- | --- | --- | --- |
| `PENDING-EXPORT` | A temporary export is pending preparation or delivery, and completion has not been confirmed. | The export is not yet a completed external copy. A pending or missing result does not prove success or failure. | Wait for an available authorized reconciliation. Do not claim the export is complete or repeatedly start new exports while the original result is unknown. |
| `ACCESS-LOST` | Access is revoked or lost while an export download is interrupted. | A partial or interrupted download is not evidence of a completed copy. Loss of access prevents further protected delivery; it cannot establish whether all earlier bytes arrived. | Stop retrying from an unverified path. An authorized reader/operator may reconcile only through a supported flow and only with current authority. Keep the result unresolved if it cannot be established. |
| `DELIVERED-COPY` | A download has completed outside Guildboard's control. | The recipient may retain or share that copy. A later deletion request cannot remove a copy already delivered outside the service. | Handle the local copy under the recipient's own obligations. Do not promise that Guildboard can revoke or erase it. |
| `RETAINED-BACKUP` | A backup or other recovery copy remains after live data has been fenced or removed. | Live removal does not mean every backup or held copy is physically erased. A retained backup must remain isolated from serving until current deletion coverage and other recovery checks are verified. | The responsible recovery owner must reconcile the copy and deletion markers before exposure. No retention duration or completion date is promised here. |

The privacy draft distinguishes **live complete** from **complete**: live
references have been reconciled or put in approved restricted isolation, while
complete also requires reconciliation and disposition of remaining copies.
Actual product labels for export or deletion states are undecided. The exact meaning and user-facing labels for any product status remain pending.
An interrupted cleanup must keep its block in place and be retried under the
approved process; it must not make data visible again.

## Requesting deletion safely

The request route, eligible requester, identity checks, retention periods, and
approved holds are still undecided. This walkthrough therefore does not name a
request channel or promise when a request will be accepted or completed. Use an
approved, authorized process when one is provided. Until then, ask the
responsible administrator how to route the request without including board
content, credentials, private links, or unnecessary account and tenant details.

An administrator should verify the intended scope and current authority before
acting, then use only the approved deletion workflow. A denied, unavailable, or
interrupted result is not proof that deletion occurred. Do not try another
board, broaden the request, or report completion based on a missing response.
The T9 contract requires affected reads and writes to be fenced on acceptance,
and recovery to remain isolated until deletion coverage is verified. These are
contract requirements, not proof that live storage, backups, or external copies
currently follow them.

For a suspected privacy or security defect, use the private reporting route in
[SECURITY.md](../../SECURITY.md). Share only the minimum redacted facts needed
to investigate; never post credentials, private links, account identifiers, or
board content in a public report.

## Keyboard-oriented checks

On a candidate product that actually implements these workflows, use keyboard
only and record the exact candidate and client. Check that you can:

- reach the intended board and export action without a pointer, identify the
  focused control, and activate it once;
- understand whether the request is pending, denied, interrupted, or confirmed
  from accessible feedback, without treating a spinner or vanished dialog as
  success;
- move through any deletion request and confirmation steps, review the intended
  scope before submitting, and return focus predictably after a dialog closes;
- recover from lost access or a disconnect without being prompted to resubmit an
  unresolved action as a new one; and
- reach a safe help or escalation path without exposing board content in a
  public surface.

These are verification prompts, not claims about existing controls, shortcuts,
focus behavior, screen reader announcements, or supported clients. Record gaps
and leave the product-accessibility result pending for the owner under
[GB-T13.02.02.V1](../board-user-guide.md#manual-verification).

## Synthetic multi-user exercise

All names and outcomes below are fictional. The table tests consistency with the
lifecycle distinctions above; it does not simulate a service or establish
product behavior.

| Scenario | Participants and event | Expected outcome from the documented distinctions |
| --- | --- | --- |
| `PENDING-EXPORT` | Admin Ada can read Board A. Writer Bo begins an export; viewer Cy asks whether it is ready before a completion result is available. | Cy and Ada must call it pending or unresolved, not completed. The user guide says pending edits are not saved until confirmed; the privacy contract similarly protects export release and does not make a missing result proof of delivery. |
| `ACCESS-LOST` | Bo's access is revoked while the download is interrupted. Ada sees no completion confirmation. | Further protected delivery is denied. Neither the interruption nor the denial proves that a complete external copy exists; leave completion unresolved and do not retry through an unverified route. |
| `DELIVERED-COPY` | Later, Bo has a confirmed completed copy; Ada receives an authorized deletion request for Board A. | Deletion may cover service-controlled copies under the eventual approved process, but cannot promise removal of Bo's already delivered copy. |
| `RETAINED-BACKUP` | A recovery operator finds a backup containing Board A after live deletion has been accepted. | Keep it isolated until independent deletion coverage and recovery checks are verified. Do not expose it or describe live removal as physical erasure of the backup. |

The expected outcomes follow the [privacy draft](../privacy-disclosure-draft.md),
[T9 security and privacy contract](../specifications/GB-T9-S1-security-privacy-contract.md#deletion-and-recovery-policy),
and [board guide](../board-user-guide.md#save-and-history). They are
contract-level reasoning only. Actual export delivery, revocation races,
propagation, backup isolation, deletion completion, keyboard access, and
Discord/browser behavior are not verified or proven. T9 verification and approved
privacy policy owners must supply that evidence before release.
