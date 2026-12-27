# API foundation

`createApp` creates a Fastify instance without listening. No product routes,
socket, OAuth exchange, database or default policy implementation is enabled.
Server-owned route plugins can be supplied for integration testing; these hooks
are not a complete production authorization boundary. Authentication runs before
body parsing, then strict JSON and version validation, then a scoped authorization
callback. Missing providers fail closed. The callback must use trusted server time,
current evidence and server-derived tenant identity; callers must not treat the
fixture's header selectors as authority. Unknown routes use a safe 404 envelope.

The parser limits JSON to 65,536 bytes and rejects duplicate decoded object names,
invalid UTF-8, deep nesting and excessive member counts. These local defensive
ceilings are not the approved T9 accounting profile. Request logs are disabled;
unexpected exceptions are returned as generic dependency failures. The app does
not trust forwarded headers. Host and origin must be configured by trusted code.

Before product routes are enabled, consumers must supply the missing canonical
wire schemas and OpenAPI registry, the approved T9 admission profile, public OAuth
route handling, current membership and scoped policy, transactional commit and
serialized protected-release fences. The WebSocket, uploads, rate limits, proxy
and deployment requirements remain unimplemented. Test fixtures do not establish
Discord, database, browser or VPS behavior. Fastify 5.12.10 is pinned by ADR 0120;
its license is recorded in `FASTIFY-LICENSE.txt`. Distribution requires a complete
transitive notices review.
