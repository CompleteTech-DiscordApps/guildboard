# GB-T13.02.02.V1 — Board disambiguation rehearsal

**Evidence level: synthetic manual rehearsal. Product and participant verification: pending.** This worksheet covers finding the intended board when authorized boards share the same display name. It uses fictional records and checks what a participant can establish from their own current authorized context. It does not set routing policy, change the guide claim register, or establish an implemented control. Any quoted interface text is illustrative.

The [provisional board guide](../board-user-guide.md#manage-boards) says to confirm the destination guild, board and channel before a change. [ADR 0110](../adr/0110-roles-permissions-onboarding.md) keeps board access server-authorized and conceals unreadable boards; [ADR 0120](../adr/0120-api-and-bot.md) specifies the same public `NOT_FOUND` outcome for unknown, foreign and unreadable boards. A display name or channel default does not establish access or identify a board record. These decisions do not define how an application routes a selection.

## Fictional setup

Guild **Harbor Lantern** has two channels, `#studio` and `#review`. The participant has verified read access to the following records at the start of the exercise:

| Board record | Channel context | Display name | Initial state |
| --- | --- | --- | --- |
| `board-17` | `#studio` | Launch Notes | Default for `#studio`; participant has it open |
| `board-42` | `#review` | Launch Notes | Explicitly selected by the participant |
| `board-63` | `#studio` | Launch Notes | Another authorized board; not the current selection |

Later, an authorized administrator records `board-63` as the `#studio` default; the default changed from `board-17` to `board-63`. The participant's former selection, `board-17`, then becomes unavailable to that participant. Separately, the renamed board is `board-42`, now called **Launch Review**, without changing its record identity. These are independent facts in the rehearsal; a changed default or rename does not silently identify or authorize another record.

## What the participant can verify

From their own current authorized context, the participant can report the verified guild and channel, the board display name shown for their current view, and any stable board identity actually exposed by the implemented authorized view. They can compare those facts with their intended destination. They must not infer a record from a matching name alone, from a previously opened view, or from a default that changed elsewhere. If the application does not expose enough authorized context to distinguish same-name records, the destination is unresolved.

Illustrative wording only: “Current board: Launch Notes · #review · board-42.” The product may use different wording or provide no such label. Do not treat this example as a required interface or routing behavior.

An authorized administrator can help by checking the exact intended guild, channel and board record in the administrator's own authorized context, and by confirming the participant's current access to that record. The administrator can ask the participant to share only the status visible in the participant's own context. Do not enumerate, name, confirm, or use hidden boards to help disambiguate. Unknown and unreadable destinations remain indistinguishable to the participant.

## Scenario outcomes

“Expected destination” means the record already established by a verified current authorized context in that scenario. It is not a rule for how the product should choose a record. For unresolved scenarios, **NO WRITE** means stop before drawing, editing, renaming, changing a default, or retrying a pending action. Ask an authorized administrator for a scoped check; do not test candidate records.

| Scenario | Verified facts available in the participant's current context | Expected destination |
| --- | --- | --- |
| CONFIRMED-EXPLICIT-BOARD | In `#review`, current authorized context identifies `board-42`; its display name is Launch Notes. The `#studio` default was changed independently. | Expected destination: board record `board-42` in `#review`. The current verified explicit context identifies it. [manage boards](../board-user-guide.md#manage-boards) · [join and draw](../board-user-guide.md#join-and-draw) |
| CONFIRMED-CHANGED-DEFAULT | In `#studio`, an authorized current context confirms the recorded default is `board-63` and the participant's current board context identifies `board-63`. | Expected destination: board record `board-63` in `#studio`. Both facts are confirmed; this does not imply that an already-open view changed automatically. [manage boards](../board-user-guide.md#manage-boards) · [permission recovery](../board-user-guide.md#permission-recovery) |
| CONFIRMED-RENAMED-BOARD | In `#review`, the participant's authorized current context identifies `board-42`; the shown name is now Launch Review. | Expected destination: board record `board-42` in `#review`. The verified record identity remains the discriminator; the name changed. [manage boards](../board-user-guide.md#manage-boards) · [join and draw](../board-user-guide.md#join-and-draw) |
| UNAVAILABLE-FORMER-SELECTION | The participant's former `board-17` selection is unavailable. The participant cannot verify a current authorized context for that record or a replacement. | **NO WRITE.** Expected destination: unresolved; stop and ask an authorized administrator to check the participant's current access and intended destination. Do not infer deletion, existence, a redirect, or fallback. [permission recovery](../board-user-guide.md#permission-recovery) · [manual verification](../board-user-guide.md#manual-verification) |
| AMBIGUOUS-CURRENT-CONTEXT | In `#studio`, more than one authorized record has the name Launch Notes, and the participant's current context exposes no verified record identity. | **NO WRITE.** Expected destination: unresolved; stop and ask an authorized administrator to check the exact intended record without revealing hidden boards. [manage boards](../board-user-guide.md#manage-boards) · [permission recovery](../board-user-guide.md#permission-recovery) |

## Keyboard checkpoint

If a board chooser or current-board control exists in the candidate product, navigate to it using the keyboard only. Confirm focus is visible, that focus can move among the participant's authorized choices, and that the participant can identify the focused choice before activating it. Check that duplicate display names have an available authorized discriminator such as channel and record identity. If focus is lost, the discriminator is absent, or the active destination cannot be confirmed, stop without editing and record the observation for the owner. This worksheet does not claim that such a control exists or prescribe its keys.

## Spoken-label checkpoint

If the candidate product exposes an accessible name or speaks current-board status, have a screen reader user or qualified accessibility reviewer confirm that the spoken label identifies the visible board and its channel, and distinguishes same-name records using only information the participant is authorized to see. A spoken display name by itself is ambiguous when names collide. If the label omits the needed distinction or exposes an unauthorized board, stop without editing and record the issue. No screen reader or supported client was available for this offline rehearsal.

## Redacted support example

Fictional, redacted support example (all account details [redacted]):

> “I intended the board in `[channel redacted]`. My view says `Launch Notes`, but I cannot confirm which authorized board record is open. I have not edited or retried. Please check my access and intended destination in the administrator view. `[account, guild, board IDs, links, and content redacted]`.”

Route the report privately through the applicable support path. Keep credentials, invite/session links, board content, hidden board names and unnecessary account or tenant identifiers out of the report. The administrator should confirm only the participant's authorized target and access; a generic unavailable result must not be used to reveal whether another board exists.

## Evidence blanks and limits

Leave these fields blank until evidence is collected:

- Product revision: ______
- Client and assistive technology: ______
- Keyboard and spoken-label observations: ______
- Feature owner review: ______
- Participant observation: ______

This offline rehearsal checks written scenario coverage and guide links only. It does not verify routing, board access, rename/default behavior, keyboard interaction, screen reader output, Discord, a server, or a real device. Product owners must establish the actual current-context signal and routing behavior. The guide verification owner and accessibility owner must run the applicable client and participant checks and retain exact revision and observations under [manual verification](../board-user-guide.md#manual-verification).

## Focused offline check

Run from the repository root:

```sh
python3 -I -m unittest discover -s tests/verification -p test_t13_board_disambiguation.py -v
```

This local test validates scenario labels, explicit outcomes, accessibility checkpoints, redaction markers, and guide links. It does not exercise product behavior or authorize writes.
