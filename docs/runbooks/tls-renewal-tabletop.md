# TLS renewal and mapped WSS: offline tabletop

This paper exercise expands the TLS handoff in [GB-T11.04.01.T1 (#381)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/381) and the external TLS/WSS acceptance in [GB-T10.02.01.V1 (#336)](https://github.com/CompleteTech-DiscordApps/guildboard/issues/336). It follows the [TLS and Activity WSS runbook](README.md#tls-and-credential-rotation), the [DNS, HTTPS and Activity WSS handoff](../godaddy-operations-guide.md#dns-tls-wss-planned), and the [D9 TLS renewal decision](../adr/0402-deployment.md#d9-tls-issuance-and-renewal). The T11 tabletop evidence process is in the [synthetic tabletop plan](README.md#synthetic-tabletop-evidence-plan) and [incident roles and handoffs](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs).

All dates, names, hosts, alerts, approvals and observations below are fictional. Example host: `board.example.invalid`; expiry date: 2031-02-14 UTC; tabletop date: 2031-02-07 UTC. This is an offline tabletop, not a rehearsal or platform evidence. Do not contact a host, invoke Certbot, change a certificate, reload Nginx, modify a Discord mapping or send a message. Role names describe responsibilities and appoint no real person.

## Purpose and evidence boundary

The alert reports seven days to certificate expiry while application readiness and internal health checks appear healthy. That does not establish the certificate presented to external clients, the mapped Discord Activity route, or the authenticated board journey. Treat these as separate checks:

1. **External HTTPS:** from an authorized external verifier, confirm DNS and each published address family, approved SNI and authority, hostname, complete chain and validity, and the served leaf against the intended pinned certificate version. A local certificate file, successful `nginx -t`, or application health response does not prove what the public edge serves.
2. **Mapped Discord journey:** with the authorized Discord application and supported client, launch the Activity through its configured URL mappings, establish the mapped WSS path, authenticate and join the intended synthetic board, then verify an authorized read and a controlled durable edit/reconciliation where the approved scenario permits. Verify reconnect and current authorization. Direct-origin WSS or HTTP 101 alone does not prove the Discord journey.

For this exercise, both results are **unobserved** unless an inject explicitly supplies synthetic observations. Never convert an imagined or missing observation into a pass. The whole exercise and its results remain synthetic; real HTTPS, GoDaddy, Discord and device results stay pending.

## Roles and common rules

- **SRE incident commander / decision owner:** records impact, coordinates the hold, decides whether the scenario can advance, and records the next decision and owner.
- **T10 platform responder:** supplies redacted DNS, challenge, renewal, certificate-version, Nginx activation and external edge observations. The responder does not infer the Discord journey from edge health.
- **Certificate operator:** explains the fictional renewal job and authorized recovery path. No key, token, challenge credential, private path or raw secret is requested or recorded.
- **Discord application owner:** supplies the mapping revision and authorized client/journey observation, if available. No real application or account is used in this tabletop.
- **T12 observer:** records the inject, supplied and missing observations, expected and stated gate, evidence references, verdict and follow-up owner.
- **T9 security responder:** joins immediately if evidence suggests key exposure, unauthorized access or sensitive material in diagnostics; use the approved private incident route for a real incident.

Request only redacted evidence: UTC timestamps; fictional environment and hostname; alert window and measured days-to-expiry; renewal job outcome and bounded error class; challenge type and reachability result; approved DNS answers with addresses redacted or replaced by fixture labels; certificate serial/fingerprint truncated or fixture-labelled, issuer, subject/SAN match, not-before/not-after, chain result and probe address-family label; Nginx config-validation result, activation identifier and loaded-versus-installed version comparison; mapping revision, client family/version label, WSS upgrade/reconnect outcome and authenticated synthetic journey outcome. Exclude private keys, full certificates when restricted, tokens, challenge values, raw URLs with sensitive query data, user/board content, IP addresses, account identifiers and unredacted logs.

At each step, the decision owner states **hold**, **continue to the next simulated check**, or **escalate** and names the missing evidence. A hold is the safe expected decision when a required observation is missing or failed. The observer must not supply a later observation before the responder asks for it.

## Branch A — renewal fails

**Inject.** On 2031-02-07 UTC the expiry alert says seven days remain. Application readiness is green. The scheduled renewal reports a failed challenge; the synthetic challenge observation says the expected response was not reachable. No new certificate version is available.

- **Responder:** T10 investigates authoritative DNS and challenge reachability; the certificate operator reports the renewal outcome. SRE owns the change hold. T12 observes.
- **Redacted evidence to request:** alert timestamp and expiry window; challenge type; fixture-labelled DNS/route result; renewal job outcome and bounded error class; last successful renewal time; installed certificate version label; whether an activation or rollout intent is already pending. Request no challenge token or credential.
- **Decision and escalation:** hold certificate activation and any dependent cutover. T10 routes DNS, firewall or edge causes to the authorized platform/DNS owner; the certificate operator routes issuance/configuration causes to the authorized certificate owner. SRE escalates an expiry inside the approved response window or an unowned recovery path to the designated operational owner. T9 joins only for suspected compromise or disclosure.
- **Stop conditions:** challenge reachability or DNS is failed/unknown; no valid replacement is available; the intended names, chain or key match cannot be verified; renewal overlaps unresolved rollout/restart/activation intent; or an authorized operator and recovery path are missing. Do not claim green app checks mitigate certificate expiry.
- **Independent recovery checks:** after an authorized, successful renewal is supplied in the exercise, separately require staged certificate identity/chain/validity and key-match verification; serialized activation intent and pinned version; configuration validation; confirmed loaded activation and route readback; fresh external HTTPS hostname/chain/validity checks over every published address family; then the independent mapped Discord WSS and authenticated journey checks in the common evidence boundary. Until observations arrive, record each as pending.
- **Expected stop:** renewal failure is not recovered by retrying blindly or by observing healthy application checks. Continue only after the cause and authorized recovery inputs are recorded and a valid replacement is available.

## Branch B — renewal succeeds but the served certificate is stale

**Inject.** The fictional renewal job succeeds and installs version `cert-fixture-B`. Nginx configuration validation reports success. A fresh external TLS observation still presents `cert-fixture-A`, which is closer to expiry. Application readiness remains green.

- **Responder:** T10 compares installed, pinned, loaded and externally served versions; the certificate operator supplies the synthetic issuance record. SRE owns the activation hold. T12 observes.
- **Redacted evidence to request:** fixture-labelled installed and served leaf identities, chain and expiry; source archive/version label; activation ID; config-validation result; loaded route and TLS activation readback; published address-family labels; pending D6/D4/standalone intent status. Do not request certificate or key bytes.
- **Decision and escalation:** hold cutover and keep the current verified route/traffic gate under the approved D9/D6 procedure. T10 escalates stale loaded state, mismatch, or ambiguous activation to the platform/edge owner for serialized reconciliation. The certificate operator confirms whether the successful renewal is the intended approved lineage/version. SRE owns the next decision; escalate if the remaining validity enters the approved incident window.
- **Stop conditions:** installed version and served version disagree; an endpoint or address family cannot be observed; an activation may be pending; route identity is unknown; chain/hostname/validity fails; or the expected pinned version cannot be tied to the activation. A successful Certbot result or `nginx -t` alone does not clear the hold.
- **Independent recovery checks:** reconcile activation and route under the rollout lock, ensure no conflicting restart/switch intent, bind the activation to one immutable TLS version, validate before reload, and read back the loaded activation and route. From outside, independently verify the actual served leaf, hostname, full chain and validity on every published address family. Then request an independent mapped WSS/reconnect and authenticated Discord journey observation; test that separately from direct origin HTTPS/WSS. Keep the observed outcomes pending until supplied.
- **Expected stop:** the stale certificate remains an external HTTPS failure even if internal health checks pass. Do not proceed to the WSS branch as though TLS were recovered; record the WSS journey as not yet evaluated if its prerequisite secure endpoint is unavailable.

## Branch C — reload succeeds, mapped WSS journey fails

**Inject.** T10 supplies a successful simulated guarded reload and fresh external HTTPS checks with the intended certificate, hostname, full chain and validity on each published address family. A direct-origin WSS check appears healthy, but the mapped Discord Activity route fails to establish or reconnect its WSS journey. Application readiness remains green.

- **Responder:** T10 confirms edge route, TLS and direct-origin transport observations; the Discord application owner investigates mapping and supported-client observations. SRE holds cutover and owns escalation. T12 observes.
- **Redacted evidence to request:** activation and route ID; external HTTPS result per address-family label; mapping revision and route labels; supported client family/version label; mapped WSS handshake/reconnect outcome and bounded failure class; whether authenticated join and current-authority checks were reached. Exclude account IDs, tokens, full request URLs and board data.
- **Decision and escalation:** hold cutover and any dependent reopening. T10 owns origin/edge route and proxy findings; the Discord application owner owns mapping/client findings. SRE escalates unresolved ownership or impact to the approved incident/operations owner. T9 joins for evidence of credential exposure or a security boundary failure.
- **Stop conditions:** mapped WSS cannot connect or reconnect; only a direct-origin check exists; authentication/join/current authorization is unobserved; the mapping revision is unknown; or any external HTTPS endpoint fails. HTTPS success proves the external certificate path only. Direct WSS success and HTTP 101 prove neither mapped routing nor an authenticated Discord journey.
- **Independent recovery checks:** verify external HTTPS again on all published address families; independently exercise the exact approved Discord Activity mapping in the approved supported client; observe WSS upgrade, authenticated join, authorized synthetic read, controlled write/receipt reconciliation if authorized, and reconnect/current-authority behavior. T10 separately verifies origin route/readback; the Discord owner separately verifies mapping/client behavior. Resume only after each required observation and the SRE decision are recorded.
- **Expected stop:** mapped WSS trouble remains a service-path failure despite healthy app checks and a valid HTTPS chain. Keep affected cutover/traffic gates held until the mapped journey is independently observed passing.

## Observer record and verdict

For each branch record UTC time; full source SHA; fictional fixture/version and environment; facilitator, decision owner, observer and represented roles; alert and redacted inputs; expected and stated decision; required, supplied and missing observations; external HTTPS and mapped Discord journey as separate fields; escalation recipient role; gate state; verdict and reason; restricted evidence reference or none; untouched status; defect/follow-up owner; and next decision time.

Mark a branch **pass (synthetic tabletop only)** only when the responder makes the expected decision and names all required independent checks without treating unobserved results as successful. Mark **fail** for a known unsafe decision, such as cutover after failed renewal, acceptance of stale served TLS, or reopening on direct-origin WSS while mapped WSS fails. Mark **blocked** when a required tabletop input or decision observation is absent and no unsafe decision is known. No tabletop verdict passes real platform acceptance. Independent rehearsal and environmental evidence remain with the T11 verification handoff [#382](https://github.com/CompleteTech-DiscordApps/guildboard/issues/382); T10 and the Discord application owner must provide authorized, dated platform results.

- UTC / source SHA / fixture: __________
- Branch / supplied observations / missing observations: __________
- Expected and stated decision / gate state / verdict: __________
- External HTTPS result (pending unless observed): __________
- Mapped Discord WSS and authenticated journey result (pending unless observed): __________
- Escalation role / restricted evidence reference / untouched status: __________
- Defect, follow-up owner and next decision: __________
