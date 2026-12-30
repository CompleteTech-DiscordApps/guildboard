# T7 mobile input exercise

**Stable ID:** `GB-T7.03.02.T1` (#249)  
**Evidence level:** pending; no physical-device or Discord observation is recorded here.

This exercise follows one unsaved note draft through touch activation, the
software keyboard, an orientation change, field correction and keyboard
dismissal. It checks visible focus, whether every field remains reachable by
scrolling, safe-area clipping and whether the draft survives each transition.
Use synthetic content only. Do not submit or imply a durable save.

## Physical Discord runs

Run iOS and Android as separate exercises in the actual Discord Activity. Do not
combine their observations with each other or with local viewport emulation.
Use a fresh Activity launch and an approved test account and board when those
become available. Until then, leave every result pending. Do not invent a
breakpoint or infer supported client sizes from these steps.

### iOS: iPhone, Discord and VoiceOver

Record the iPhone model, iOS build, Discord stable build, VoiceOver state and
Activity/app build. Start in portrait with VoiceOver on. Open the note editor,
move by touch to **Note text**, and activate it with one pointer contact. Record
whether the software keyboard opens, whether focus remains visibly indicated,
and the spoken field name and value. Enter a short synthetic draft, then move
to **Horizontal position** and enter a deliberately invalid value. Scroll the
form until the field and its error are visible; record whether the keyboard or
safe-area edge clips either one.

Rotate to landscape while the keyboard is open. Record orientation, focus,
keyboard visibility, scroll position, usable safe-area edges and whether both
fields can still be reached. Correct the position value, then dismiss the
keyboard using the device's normal dismissal gesture. Confirm the corrected
text and value remain in the form and that focus does not jump to unrelated
content. Reopen the keyboard and verify the same draft is still present. Do not
activate **Save note**.

### Android: device, Discord and TalkBack

Record the device model, Android build, Discord stable build, TalkBack state
and Activity/app build. Start in portrait with TalkBack on. Repeat the same
one-pointer activation, draft entry, invalid position, scroll reachability,
landscape rotation, correction, keyboard dismissal and draft-preservation
sequence. Record spoken labels and values, focus visibility, keyboard
occlusion, safe-area clipping and any change in scroll position separately
from the iOS run. Do not press Save.

For either physical run, stop and mark the relevant observation blocked if the
actual Discord Activity, supported client/build information, or device access
is unavailable. An emulator or browser viewport does not fill those evidence
fields.

## Local viewport emulation

Use the T7 shell fixture locally to rehearse the same edit sequence at narrow
and wide viewport sizes. Record the browser and exact viewport dimensions, and
label all results **local viewport emulation**. Open the fixture fresh, activate
**Board details** with one pointer, close it, then activate **Note text** with
one pointer. Enter a draft, move focus to **Horizontal position**, enter an
invalid value, and scroll the form. Change viewport orientation/dimensions
while the field is focused, correct the value and dismiss the software
keyboard if the emulation offers one. Confirm the text and corrected value
remain visible in the form. Do not activate **Save note**. If the desktop browser does not
provide a software keyboard, record that as unavailable in emulation; do not
describe it as a device result.

This local run can expose layout and draft-state regressions in the synthetic
shell. It cannot establish touch behavior, physical keyboard occlusion, safe
areas supplied by Discord, VoiceOver or TalkBack output, or real Activity
behavior.

## Record and disposition

For each run, include date/time UTC, full candidate commit, app build, client
and OS/device builds, assistive technology and version, viewport/orientation,
exact steps, observed focus and spoken output, scroll reachability, safe-area
clipping, keyboard state, draft text/value before and after each transition,
and a redacted trace or screenshot hash where permitted. Keep actual iOS and
Android records separate. Preserve failures and unexpected focus movement.

The matching T12 research-matrix rows are `discord-ios` and `discord-android`.
Each requires `app-build-sdk`, `discord-os-at-device-builds`,
`supported-platform-setting`, `safe-area-rotation-soft-keyboard`,
`touch-speech-focus`, `background-foreground-reconnect` and `trace-hash-date`.
The offline test resolves these exact names against the matrix; each row remains
`not-run` until qualifying physical Discord evidence is collected. Actual
Discord access, registered Activity and supported client/build scope are
unavailable in this offline exercise, so physical results and platform
acceptance remain pending.
