# ADR 0100: Identity, membership evidence and sessions

Status: accepted for this campaign once merged (owner decision of 2026-12-26, "Decide and build"). Until it is merged it is proposed. Stable issue IDs: GB-T1.S1 ([#35](https://github.com/CompleteTech-DiscordApps/guildboard/issues/35)); GB-T1.R1 ([#34](https://github.com/CompleteTech-DiscordApps/guildboard/issues/34)) stays open for real-Discord evidence.

## Question and constraints

How does the Activity prove who a user is, whether that user belongs to the guild and may see the channel, and how long that proof is trusted?

Constraints:

- [ADR 0001](0001-editor-activity-vps-direction.md), [ADR 0002](0002-server-authority-and-interactions.md) and the [T0 contract §3](../specifications/GB-T0-S1-system-contract.md#3-identity-and-authorization-invariant): the server derives identity and tenant; client claims carry no authority; stale or unavailable evidence denies; revocation is fenced against commits and releases. T0 leaves the scopes, membership source and freshness bound to T1; this ADR fixes them.
- [T1 contract v1](../workstreams/T1.md#gb-t1s1-identity-trust-contract-version-1) and the [T9 OAuth and session review](../security/oauth-session-control-review.md) give the record shapes and the controls to satisfy. This ADR chooses values and mechanisms inside them.
- Least privilege: only the OAuth scope and bot rights that are needed, no privileged Gateway intent at first.
- No real Discord, server or device is available for this decision. Everything not shown by a cited source is marked **unproven** with the test that would prove it (section "Not proven on real Discord").

## Evidence

Discord facts come only from the dated observations already in `docs/research/`: [research v1](../research/t1-discord-feasibility.md) (sources D1–D13, O1, first observed 2026-10-25) and the [2026-11-16 source assessment](../research/t1-current-source-assessment-2026-11-16.json) (paragraph contexts, observed 2026-11-16T21:13Z; Discord pages are rolling documents). The pinned Embedded App SDK is 2.5.0 ([SDK evidence](../research/t1-sdk-evidence.json)). This ADR re-fetched nothing and ran no Discord, SDK or browser code.

| Used for | Source and what it says |
| --- | --- |
| SDK returns only a code | D6: `authorize` request has optional `state`, `code_challenge`, `code_challenge_method` (`S256`); the response lists `code` only. Declarations only, not a runtime test. |
| Server exchange, scopes | D7: server-side code grant, form-encoded token endpoint, least-privilege scopes, PKCE recommended for production. D7 describes redirect-flow state; it does not establish state binding for the SDK's postMessage flow. |
| `identify` | D8: `identify` gives the current user. `guilds.members.read` (selected-guild member) and `guilds` (guild list) are separate scopes. |
| Member, roles, overwrites | D9: member role IDs, role objects from the guild roles route, Get Guild Member returns one member; List Guild Members needs the privileged `GUILD_MEMBERS` intent; the single-member route's own prerequisites are **not** established by the source. D10: channel `guild_id` and `permission_overwrites`; bot visibility is not user access or presence. D11: roles combine with channel overwrites, permissions are strings needing big integers, ADMINISTRATOR bypasses Discord overwrites but not Guildboard's tenant boundary. |
| Intents | D12: `GUILDS` includes role events, `GUILD_MEMBERS` (privileged) includes member add/update/remove events; privileged intents need portal enablement and possibly review; a bot token is not intent approval. |
| Client claims | D2: client identity and channel data can be falsified; trusted facts need server checks. SDK `guildId`/`channelId` are nullable (research §"Least-privilege identity"). |
| Rate limits | D13: parse headers, honour `Retry-After`/`retry_after`, do not hardcode throughput. |
| Cookies | D2: iframe cookies need the full app domain with `SameSite=None; Partitioned`. |
| PKCE and CSRF in general | O1 (RFC 9700, January 2025): authorization servers must enforce the verifier when a challenge was sent and accept a verifier only if a challenge was sent; this does not show that Discord does. |
| Browser WebSocket | The browser `WebSocket` constructor takes a URL and sub-protocols and no custom headers (MDN, `https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/WebSocket`; seen through a search summary on 2026-12-26 and not re-read; no browser test run). The decision does not depend on it: tokens stay out of URLs in any case. |

## Alternatives and decision

### 1. Authorization: SDK code, server exchange, scope `identify` only

Decision:

1. The Activity waits for SDK ready (D1) and asks the server to start an **authorization transaction**. The server creates it only if the provider verification gate below is satisfied for the configured flow. The Activity then calls the SDK authorize with scope `identify`, the transaction's `state` and its S256 `code_challenge`. The SDK returns a code (D6).
2. The server holds the transaction: 256-bit random transaction ID (secret, only in the Activity's memory), `state`, PKCE verifier (server only), the claimed guild and channel IDs, application ID, approved origin and redirect parameters, and an expiry of at most 5 minutes. Transaction start is unauthenticated, so it is rate limited per source and the number of open transactions is bounded.
3. The Activity sends transaction ID, code and the same guild/channel selectors. Before claiming, the server validates syntax, transaction expiry, the configured flow and scope, and the initiating context against the stored application, approved origin, exact redirect parameters and guild and channel selectors. It also checks any state returned with the code. A pre-claim rejection leaves the transaction unchanged. After validation the server uses an atomic state change (unexpired and open → claimed) before calling Discord. Only the winner can call Discord or issue a session. A claimed transaction is retired on every failed or ambiguous outcome.
4. The server exchanges the code using the transaction's approved application and exact redirect parameters, the application credentials and the verifier. Before using the token, verify from authoritative Discord evidence for that token that the granted scope is exactly `identify`. Use the token response or another grant source verified by P1 for this SDK flow. The Activity controls the SDK scope request, so intended or requested scope cannot establish the grant. If the grant is missing, malformed, ambiguous or includes another scope, discard the access and refresh tokens, retire the claimed transaction and deny the exchange.
5. Only after the granted scope is verified does the server call the current-user route (D8) and take the user ID from that answer. It discards the access and refresh tokens and keeps only the user ID. The access token is never handed to the Activity. If a later capability needs the SDK `authenticate` command, that is a separate decision because it puts a token in iframe memory.

**State and provider binding.** The SDK declaration lists inputs for `state` and an S256 challenge and returns a code only. State propagation and provider enforcement of the S256 verifier, application and exact redirect bindings remain unproven.

- The server always sends an S256 challenge and always presents the verifier at exchange. `plain` is never used, and there is no fallback to a flow without a verifier that the server chose on its own.
- Provider-enforced PKCE is required before real sign-ins. State is not assumed to be echoed. Additional controls are: the one-use secret transaction ID in the Activity's memory, short expiry, the atomic claim, the client secret on the server, exact redirect parameters, the server-held guild/channel binding, and a fresh membership check on the exchange.
- If the SDK or provider returns state with the authorization code, compare it with the stored state before claim. If state is returned only at exchange, compare it before using the token and retire the claimed transaction on mismatch. If no state is returned, no comparison is possible.
- Without provider-enforced code binding, an attacker who obtains a victim's unused code (for example through injected script or a leak) can start their own unauthenticated transaction and redeem that code. The server's transaction claim, client secret and membership check can all pass, issuing a session with the victim's identity and real permissions. Injecting an attacker's code into a victim's transaction also causes login confusion. Local transaction controls do not bind a code to its originating transaction.
- Real authorization transactions stay disabled until P1 verifies how to establish the grant for each token and reject any exchange without proof of exactly `identify`, and P2 and P4 confirm that Discord's exchange of SDK-issued codes enforces binding to the transaction's S256 verifier, the approved application and the exact approved redirect parameters. The gate applies to the approved flow and configuration used at transaction start and exchange. Record dated evidence in #34. If verification fails or is unavailable, fail closed. Issue no transaction or session and allow no fallback. A correct verifier rejected by Discord or an SDK unable to send the challenge also fails closed. A different flow requires a new decision.

| Alternative | Assessment |
| --- | --- |
| Request `guilds.members.read` and read the member with the user's token | Not chosen at first. It adds a scope; it does not give channel overwrites, so the bot is needed anyway. The research lists it as a candidate (D8); this ADR differs by deferring it. It stays the fallback if the bot route proves unusable. |
| Request `guilds` to pick the guild | Rejected: partial guild list is not access (D8, research table). The SDK context gives the selector. |
| Start real sign-ins before verifying provider bindings and granted scope | Rejected because the flow requires provider enforcement of the S256 verifier, application and exact redirect bindings and an authoritative check of each token's scope. |
| Client-side/implicit token | Rejected: D7 describes the code grant for server use; token in the iframe. |
| Pass the user token to the Activity for SDK `authenticate` | Not now (see above). |

### 2. Membership evidence from bot REST reads

Decision: for the user ID from step 1 and the claimed guild and channel, the server makes these reads with the **bot token** (REST only, no Gateway connection, no privileged intent):

- the one guild member (role IDs) (D9, single-member route, not the member list);
- the guild's role definitions (D9);
- the channel, to check its `guild_id` equals the claimed guild and to read its overwrites (D10);
- the guild's owner ID and the member state needed for the permission calculation (**unproven**, see P5 and P6).

From these the server computes whether the user can view the channel using the combination rules of D11 with big-integer permission values. The evidence record holds: user, guild, channel, a boolean channel access, the bounded set of role IDs, observation time, deadline, and a version that only increases per scope (T1 contract "Membership evidence").

Rules:

- **Supported channel types.** Only guild text (`GUILD_TEXT`), guild voice (`GUILD_VOICE`) and guild announcement (`GUILD_ANNOUNCEMENT`) channels are supported. Deny every other type, including public, private and announcement threads, categories, forums, media, stages, DMs and unknown future types, with `NOT_FOUND`. This applies to both session selectors and interaction invocation channels. Supporting threads requires a separate decision covering parent visibility and private-thread membership or moderator access.
- **Client claims count for nothing.** SDK guild, channel, roles, permissions, participants and instance IDs are selectors only (D2, D10). A selector that does not resolve under the verified evidence gets the same `NOT_FOUND` as an unknown one.
- **What this proves and does not prove.** It proves membership and that the channel is viewable under Discord's permission rules. It does **not** prove that the user launched the Activity from that channel or is in that voice channel now (D10, research). Nothing in Guildboard may depend on presence until a separate source is found; such a feature stays blocked.
- **ADMINISTRATOR and owner.** They may pass the Discord view check (D11) but are given no Guildboard rights by it; T2 decides rights from roles and grants.
- Role IDs go to T2 as data. T1 does not map them to board rights.
- Bot rights: the smallest install permissions that make the reads work, and never Administrator or Manage Roles (research). Which exact permission the single-member and channel routes need is **unproven**.
- A bot that is not in the guild, cannot see the channel, or a user who is not a member produces one public outcome (`NOT_FOUND`) so the response does not reveal which. Internally the reasons stay distinct (not a member, no access, bot missing access, invalid bot token, rate limited, outage), without tokens or Discord bodies in logs. Invalid bot token raises an operator alert and returns `DEPENDENCY_UNAVAILABLE`.
- Calls respect `Retry-After` and buckets (D13), one refresh per scope at a time (single flight), bounded retries with jitter and cancellation. Exhausted retries mean unavailable evidence, never "assume still valid".
- Evidence for one decision is built from several reads. Its observation time is the **oldest** read's time, using the server's clock at the moment the request was sent. Ownership, role definitions and channel reads may be shared between users within their guild and channel scope, with the same age limit as member reads.
- Role count and field sizes have configured bounds; over the bound the evidence is unusable and denies.

| Alternative | Assessment |
| --- | --- |
| Privileged `GUILD_MEMBERS` intent and a member cache | Not at first: needs portal enablement and possibly approval (D12), caches go stale silently without a healthy connection. It is the later speed-up in decision 3. |
| Trust SDK context or the user's claim | Rejected (D2). |
| Member list route | Rejected: needs the privileged intent (D9) and is not needed for one user. |
| Bot permission calculation without the channel read | Rejected: overwrites decide channel access (D10, D11). |

### 3. Freshness: at most 60 seconds, unknown or stale means deny

Decision:

- Every **write** and every **protected read** needs membership evidence whose age is at most **60 s** when the check is made, on trusted server time. 60 s is the ceiling and the default when nothing is configured; configuration may lower it and a value above 60 s is refused at start-up.
- The check happens at HTTP request time, at WebSocket message time, and at the commit fence and every release fence defined in T0 §3 (including queued chunks, replays and ACKs). Staleness at the fence is judged at the fence, not at request start.
- At the configured freshness deadline, the server tries one refresh (single flight); evidence past that deadline cannot authorize a call. If the refresh succeeds and the user is still allowed, the call proceeds on the new evidence. Discord is never called inside the commit or release fence transaction: if evidence is stale there, the transaction rolls back, the server refreshes and runs the fence once more. If it fails or is unavailable, the call is denied with `DEPENDENCY_UNAVAILABLE`, with no write, no revision, no receipt, no outbox event and no protected bytes. Missing evidence, unknown version, an observation time in the future, and clock failure are treated the same way.
- If a refresh shows the member gone, or channel access gone, the session is **invalidated** (the request that discovers this and all later uses get `UNAUTHENTICATED`) and open WebSockets for it are closed. A change to the effective role set bumps the evidence version. Evaluate the role set against recorded removals before passing it to T2.
- Keep a source observation time and monotonic accepted version for each member read, guild ownership read, guild role-definition read and channel read. Key member reads by guild and member, ownership and role definitions by guild, and channel reads by guild and channel. Order each source against its own last accepted observation. Server request-start times order local requests and measure age. Record each request's start and completion so a delayed reply is compared with every overlapping observation of the same source, including ones published through other channels. Keep the accepted observation separate from overlap history. An older or tied agreeing reply leaves its version and freshness deadline unchanged. The oldest input time is used only for the combined evidence freshness deadline.
- **Conflicting observations.** Overlapping or tied reads that disagree about authority have unknown provider order unless verified provider evidence establishes it. Publish the conflict and advance the affected evidence versions and member or policy generations under the member fence before any further affected commit or release. Apply this to membership, member state, role assignments, ownership, role definitions and channel overwrites. A reply that observes a loss must reach the fence even if its request started earlier or a later request has already published. Deny any authority that depends on the disputed values across all affected channels and keep independently sufficient authority usable on current evidence. Older replies can be discarded after checking for conflicts and losses. Keep the affected authority fenced until verified provider evidence resolves the ordering. A repeated value on its own cannot resolve an ordering conflict. Return the unavailable-evidence result when the decision depends on a disputed value.
- Authorization is ordered through the `(guild, member)` fence across all channels. Under that fence, publish each newer membership or role-set observation even if another input is stale or the combined refresh cannot authorize. A member removal or role change bumps the member generation used by policy fences and invalidates affected evidence across channels in the same transaction. Publish guild source changes under the affected member fences before any affected evidence can authorize, even when the refresh cannot authorize its own channel. A verified ownership transfer advances the ownership version and invalidates evidence for the former and new owners across all channels, including cached access derived from ownership. Role-definition and channel changes invalidate all evidence that depends on them. Fan-out or equivalent generation checks must cover every affected member and channel. At commit and release, require evidence computed from current, mutually compatible source versions. If those versions are unavailable, deny and refresh.
- **Strict evidence** is required for control actions: every read behind the decision is sent after the request arrived. No shared cache is used and no earlier in-flight refresh is joined.
- The channel checked is the session's channel, or for a bot interaction the invocation channel. Boards are guild-scoped; board visibility requires a separate T2 policy decision and cannot be inferred from Discord channel permissions. The precise control-action set and board visibility rules remain pending; deny those operations until the relevant policy is accepted.
- **Two kinds of caller** reach the command service: a `session`, or a signed `interaction` (`userId`, `guildId`, `channelId`, `interactionId`). Both need evidence of at most 60 s at every fence. Only a session has expiry and revocation. A signed interaction proves who acted, not that the membership is current.
- **Revocation delay:** the configured deadline bounds local evidence age, not time from a Discord change to denial. Discord REST may continue returning old data; until P7 establishes propagation, that delay is unbounded. Once a removal is observed, publish it through the member fence before further authorization.
- **Restoring removed authority.** Record the removal durably under the same fence, scoped to the member and the authority lost. Cover membership, role assignments, owner-derived access and permission losses from member state, role definitions or channel changes. Keep the affected authority denied for session and interaction callers. Request-start ordering orders local reads, so a later or repeated REST response with the old value cannot restore the removed authority. A fresh sign-in, cache expiry or a process restart cannot clear the record. Use independently established authority for unaffected rights when sufficient. If the removal record or its continuity cannot be verified, deny the affected access.
- **Conflicting ownership.** Any reply naming a different owner conflicts with the last accepted owner, including a candidate absent from local history or present in the removal records. Non-overlapping requests and repeated replies still have unknown provider order. A recorded removal describes an earlier tenure. Ownership may have returned to that former owner. Publish the conflict and invalidate owner-derived access across all affected channels for the accepted owner and every candidate before commit or release. Retain the last accepted owner and existing removal records. Only verified provider ordering can resolve the conflict. Verified evidence can confirm the accepted owner or establish a transfer. A verified transfer grants owner-derived access to the new owner on current evidence and durably records the former owner's loss. No such ordering is established for Discord REST. If continuity of the existing ownership or removal record cannot be verified, deny the affected access. Independently sufficient role-based access remains usable on current evidence.
- Clear a recorded removal only through the same fence using verified provider evidence of a regrant for the same authority, ordered after the recorded removal by a provider revision or a verified consistency guarantee for the chosen source. No such evidence path is established for Discord REST. Keep the removal in force until a reviewed decision identifies and verifies one. When a regrant is accepted, advance the affected generations and require freshly evaluated evidence at the write and release fences. Intents prepared before invalidation stay fenced.
- Writes already committed stay committed; a denial at release does not undo a commit (T0).
- Gateway events (`GUILDS` role and channel events, `GUILD_MEMBERS` member events) for faster revocation are a **later step**. They may only shorten the delay (invalidate evidence early); they never extend the configured local evidence deadline, and an unhealthy Gateway connection never extends the life of evidence (D12; the privileged intent needs portal and possibly review).

| Alternative | Assessment |
| --- | --- |
| Check only at login | Rejected by T0 §3. |
| 30 s window as in the T1 fixture | The fixture's 30 s and 120 s values are test inputs (T1 contract). The ceiling here is 60 s; the fixture need not change. |
| Longer cache, rely on events | Rejected: events can be lost; D12 approval unknown. |
| Check on every request with no cache | Not needed, and the rate limits (D13) make it fragile. |

### 4. Sessions: opaque token in memory, header, hash stored, 1 hour hard limit

Decision:

- On success the server creates a session: 256 bits from a cryptographically secure random source, encoded for headers. Only its **SHA-256 hash** is stored (the token has enough entropy that a slow hash or salt adds nothing). The token is never stored, logged or sent anywhere but to the one Activity instance in the exchange answer.
- Stored record: user ID, hash, generation, verified guild, verified channel access, issued time, hard expiry, membership evidence version, revoked time (T0 session tuple). Hard expiry is **issue time plus 1 hour**. It is never extended: evidence refreshes do not change it and no sliding window exists. After it, the user authorizes again (a new transaction).
- The Activity keeps the token **in memory only**: no cookie, no local or session storage, no URL, no logs, no telemetry. It is sent in an HTTP header on every request (`Authorization` with the bearer scheme). No cookie means no ambient authority, so session CSRF does not apply to the session itself. Enforce an approved exact origin; route paths, proxy handling and detailed origin rules remain pending T8/T10 decisions (T9 review "Origin and CSRF").
- **WebSocket:** [T8](../workstreams/T8.md#websocket-version-and-bounds) and `AGENTS.md` require authenticated, scoped read access before upgrade; a missing session gets HTTP 401 and no upgrade. First-message authentication alone cannot satisfy that requirement. The browser bootstrap mechanism is unresolved: do not enable the browser board socket until T8 and security agree on a compatible mechanism and its origin, credential handling, limits, status codes and fixtures. Tokens never go in URLs. Reconnects require a new authenticated scoped upgrade. A reload or restart of the Activity loses the token and requires a new exchange.
- **Logout and revocation** set the revoked time. All HTTP and WSS uses are checked against it, including already open sockets. A session whose evidence cannot be established stays unusable, not revoked, until evidence returns or the session expires.
- **Session binding:** a successful server-side evidence refresh preserves the session ID, handle, generation and hard expiry for the same user and scope. This preserves the authenticated T8 socket binding across refreshes. Track changes in authority through membership evidence versions and member or policy generations. Each command and protected release checks current authority. Confirmed membership or channel-access loss, logout, revocation and expiry end the session. A new exchange issues a new session and may revoke the old session for the same user and scope. The number of live sessions per user is bounded.

| Alternative | Assessment |
| --- | --- |
| Cookie session (D2: `SameSite=None; Partitioned`, exact app domain) | Rejected for now. The behaviour in each client is unproven (research "Cookie alternative"), and it brings ambient authority and CSRF duty. Revisit only after a real-client test. |
| Self-contained signed token (JWT) | Rejected: cannot be revoked or fenced without a server lookup, and "only a hash stored" would not hold. |
| Token in the WebSocket URL | Rejected: URLs end up in logs and proxies (T9: credentials out of application URLs). |
| Token in `Sec-WebSocket-Protocol` | Rejected: still part of the handshake and the proxy's treatment is unknown. |
| Long or sliding sessions | Rejected: stretches the exposure of a leaked token. |
| Token in local/session storage | Rejected: persists across reloads, readable by any script. |

The in-memory token can be read by script running in the Activity (research: "exposes the bearer to injected scripts"). Reducing that exposure belongs to the content security policy and dependency controls (T7, T9, T10), not to this decision.

## Failure behaviour

| Situation | Public result | Effect |
| --- | --- | --- |
| Malformed, oversized, duplicate or unknown fields, unsupported version | `INVALID_MESSAGE` / `UNSUPPORTED_VERSION` | Nothing claimed, nothing issued. |
| Required SDK code binding, granted-scope verification or approved configuration is unavailable | `DEPENDENCY_UNAVAILABLE` | No real transaction started and no session issued. |
| Unknown, expired or already claimed transaction | `UNAUTHENTICATED` | No new claim, provider exchange or session. |
| Pre-claim binding mismatch, including wrong selectors, application, origin, redirect or returned state | `UNAUTHENTICATED` | The open transaction is unchanged. No provider exchange or session. |
| Discord refuses the code, verifier is wrong or missing, consent is denied, returned state at exchange is wrong, or the granted scope cannot be verified as exactly `identify` | `UNAUTHENTICATED` | The claimed transaction is retired. No session is issued. |
| Null or missing SDK guild or channel (DM, group DM, user-installed launch) | `NOT_FOUND` | No tenant guessed; no fallback to another guild. |
| User not a member, no channel access, foreign guild/channel, bot not in guild | `NOT_FOUND` | Same answer for all; no session. |
| Discord 429, 5xx, timeout, bot token invalid, evidence missing or past the configured freshness deadline and refresh failed, or required authority depends on an unresolved evidence conflict | `DEPENDENCY_UNAVAILABLE` | Writes and protected reads denied; no revision, receipt, outbox event or protected bytes. Existing commits stay. |
| Session unknown, expired (1 h), revoked, superseded, or removed from guild/channel | `UNAUTHENTICATED` | Sockets closed. |
| Authenticated, enough evidence, but T2 policy says no | `FORBIDDEN` | Handled by T2. |
| Ambiguous exchange outcome (timeout after the code was sent) | `DEPENDENCY_UNAVAILABLE` | The claimed transaction is retired. The client starts a new one. No session is issued. |
| Crash between creating the session and answering | none | Session exists with no holder; it expires at 1 h and can be found by user ID and revoked. |

Errors use the T0 safe envelope: no input values, token, roles, Discord bodies or tenant existence details.

## Contracts and security implications

- Secrets: client secret, bot token and Discord tokens stay on the server, out of the iframe, URLs, logs and exports. Codes and session tokens are never logged. Session token hashes are not board data and stay out of exports and general backups (T9 classification).
- Tenant isolation: one session is for one verified guild and channel. Changing either needs a new transaction. Resources resolve under that guild; foreign and unknown look the same.
- No new standing privilege: the bot needs read access only; no privileged intent; scope `identify`.
- Abuse paths covered: replay and concurrent redemption (atomic claim), expired transactions, cross-guild selectors, observed role removal during editing (member fence), stale session after logout, token theft by URL or log (never there), transaction creation flooding (rate limit, bound).
- Residual risks include unbounded delay from Discord changes to denial until REST propagation is established, and access to the in-memory token by injected script. Real sign-ins require the provider verification gate in decision 1. Launch location and presence remain unproven.
- The bot token is a high-value secret: it can read data of every guild where the bot is installed. Rotation and storage follow T9/T10; a leak is handled under `SECURITY.md`.

## Not proven on real Discord

Nothing below was run. The verification uses registered test apps, two controlled guilds and real clients (#34). Local or mocked tests cannot prove Discord behavior.

| ID | Unproven statement | Test that would prove it |
| --- | --- | --- |
| P1 | The approved SDK flow has an authoritative way to verify the actual scope granted to each token. | Demonstrate a successful `identify` exchange and record the grant source and redacted response shape. Request extra scope through the SDK and record the provider result. Exercise grants that are missing, malformed, ambiguous or broader than `identify`. Check that the server refuses issuance and skips the current-user call whenever the grant cannot be established as exactly `identify`. If Discord omits scope, demonstrate an authoritative check tied to the same token, or deny that exchange. If the approved flow cannot establish the exact grant on a successful exchange, the provider verification gate stays closed. |
| P2 | Discord enforces S256 for SDK-issued codes. | Use a fresh test code per SDK exchange case. The correct verifier succeeds for the approved application and exact approved redirect. A missing or wrong verifier and a downgrade without the required S256 challenge fail and issue no session. |
| P3 | The SDK `authorize` call with a challenge works on desktop, web, iOS and Android; whether `state` is echoed anywhere. | Run authorize on each client and log the response shape (names only). |
| P4 | Discord binds SDK-issued codes to their transaction, approved application and exact approved redirect, and permits one redemption per code. | Verify that the approved application and exact approved redirect work with the matching verifier. Verify provider rejection with a different application and with a different redirect in separate cases using the controls below, with the other binding inputs unchanged. Check substituted verifiers and repeat redemption separately. Each rejected case issues no session. |
| P5 | Get Guild Member by a bot works without any privileged intent. The required install permissions and denial outcomes for the member, ownership, role and channel reads are known. | Install the bot with minimal rights in two guilds and check each route, including that ownership resolves to the expected guild and owner. Record outcomes for non-member, missing channel and missing bot access. |
| P6 | The permission calculation (roles, overwrites, owner, ADMINISTRATOR, timed-out or pending members) matches what Discord shows the user. | Controlled users with each role/overwrite setup against the UI; also attempt a thread under a hidden parent and a private thread the user cannot view, and verify both are denied for session and interaction callers. |
| P7 | REST propagation and ordering for removals and ownership transfers. | Record the time to observe a role removal, a member removal and an ownership transfer. After observing each change, check for an older value returned by a later request. Verify the former owner's cached channel access is invalidated when the apparent transfer is observed through another channel. Check disagreeing overlapping replies in both completion orders across channels and confirm that either caller is denied at commit and release when access depends on disputed evidence. Verify that a delayed agreeing reply leaves the newer observation and its deadline in force. Exercise a transfer back to a recorded former owner and a conflicting reply naming an owner absent from local history. Verify the fence preserves the accepted owner and durable records and keeps owner-derived access fenced even after a later reply naming the accepted owner. Verify that independent role-based access still works and that resolving either conflict requires provider ordering. Confirm a later response with pre-removal data cannot restore removed access. A polling run measures propagation and can reveal regressions. A consistency guarantee requires separate provider evidence. |
| P8 | The SDK returns null guild and channel for DM, group DM and user-installed launches on each client. | Launch from each context. |
| P9 | The Discord proxy supports the eventual approved WebSocket bootstrap, passes required headers and frames unchanged and supports a session up to its 1 h hard limit. SDK `prompt: none` re-authorization after reload also needs verification. | Run the HTTPS/WSS mapping on the real VPS. Verify a protected command and release cross a routine evidence refresh on the same socket without a new upgrade. Use the socket again shortly before the hard expiry and verify that expiry ends access. Reload the Activity and verify re-authorization. |
| P10 | Rate limits under the evidence refresh load for the largest expected guild. | Load test against a test guild within Discord's published limits. |
| P11 | Cookie sessions in iframes (only if the cookie alternative is reconsidered). | Per-client cookie test. |

**P4 application controls.** Register the same approved redirect to both controlled applications. First demonstrate successful Discord token exchanges through the actual SDK flow for each application with its own SDK-issued code, valid credentials, the shared redirect and matching verifier. Then use fresh SDK-issued codes and swap only the application and its valid credentials at exchange, in both directions, with the same redirect and each code's matching verifier. Record Discord's exchange status and error classification with secrets removed. A local rejection or a redirect that fails for either application cannot establish application binding. If either positive control fails or either mismatch is accepted or inconclusive, P4 stays unproven and the provider verification gate stays closed.

**P4 redirect controls.** Register an independently valid alternate redirect to the same test application. First demonstrate successful Discord token exchanges through the actual SDK flow with a fresh code issued for each redirect and its matching redirect and verifier. Then use fresh SDK-issued codes and swap only the redirect at exchange, in both directions, keeping the application, its valid credentials and each code's matching verifier. Record Discord's exchange status and error classification with secrets removed. A local rejection or an unregistered redirect cannot establish exact code-to-redirect binding. If the SDK flow cannot establish both positive controls, or either mismatch is accepted or inconclusive, P4 stays unproven and the provider verification gate stays closed.

Until P1, P2 and P4 pass, the provider verification gate stays closed. The exchange's PKCE protection remains unproven until P2 passes. The evidence reads remain unverified until P5 and P6 pass.

## Needed from other parts

- **`packages/contracts` / T8:** strict codecs for the transaction start, the exchange request and response (session token once), the header name and encoding, the eventual WebSocket bootstrap and its close codes, the logout request, and the public error mapping above. Size limits for messages and fields. Exact-origin rules.
- **`database/` / T5** needs records for authorization transactions (atomic one-time claim with expiry), sessions (hash, generation, hard expiry, revoked time and evidence version), versioned membership evidence, guild ownership versions and durable records of removals and unresolved conflicts. Store source observation times and order invalidation, conflict resolution and verified regrants through the affected guild-member fences at commit and release. Expire transactions, sessions and cached evidence independently of removal and conflict records. Keep cleartext tokens and codes out of storage.
- **T2:** takes user ID, role IDs and the channel-access boolean as inputs; decides rights.
- **T8/T10:** where the Discord proxy and the GoDaddy ingress pass headers and WebSocket frames; trusted proxy handling.
- **T9/T12:** tests for allow and deny at each boundary, concurrency of the claim, ordering of revocation with commit and release, redaction, and the fixtures for failures above.
- **Config:** bounds (transaction 5 min, evidence at most 60 s, session 1 h, message size and count limits) as validated configuration; values above the ceilings are refused.

## Consumer handoffs and acceptance

No reviewer has approved this ADR. Required before runtime adoption, per the issue: Discord Integration review, security review of the identity boundary, and consuming review from T2, T5, T8, T9, T10 and T12. Record the campaign's fresh independent reviews in the pull request. The real-Discord evidence stays with #34 (P1–P11 above). This ADR does not complete #34, does not verify any client or platform, and does not by itself finish #35.

## Consequences and follow-up

- Once this ADR is merged, implementation can start against the transaction, evidence and session records, with a fake Discord and a fake clock, covering the failure table. Check that a mismatched origin or guild/channel selector makes no provider call and that the correctly bound request can still claim the same transaction once. Check that provider refusal or ambiguity after claim leaves the transaction unusable on retry. Test cross-channel ordering by accepting channel A with a role observed at 10:00:20. When channel B sees its removal with role definitions cached at 10:00:10, publish the removal and invalidate A despite the older combined freshness time. Check conflicts before discarding delayed older member answers and invalidate affected evidence on role-definition and overwrite changes. The [offline evidence fixture](../../research-fixtures/identity-contract/test_evidence_fence.py) covers overlapping role reads in both completion orders, delayed agreeing replies, and cross-channel ownership conflicts including a transfer back to a recorded former owner. It also covers stale replies that name an owner outside local history or include a removed role. These are tests of synthetic evidence and fence decisions.
- Local evidence age is bounded by the configured deadline (at most 60 s); time from a Discord change to denial remains unbounded until P7 establishes REST propagation. The Gateway step needs its own decision on the privileged intent and its approval (D12).
- Revisit the authorization decision if P1 cannot establish the granted scope or P2 or P4 cannot confirm all required provider bindings. Revisit decision 2 if P5 or P6 fails (for example, consider `guilds.members.read`).
- This ADR specifies the 60 s ceiling, `identify` scope and a stable session binding across evidence refreshes. The verified SDK code bindings are required by T1 before starting a real flow.
