# apps/bot

Own least-privilege installation, slash command registration and verified interaction handling. Commands call the same authorization services as HTTP/WSS. Do not commit bot tokens.

## Interaction intake

`intake` consumes original alternating raw headers and a bounded raw byte stream.
It verifies the Ed25519 signature before decoding, checks the trusted clock and
returns PONG for a valid v1 PING. The caller must supply an Ed25519 public key,
a trusted UTC clock, the configured application ID, original headers and an
uncompressed body, and must enforce the byte ceiling while reading the network.
No listener or activation is provided. The caller must also enforce route and
connection limits and perform the ADR 0120 entry-point readback before enabling
an endpoint. The scanner caps nesting at 64 and object fields at 4096.

Every command currently fails closed without admission or execution. The
registered-command manifest, validated options, invocation-delay and clock
uncertainty bounds, scope continuity, durable replay binding and recovery,
authorization, and acknowledgement workflow must be integrated before any
command can be enabled. A signature timestamp is not proof of invocation age.
The test suite uses synthetic keys and a fake clock; it does not verify Discord,
a server, database, multi-process recovery, or any deployed system.

Run `npm run test --workspace @guildboard/bot` from the repository root.
