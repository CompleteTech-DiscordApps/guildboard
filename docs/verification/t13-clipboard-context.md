# Provisional participant rehearsal: inspect a copied selection

**Evidence level: fictional rehearsal. Product verification: pending.** This
exercise uses synthetic board names and content. It follows the board guide's
[drawing guidance](../board-user-guide.md#join-and-draw) and
[save and history guidance](../board-user-guide.md#save-and-history). Those
claims are planned or unresolved. This rehearsal does not establish a working
clipboard, preview, paste control, asset service, save receipt, or cross-board
transfer flow.

## Scenario

Mira is a fictional participant on a fictional board named “Harbor Notes.” She
selects a small diagram called “arrival plan.” Its accessible description is:
“Three labeled boxes connected left to right: Check in, Pack, Depart. No other
text or images.” The description helps another person identify the intended
selection without depending on color or canvas position. Mira checks that this
is the selection she means to copy.

The word **clipboard** below means the copied selection data held for a later
paste attempt. **Local preview** means a tentative view prepared on the device;
it says nothing about permission or server acceptance. **Durably accepted**
means the service has confirmed the addition was committed. These are separate
states; copying or seeing a preview does not mean an addition was accepted.

## Rehearse the decisions

| Situation | Safe decision | What remains unknown |
| --- | --- | --- |
| Mira copies “arrival plan.” | Treat only the selection data as clipboard contents. Do not describe the board as changed or saved. | Whether copying is available and what the actual clipboard contains. |
| The preview appears on the fictional destination “Harbor Notes — Archive.” | Compare the destination's verified guild and board identity, not just its similar name. Inspect the intended selection in the preview and cancel before submission if identity or contents do not match. | A matching display name alone does not establish the destination identity. This rehearsal does not assert that a preview exists in a product. |
| An image in the selection is unavailable. | Do not treat a missing image or placeholder as a complete selection. Cancel before submission and ask an authorized owner how to proceed. | Whether an asset can be fetched, copied, or accessed on another board. No automatic asset access is assumed. |
| Mira's editing permission was revoked before submission. | Stop. A local preview is not permission. Do not submit unless current write authority is verified through an authorized flow. | Whether the service would reject, defer, or otherwise handle the request; no live authorization was tested. |
| Mira decides the selection or destination is wrong before submission. | Cancel and leave the destination unchanged. Recheck identity and selection before starting a new deliberate attempt. | Whether cancellation removes local clipboard data; no product behavior is claimed. |
| Mira submits after verifying the destination and current permission. | Keep the result pending until an explicit durable acceptance is confirmed. If the response is missing or ambiguous, stop and reconcile the original attempt before trying again. | A preview or a click alone does not prove durable acceptance. |

Do not infer a cross-board transfer from copying. This exercise does not
promise that a selection can be pasted on another board. It also specifies no
keyboard shortcut. If destination identity, required assets, or current
permission cannot be verified, the safe stopping point is before submission.

## Accessible selection description

Before copying, state the intended selection in plain language: its type,
meaningful labels and relationships, and whether it includes text or assets.
For example: “Three labeled boxes connected left to right: Check in, Pack,
Depart. No other text or images.” Invite the participant to correct that
description before proceeding. Keep it brief and do not include private board
content in an unapproved channel. This is a rehearsal prompt, not a claim that
the product exposes an accessible selection-description feature.

## Local evidence and limits

The companion offline test checks this document's guide links, scenario
outcomes, state distinctions, accessibility prompt and safe stopping language.
It does not exercise clipboard APIs, permissions, asset access, preview,
submission, durable storage, a browser, Discord, or assistive technology.
Product owners and the GB-T13.02.02.V1 verification owner still need an
implemented candidate, approved synthetic data, and participant/client
evidence before treating any workflow as verified.

Run `python3 -B -m unittest discover -s tests/verification -p test_t13_clipboard_context.py -v`.
