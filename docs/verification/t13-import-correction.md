# Provisional import correction walkthrough

This is a provisional companion walkthrough for **GB-T13.02.02.T1**. It is
based on the offline canvas import-review fixture and does not document a
shipped import flow. The repository has no runnable application or verified
import UI. The fixture reviews one bounded content envelope; it is not a
complete board-file importer and does not prove that any particular file
format is supported.

## Before another attempt

Keep the original file unchanged. Make a separate working copy before any
correction, and record which copy you reviewed. Check that you have selected
the intended guild and board through the authorized workflow. A preview does
not grant access, confirm a write, or show that an import was accepted.

Use the decision table to classify what is known. If the service or access
state is unavailable, or the previous submission might have committed without
a visible result, stop. Do not submit the same content again or make a new
copy to retry until the authorized service owner has reconciled the previous
attempt. A timeout or missing acknowledgment does not prove that nothing was
saved.

| Situation | Safe next step | Stop/unknown outcome |
| --- | --- | --- |
| UNSUPPORTED | The fixture returns `UNSUPPORTED_VERSION` and no preview entries for an unsupported version. Preserve the original. Check the source application's export/version information and intended destination with an authorized board owner. If the source can produce a separately saved version the destination documents as compatible, review that copy first. | Do not rename an extension, strip unknown fields, or assume a conversion/repair tool exists. The fixture does not define supported whole-board formats. |
| ASSETS | The fixture marks a reference `unresolved` when its asset ID is absent from the caller-provided scoped inventory. Preserve the original and check the source and intended destination with an authorized owner. Confirm any needed asset can be made available through an authorized workflow before a new attempt. | Do not treat an unresolved reference as proof that an asset was deleted, belongs to another board, or can safely be fetched. The fixture opens or fetches no asset. |
| OVER-BUDGET | The parser returns `PAYLOAD_TOO_LARGE` for encoded-byte, depth, entry, text, or URL limits. Keep the original. Ask the authorized owner which local limit was reached, if safely available. If correction is possible in the source application, make a separate copy, remove only content you may remove, then compare it before another attempt. | Do not assume content-envelope limits are a whole-board file-size limit or that splitting, compression, or editing will make a file supported. |
| ACCESS-LOST | Access is lost after preview; the preview does not establish continuing read or write authorization. Stop using the preview. Reconfirm the account, guild, destination board, and current access through an authorized administrator or organizer. Resume only through the approved flow after access and destination are confirmed. | Do not switch destinations, ask another person to import under broader access, or treat the earlier preview as permission to write. |
| UNKNOWN-ATTEMPT | No result or acknowledgment is visible, or the service became unavailable during submission. Stop and preserve the original and details needed for authorized reconciliation. Wait for the service owner to check authoritative destination state. Resume only if an accepted recovery flow is available; otherwise leave the unknown outcome unresolved. | Do not retry with a new identity, duplicate the board, or claim success or rollback from a timeout. |

## Accessible review and support handoff

If the preview cannot be reviewed with your input method, ask an authorized
organizer to provide a concise text summary of the entries and any unresolved
asset count, or to read the relevant status aloud. A text summary is an
alternative for understanding the review; it does not grant board access or
permission to import. Keyboard navigation, screen-reader announcements, focus
behavior, and supported client accessibility are not established by this
fixture and remain to be verified on an actual candidate.

For support, ask the designated support owner for the current private route
before sending sensitive details. Until that route is established, share only
the refusal category and approximate time through an available non-sensitive
channel. Do not attach the original board file or paste board content, private
URLs, asset IDs, account or guild identifiers, credentials, or tokens into a
public report. If those details are required to investigate, ask the support
owner for an authorized private transfer method.

## Evidence and limits

The local [canvas review fixture](../../research-fixtures/canvas/import-review.mjs)
and its [tests](../../research-fixtures/canvas/import-review.test.mjs) establish
only deterministic projection behavior for synthetic content: unsupported
versions yield no preview entries, unresolved asset references are identified
against the supplied inventory, and the content parser enforces its documented
bounds. The parser's [focused bounds tests](../../tests/engineering/import-unicode-bounds.test.mjs)
exercise encoded size limits. The fixture does not fetch assets, authorize a
destination, perform an import, or settle a write outcome.

The [board guide](../board-user-guide.md) is provisional and assigns actual
workflow and accessibility verification to GB-T13.02.02.V1 (#435). The
[accepted T0 authority contract](../specifications/GB-T0-S1-system-contract.md)
requires current authorization and leaves uncertain outcomes unresolved until
settled. The
[T5 persistence and recovery contract](../specifications/GB-T5-S1-persistence-recovery-contract.md)
is marked proposed, not accepted. Its recovery language is therefore a
constraint for future verification, not evidence that a user-facing import or
reconciliation flow exists. Supported formats, repair tools, destination
controls, exact refusal messages, and behavior on real Discord clients remain
unproven. Product and verification owners must validate those details against
an implemented candidate before this walkthrough can be treated as an
operational manual.
