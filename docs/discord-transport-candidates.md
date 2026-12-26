# Discord identity and transport candidates

This companion to the [Discord developer guide](discord-developer-guide.md#discord-http-wss-contract)
summarizes checked-in T1 and T8 candidates. It is pending revalidation under
[T13 guide ownership and claims](specifications/GB-T13-S1-documentation-release-contract.md#guide-ownership-and-claims),
including review by the identity and transport owners and client and security
consumers. It does not establish a running service, a supported interface or
real Discord, browser or GoDaddy behavior.

## T8 transport slice

The [T8 Fastify routes and OpenAPI 3.1](workstreams/T8.md#fastify-routes-and-openapi-31)
candidate describes the following OpenAPI paths (`{boardId}` is a required
UUID path parameter; Fastify uses `:boardId`):

| Method and path | Candidate operation |
| --- | --- |
| `GET /v1/boards/{boardId}` | Read board metadata as `BoardStateV1`. |
| `POST /v1/boards/{boardId}/operations` | Submit a `CommandV1` and receive a `ReceiptV1`. |
| `GET /v1/boards/{boardId}/ws` | Upgrade to WebSocket with selected subprotocol `guildboard.v1`. |

The fixture uses only `fixture.set-label`, with `payload: {label}`, to test
the command contract offline. It is not a product action. The candidate uses
OpenAPI **3.1**, Guildboard route prefix `/v1`, and logical message `version: 1`;
these are distinct from upstream Discord REST **v10** and the research-pinned
Embedded App SDK **2.5.0** discussed in the [guide](discord-developer-guide.md#planned-openapi-and-websocket-contract).
The T8 fixture represents a required server session with an OpenAPI extension;
T1 must supply the credential carrier for a runtime security scheme.

The [T8 WebSocket rules](workstreams/T8.md#websocket-version-and-bounds)
require scoped authenticated read access and exactly one offered subprotocol,
`guildboard.v1`. The candidate binds the socket to the session and board,
rechecks authority for commands and protected releases, and requires a new
upgrade after a session context change. Reconnect, release fencing and unknown
command outcomes remain subject to the full T8 and T0 contracts.

## T1 exchange and refresh

The [T1 exchange and provenance](workstreams/T1.md#exchange-and-provenance)
candidate binds a short-lived, single-use server transaction to the initiating
flow, approved application, origin and exact redirect, and guild/channel
selectors. It requires flow-specific binding and provider evidence for S256
verifier and code binding. A serialized claim permits at most one session;
failed or ambiguous exchanges retire the claimed transaction. The server
independently verifies identity, membership and channel access before issuing
an opaque session; client context and role claims are not authority.

Under [T1 refresh and revocation](workstreams/T1.md#refresh-and-revocation),
stale or unavailable authority fails closed. A refresh requires newer, freshly
verified evidence for the same user and scope; it rotates the handle and
advances the generation while preserving the original hard expiry. If rotation
fails after newer evidence is accepted, the old session is retired. Renewal
beyond hard expiry requires a fresh authorization transaction. Protected
HTTP/WSS use and releases recheck session, membership, scope and policy; a
previously committed write remains durable even if its later release is denied.
Actual provider binding, session carrier, cookies and runtime ordering require
integration evidence, as described in the [T1 handoff](workstreams/T1.md#offline-acceptance-and-consumer-handoff).

## Offline transport check

From the repository root, with the project's Node 24 toolchain:

```sh
node --test tests/engineering/t8-transport-contract.test.mjs
```

The [T8 candidate evidence](workstreams/T8.md#candidate-evidence-and-review)
describes its synthetic sessions and in-memory state, allowed and denied paths,
and modeled retry and release cases. It does not verify real Fastify hooks,
network sockets, Discord identity, durable transactions or GoDaddy routing.
Runtime instructions and support claims remain pending the relevant owner,
independent verification and real-environment evidence in the
[guide handoff](discord-developer-guide.md#evidence-and-independent-verification).
