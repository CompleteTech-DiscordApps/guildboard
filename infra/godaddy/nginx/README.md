# Nginx empty-edge experiment

`empty-edge.conf.template` is a **local test fixture**, not a deployable
configuration. It models the HTTPS empty application route in ADR 0402 D7-D9
with the reserved name `guildboard.example`, loopback listeners, a temporary
certificate and an ACME webroot. It rejects unknown TLS names, unapproved or
conflicting HTTP authority, and all HTTPS application paths. It accepts only
origin-form request targets and rejects absolute-form targets on both listeners.
HTTP serves the challenge directory and redirects approved hosts to the canonical
name. It contains no upstream or WebSocket route and is not the HTTP-only
bootstrap.

Run from the repository root with Nginx and OpenSSL installed:

```sh
GUILDBOARD_NGINX=/path/to/nginx python3 -m unittest discover -s tests/infra -v
```

The test renders into a temporary directory, invokes `nginx -t`, starts Nginx
on loopback, and exercises allowed challenges, redirects, unknown hosts,
conflicting request authorities, empty application paths, TLS rejection and
an invalid replacement. The test certificate is ephemeral. Local testing on
2026-12-26 used Ubuntu's Nginx 1.24.0-2ubuntu7.23 and OpenSSL; it does not
establish production behavior. Nginx control and TLS handshake behavior are
described in https://nginx.org/en/docs/control.html and
https://nginx.org/en/docs/http/ngx_http_ssl_module.html#ssl_reject_handshake
(accessed 2026-12-26).

Before any host deployment, Platform Engineering must implement and review the
full ADR 0402 contract: HTTP-only bootstrap, approved names and IPv4/IPv6,
protected route and activation readback, guarded route and certificate
activation, pinned TLS versions, synchronized renewal and recovery, allowlisted
telemetry and startup logging controls. T1/T8 must provide verified routes,
header and cookie policy, and heartbeat/Discord idle observations; T5/T9 must
provide route limits. The operator must apply connection and rate limits,
worker drain and those measured timeouts, and ensure private services and assets
cannot be reached directly. This fixture disables access logs and does not
implement the required operational telemetry; do not copy it to a live host.
See ADR 0402 D6-D9 for mandatory sequencing and staging checks.
