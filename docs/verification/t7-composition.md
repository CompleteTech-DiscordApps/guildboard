# T7 input method composition worksheet

This worksheet pairs with the local [T7 shell fixture](../../research-fixtures/t7-shell/index.html) and its [synthetic composition test](../../research-fixtures/t7-keyboard-focus/ime.test.mjs). The shell contract keeps an editable draft separate from accepted text, limits trimmed note text to 1–80 UTF-16 code units, validates on submit, and reports feedback through its status and alert regions ([GB-T7.S1](../workstreams/T7.md#versioned-state-and-errors)). The Node test dispatches `CompositionEvent` and `InputEvent` objects from script and invokes `form.requestSubmit()`. It does not produce operating-system candidate UI, actual input-method events, or user-generated Enter behavior. Those observations below require a real input method and remain pending until someone performs them.

## Setup and evidence

Use a fresh local tab for each branch. Record the full tested repository revision, a clean or dirty state, test command and result. Record OS and device, browser and version, input method and version/language, whether it is hardware or on-screen, viewport and zoom. Use synthetic text only. Do not put personal text in this worksheet.

Use these sample values:

- Accepted starting note: `Planning note` (revision 0).
- Candidate text: `cafe` followed by a combining acute accent (`U+0301`), then `🙂` (a supplementary Unicode scalar), then ` review`.
- Near-limit text: 39 repetitions of `e` + combining acute accent (78 UTF-16 code units), then one supplementary `🙂` (2 code units): 80 total.
- Over-limit text: the near-limit value followed by `x`: 81 code units.

## Candidate selection and Enter

1. Open the fixture in a fresh tab. Tab to **Note text** and start the selected input method. Type `cafe`, choose the composing sequence that adds a combining acute accent, and pause while the candidate window is visible. Record the candidate UI and any visible shell status before selecting a candidate.
2. Select the candidate with the input method's normal candidate-selection action. Do not press Enter yet. Record the final field value, status text, focus target, and whether the candidate window closed. The expected fixture state after the completed text is a local draft; accepted note and revision should remain `Planning note`, `0`.
3. Start another composition in the note field. Test Enter once to confirm a candidate using the input method's normal workflow. Record whether it confirms the candidate, submits the form, moves focus, or does something else. If Enter leaves a candidate window open, record that. Do not assume one browser or input method's behavior applies to another.
4. With composition complete and the intended draft visible, explicitly navigate to **Save note** and activate it. Expect a pending simulated receipt, unchanged accepted note and revision 0, and a read-only field. Activate **Return accepted receipt**. Expect a simulated saved revision 1 with the final note. This fixture receipt is not a server save.

## Cancellation and boundary values

1. In a fresh tab, start a composition and type a partial candidate. Cancel it with the input method's normal cancellation action. Record whether the original field text is restored, the candidate UI closes, focus stays in the field, and the shell reports a draft or returns to ready. Then explicitly submit only if a draft remains and record the result.
2. In a fresh tab, enter the 80-code-unit near-limit sample, complete composition, and explicitly submit. Expected fixture result: pending simulated receipt; accepted values stay unchanged until the simulated receipt is returned.
3. Repeat with the 81-code-unit sample. Expected fixture result: no operation or revision; an alert says `Enter 1 to 80 characters of note text.` and focus moves to **Note text**. Record the actual candidate UI, final string, status, alert and focus.

## Access withdrawal during composition

1. In a fresh editor tab, focus **Note text**, start composition and enter a partial candidate. While composition is active, navigate to **Confirm loss of write access** using the tested environment's normal focus navigation and activate it. Record whether the candidate UI closes, where focus goes, the retained field value, status and Save availability. The fixture's synthetic expectation is view-only, no operation, retained draft in a read-only field, accepted note still `Planning note` at revision 0.
2. If the input method can still produce a composition-end or input update, record it without treating the event sequence as identical across platforms. Try an explicit Save activation and record whether it causes any operation or revision. The fixture must not submit after write access is removed.
3. In another fresh tab, repeat the active composition then activate **Confirm loss of read access**. Record candidate UI dismissal, focus, visible/accessible field content and status. The fixture withdraws board content and clears the fields; this does not establish how a real browser or input method handles its candidate window on access withdrawal.

## Observation record

Copy this block for every device, browser, input method and branch. Leave unobserved fields as `NOT RUN`; do not turn an expected result into an observation.

```text
Branch: candidate selection / Enter / cancellation / limit / write withdrawal / read withdrawal
Date and tester:
Full repository revision and clean/dirty state:
OS and device; browser and version; viewport and zoom:
Input method, version/language, and hardware or on-screen:
Action actually performed:
Candidate UI observed and how it closed:
Field value (synthetic text only) and character-count method:
Status text, alert text, accepted note and revision:
Save availability and whether a simulated operation was created:
Focus before and after; visible focus:
Result: PASS / FAIL / BLOCKED / NOT RUN
Mismatch or blocked reason:
```

Real input method candidate selection, Enter handling, cancellation, focus behavior, browser-generated event ordering, Discord Activity iframe behavior, and screen reader announcements are pending human observation. Synthetic fixture checks do not prove any of them or establish accessibility acceptance.
