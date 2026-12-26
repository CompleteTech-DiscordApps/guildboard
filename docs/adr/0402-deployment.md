# ADR 0402: Deployment and delivery on the VPS

Status: proposed (until merged). Stable issue ID: GB-T10.S1 ([#325](https://github.com/CompleteTech-DiscordApps/guildboard/issues/325)). Prerequisite research GB-T10.R1 ([#324](https://github.com/CompleteTech-DiscordApps/guildboard/issues/324)) is still open, so every provider-dependent choice below is conditional. Date: 2026-12-26.

This ADR settles choices inside the [T10 topology v1](../workstreams/T10.md#deployment-topology-v1). It does not change that topology, the [system contract](../specifications/GB-T0-S1-system-contract.md), the [persistence contract](../specifications/GB-T5-S1-persistence-recovery-contract.md) or the [configuration contract](../../planning/configuration-contract.md). It builds nothing, provisions nothing and deploys nothing.

## Question and constraints

How are Guildboard's services installed, configured, released, checked and rolled back on the mandatory GoDaddy Linux VPS (staging and production on separate hosts), and what may CI do about it?

Fixed inputs:

- ADR 0001: the GoDaddy Linux VPS is mandatory. Managed Node hosting stays optional and unverified.
- ADR 0004: MySQL 8.4 is the first database experiment, MariaDB the fallback. The repository engine constraint is Node `>=24 <25`. `database/README.md` names the verified catalog manifests: MySQL Community 8.4.11 and MariaDB 11.4.13.
- T10 topology v1: Nginx is the only ingress. The API listens on loopback or a private network. SQL uses a unix socket or a private network, with no public port. Secrets are injected at run time. The promotion record, the outcomes (`READY_TO_SWITCH`, `KEEP_PREVIOUS`, `ROLL_BACK_BINARY` and the others) and the digest form `sha256:` plus 64 lowercase hex digits are already defined. This ADR uses them as they are.
- T5 §2: expand-only migrations while an old binary may run. No automatic reverse DDL. Contraction only after old writers are fenced.
- `infra/godaddy/services/README.md` leaves "Compose or systemd" to this ADR.
- No real host names, addresses or secrets appear here. `guildboard.example` is a reserved example name.

## Evidence

All pages were read on 2026-12-26 unless another date is given. Documentation is mutable. None of it shows what the GoDaddy account offers.

| Claim | Source | Limit |
| --- | --- | --- |
| Node 24 "Krypton" has been in Maintenance LTS since 2026-10-20 and reaches end of life on 2028-04-30. Node 26 "Lithium" became Active LTS on 2026-10-28. Latest 24.x seen was v24.24.0 (2026-12-07). | [Node.js Release schedule](https://github.com/nodejs/Release/blob/main/schedule.json) and [nodejs.org dist index](https://nodejs.org/dist/index.json) | Official. The repo pins `>=24 <25`, so Node 26 is out of scope until that changes. |
| Ubuntu 24.04 LTS: the archive has `nginx` 1.24.0 and `mysql-server` 8.0.x (source package `mysql-8.0`), and no 8.4. | [packages.ubuntu.com noble nginx](https://packages.ubuntu.com/noble/nginx), [noble mysql-server](https://packages.ubuntu.com/noble/mysql-server) | Official package index. MySQL 8.4 therefore needs a vendor repository or tarball. |
| Support dates: Ubuntu 24.04 to 2029-05-31, MySQL 8.4 to 2032-04-30, Debian 12 to 2028-06-30. | [endoflife.date](https://endoflife.date/) API | Secondary aggregator. Confirm on [Ubuntu](https://ubuntu.com/about/release-cycle), [MySQL](https://www.mysql.com/support/supportedplatforms/database.html) and [Debian](https://www.debian.org/releases/) pages before relying on a date. |
| systemd 255.4 (Ubuntu 24.04) accepts the directives in the sketch below, including `LoadCredential=`, `ProtectSystem=strict`, `NoNewPrivileges=` and `RestrictAddressFamilies=`. | Test run: `systemd-analyze verify` on the sketch in this document (systemd 255.4-1ubuntu8.18). The only complaint was the absent binary. Directive reference: [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) | Syntax only. No unit was started. Sandboxing behaviour on the target is unproven. |
| `nginx -s reload` checks the new configuration. If it fails, nginx keeps the old one. Old workers finish existing clients. `worker_shutdown_timeout` (since 1.11.11) bounds that wait and then closes open connections. `Upgrade` is hop-by-hop, so the WebSocket route must set it explicitly. | [Nginx control](https://nginx.org/en/docs/control.html), [core module](https://nginx.org/en/docs/ngx_core_module.html#worker_shutdown_timeout), [WebSocket proxying](https://nginx.org/en/docs/http/websocket.html) | Documentation only. A prior local Nginx run is recorded in the [T10 research](../research/t10-godaddy-vps-research.md). |
| MySQL `skip_networking` allows only local, non-TCP connections. The `auth_socket` plugin authenticates by operating-system user name. | [MySQL 8.4 server variables](https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html), [socket authentication](https://dev.mysql.com/doc/refman/8.4/en/socket-pluggable-authentication.html) | Documentation only. Whether the X Plugin listener is also disabled is not shown here. This ADR requires a listener check instead of assuming. |
| Ports published by Docker bypass the rules of host firewall front ends such as `ufw`. | [Docker packet filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/) | Documentation only. |
| Let's Encrypt issues 90-day certificates now, 64-day on its default profile from 2027-02-10 and 45-day from 2028-02-16. It recommends ACME Renewal Information. Certbot has `--deploy-hook`, which runs only after a successful renewal. | [Let's Encrypt announcement 2025-12-02](https://letsencrypt.org/2025/12/02/from-90-to-45), [Certbot renewal](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates) | Official. Whether the GoDaddy host can reach the CA is unproven. |

Not shown by any of this: which image, tier, architecture, IPv6 support, firewall features or snapshot options the GoDaddy account offers (#324), how Discord's proxy treats the routes, and how any of it performs on the host.

## Alternatives and decision

Each choice lists what was rejected, what happens when it fails, and the security effect.

### D1. Service manager: systemd units on the host

**Decision.** Plain systemd units, no container runtime. Nginx and MySQL run as host services from packages. Guildboard services are units with a fixed sandbox profile.

**Alternatives.**

- Docker Compose. It gives reproducible images and networks. Rejected for v1: it adds a root daemon and a second image supply chain. Published ports bypass `ufw`-style rules (Docker source above), which works against the T10 "no public SQL" invariant. Compose stays possible later if it enforces the same isolation, digest pinning and drain behaviour.
- Managed Node hosting. Optional and unverified (ADR 0001). Not evaluated here.
- Bare `nohup` or a process manager such as pm2. Rejected: no sandbox, no ordering, new dependency.

**Failure behaviour.** `Restart=on-failure` with a start-rate limit. A crash loop ends in a failed unit, which the readiness check and alerts see. The edge keeps serving the previous slot (D6).

**Security.** Each unit runs as its own account with `NoNewPrivileges`, `ProtectSystem=strict`, `PrivateTmp`, restricted address families and explicit writable paths. Systemd sandboxing is a mitigation, not a boundary against a kernel flaw. Distribution packages for Nginx and MySQL receive vendor security updates through the package manager.

### D2. Supported Linux, Node and package versions

**Decision.**

| Component | Supported in v1 | Notes |
| --- | --- | --- |
| Linux | Ubuntu 24.04 LTS, x86-64 | Only if the account and region offer exactly this image (#324). Debian 12 is a permitted fallback and needs its own unit and Nginx check run before use. Anything else is unsupported. |
| Node | 24.x LTS, exact patch pinned per artifact | The Node binary is bundled inside the artifact (D5), not taken from the OS. It is the official build, checked against the published `SHASUMS256.txt` at build time. Review trigger: move to Node 26 through an `engines` change and an ADR amendment before 2027-10-20, and in any case well before the 2028-04-30 end of life. |
| Nginx | Ubuntu archive package (1.24.0 on 24.04) | Receives distribution security backports. |
| SQL | MySQL 8.4 LTS from the vendor repository, patch pinned to a version with a T5 catalog manifest (8.4.11 today) | The Ubuntu archive MySQL 8.0 is not an evaluated engine and is not supported. A newer 8.4 patch is deployable only after T5 adds its manifest. MariaDB 11.4 stays the fallback with the same tests. |
| TLS client | Certbot from the distribution package | D9. |

**Alternatives.** Node from the distribution (older than the engine constraint, rejected). Node 26 now (outside the repo's `engines`, rejected until changed). RPM-family images (not evaluated; no engineering evidence for them).

**Failure behaviour.** The release manifest records the required Node, OS and schema-compatibility identifiers. The deploy preflight refuses a host that does not match, which gives `PREREQUISITE_UNAVAILABLE`.

**Security.** A bundled runtime means OS package updates do not patch Node. A Node security release needs a new artifact and a full promotion. That is slower but keeps the exact runtime in the digest and in rollback. Adding the vendor MySQL repository adds one more trusted signing key to the host.

### D3. File layout, service accounts and permissions

**Decision.** One environment per host. Paths below are proposals for the implementers.

| Path | Owner and mode | Contents |
| --- | --- | --- |
| `/opt/guildboard/releases/<64-hex>/` | `root:root`, `0755`, read-only | One unpacked artifact. Directory name is the SHA-256 of the artifact file. |
| `/opt/guildboard/slots/a`, `/opt/guildboard/slots/b` | `root:root`, symlinks | Each points to a release directory. The edge routes to one slot at a time. |
| `/opt/guildboard/incoming/` | `root:root`, `0700` | Artifact files being verified. Never served or executed from here. |
| `/etc/guildboard/guildboard.env`, `slot-a.env`, `slot-b.env` | `root:guildboard-api`, `0640` | Non-secret settings (`NODE_ENV`, `DISCORD_CLIENT_ID`, per-slot loopback `PORT`). |
| `/etc/guildboard/secrets/<name>` | `root:root`, directory `0700`, files `0600` | One file per secret (D4). |
| `/var/lib/guildboard/assets/quarantine/`, `/final/` | `guildboard-api:guildboard-api`, `0700` | Private asset storage on one filesystem, so finalizing is a same-filesystem rename. T5/T9 define the protocol. Outside every Nginx root. |
| `/var/lib/guildboard/state/` | `root:root`, `0700` | Rollout fence lock, switch-intent file, promotion records. |
| `/var/lib/mysql/` | `mysql:mysql` | SQL data. |
| `/run/mysqld/` | `mysql:guildboard-db`, `0750` | The unix socket. Only members of `guildboard-db` can reach it. |
| `/etc/nginx/conf.d/guildboard-upstream.inc` | `root:root`, `0644` | The one line naming the active slot's loopback port. |
| `/var/www/acme/` | `root:root`, `0755` | HTTP-01 challenge files only. |

Accounts (system accounts, no login shell, no home):

| Account | Runs | SQL role | Notes |
| --- | --- | --- | --- |
| `guildboard-api` | API and collaboration service, both slots | Application: data changes only, no DDL | Writes assets. |
| `guildboard-bot` | Bot adapter, if T8 makes it a separate process | Application, narrowed by T8 | Same sandbox profile. No asset write. |
| `guildboard-migrate` | One-shot migration unit | Migration: DDL and journal on the application schema only | Not enabled at boot. Started only by the deploy procedure under the fence. |
| `guildboard-backup` | Backup unit and timer | Backup: read-only, plus what the dump method needs | Reads `assets/final/` through a group; no access to `quarantine/`. Holds the backup encryption key and the off-host credential, which the serving accounts never see. |
| `www-data` (Nginx) | Nginx workers | none | Reads only the public static web bundle in the release directory and the challenge directory. |
| `mysql` | MySQL | n/a | Package default. |

People use named personal accounts with key-only SSH and `sudo`. There is no shared deploy account and no deploy key stored on the host. Exact SQL `GRANT` lists belong to T5 (the existing schema tool already requires separate migration, writer, backup and audit grants).

**Alternatives.** One account for everything (rejected: a bug in the bot would reach migration rights and backups). `DynamicUser=` units (attractive, but private asset ownership across units, backup reads and socket groups need stable IDs; rejected for v1). Running Nginx and the app as the same account (rejected).

**Failure behaviour.** A wrong owner or mode is caught by the preflight (`stat` checks against this table) before any service is started. A unit whose account cannot read its files fails at start, not later.

**Security.** Separate accounts give separate SQL roles, so a compromise of the serving process cannot run DDL, read backups or read other secrets. The static web bundle is the only content Nginx serves from disk. It is public by design. Assets and quarantine are never reachable by Nginx, so every asset read goes through the server's tenant check.

### D4. Secrets: root-owned files delivered as systemd credentials

**Decision.** Each secret is one file under `/etc/guildboard/secrets/`, readable only by root. A unit receives only the secrets it needs through `LoadCredential=`. systemd then exposes them to that unit as files under `$CREDENTIALS_DIRECTORY` that no other account can read. Secrets never go into `Environment=`, the artifact, the env files, command lines, URLs or the journal. Staging and production hosts use different values issued separately per role.

Planned secret names: `session-secret`, `discord-client-secret`, `bot-token`, `backup-key`, `offhost-backup-credential`, and, only if the password fallback below is used, one SQL password per role.

SQL authentication on the socket uses `auth_socket` (identity by OS account). With it the application needs no SQL password at all. If a driver or test shows this does not work, the fallback is a password file per role.

**Alternatives.**

- `EnvironmentFile=` for secrets. Rejected: environment is visible through `/proc/<pid>/environ` to the same account and is inherited by children and crash dumps.
- Encrypted credentials (`systemd-creds`). Not rejected, but the host key lives on the same disk, so it adds little against disk theft of a running system. Revisit with provider evidence on TPM or key storage.
- An external secret manager. Rejected for v1: no evaluated provider and a new dependency.

**Failure behaviour.** A missing or unreadable secret file stops that unit from starting (documented systemd behaviour for `LoadCredential=` is not confirmed here; the preflight checks for the files anyway, and `parseConfig` fails closed on missing values). Rollback uses the current secrets, never ones restored with an old release. Rotation: write the new file with mode `0600` under a temporary name, rename it, restart the affected slot, run the readiness check. Rotating a secret that sessions depend on invalidates those sessions by design (T1 owns the effect).

**Security.** The serving account cannot read `/etc/guildboard/secrets` directly, only its own credentials through systemd. A server compromise still exposes that process's secrets while it runs, so rotation after suspected disclosure is mandatory (`SECURITY.md`).

**Gap to hand off.** The configuration contract takes `SESSION_SECRET` and `DATABASE_URL` from environment variables, and requires `DATABASE_URL` to have a `mysql:` scheme and a non-empty host. Credentials arrive as files, and a socket connection has no host. The service entry point must read `$CREDENTIALS_DIRECTORY` into the map it gives `parseConfig`, and the URL form for a socket connection (for example a host of `localhost` plus a driver option for the socket path) must be settled when the SQL driver is chosen. This ADR does not change the contract and does not claim that a particular driver supports it.

### D5. Artifacts addressed by SHA-256, previous one kept

**Decision.** CI builds one tar file per commit. The artifact's identity is `sha256:<64 hex>` of that file, the same form as the promotion record. The artifact contains the production build output, production dependencies, the static web bundle, migration files, the bundled Node runtime and `manifest.json` (source commit, Node version, supported schema-compatibility identifiers such as `schema-v1`, migration digests). Entries use fixed timestamps and sorted order, so a rebuild is checkable. The digest the operator verifies comes from the protected promotion record, never only from the downloaded file's side file.

On the host: copy to `incoming/`, compute the SHA-256, compare with the promotion record, unpack into `releases/<hex>/` as root, make it read-only, then check `manifest.json` against the record. Only then may a slot point at it.

Retention: keep the release that is active and the one directly before it. A third (the candidate) exists only during a rollout. Remove a release only after the replacement `previous` is verified ready, and never while a slot symlink or the switch intent refers to it. Preflight requires free space for one more release, using the measured size, before unpacking.

**Alternatives.**

- Version numbers or Git tags as identity. Rejected: not tied to the bytes.
- Separate runtime and app digests. Rejected: two things to keep in step, and rollback could pair mismatched halves.
- Build on the host. Rejected: puts a compiler and network access on the serving host.
- Container images by digest. Equivalent addressing but tied to Compose (D1).
- Signed provenance (attestations or detached signatures). Not chosen yet. A digest proves integrity, not who built it. Adding signature verification at deploy time is an open item (see limits).

**Failure behaviour.** Digest mismatch, a corrupt or truncated tar, bad `manifest.json` or no free space: stop before changing anything, `PREREQUISITE_UNAVAILABLE` or `CONFIG_INVALID`. A partly unpacked directory is removed or ignored, because a release directory is created under a temporary name and renamed once complete and checked.

**Security.** Read-only root-owned releases cannot be altered by the service accounts. Because the artifact is data to be unpacked, extraction must refuse absolute paths, `..`, links leaving the tree and special files. Anything outside the tree is a failed verification.

### D6. Migration order and rollout (blue/green slots)

**Decision.** Two slots, `a` and `b`, as templated units `guildboard-api@a` and `guildboard-api@b`, each on its own loopback port. One slot is active. The other holds the candidate or, after a switch, the previous release kept warm. Nginx includes the active slot's port from one include file.

Order for a normal replacement, all under one exclusive lock on `/var/lib/guildboard/state/rollout.lock`, one rollout per host:

1. Verify and unpack the artifact (D5). Preflight: host identity, mounts, owner and mode checks, free space and headroom for two running slots, firewall and listener check (D10), the recovery-cut reference required by the T10 promotion record, and for production the staging pass for this exact digest.
2. Validate configuration for the candidate as its own account with no listener bound (`CONFIG_INVALID` stops here).
3. Confirm the recovery cut the record refers to is verified (not only completed) and still within the approved maximum age. Take and verify a new one if not.
4. Run migrations in the candidate release's migration unit as `guildboard-migrate`: expand and backfill only, which the previous binary can still run with. The tool is idempotent: it checks the journal and the actual catalog before each step. A failed step leaves the database fenced and stops the rollout.
5. Start the candidate slot (not routed). Wait for readiness (D7).
6. Write the switch intent (file written, fsynced, renamed), then rewrite the include file with the candidate's port, run `nginx -t`, then reload. If `nginx -t` fails nothing is reloaded.
7. Read back the effective route from the edge-readback listener (D7). It must report the candidate digest. Run post-switch HTTPS, WSS, reconnect and integrity checks. Only then record success.
8. Keep the previous slot running for the rollback window. Then stop it with a bounded drain. The default window is proposed as 24 hours and must be set from T11 measurements.

First release: the other slot is absent, the route is verified empty, and step 8 has nothing to retire.

Contraction (dropping old columns or representations) is never part of a normal rollout. It ships in a later release, after the rollback window, after old writers are fenced, and after a reviewed repair path exists (T5 §2).

Rollback is a binary rollback only: the previous slot is switched back with the same fenced procedure, and only when the promotion record says previous compatibility and previous readiness are `true`. SQL and assets are not reverted. A database that cannot be served by the previous binary gives `HOLD_FOR_RECOVERY`, with forward repair or an isolated restore under separate approval (T10 decision table). The decision outcomes and their actions are exactly those of the T10 table. This section adds only the mechanics:

| T10 outcome | Mechanics |
| --- | --- |
| `READY_TO_SWITCH` | Steps 6 and 7 may run. |
| `VERIFY_CANDIDATE` | Read back the route and digest, run the checks, do not rewrite the include file. |
| `KEEP_PREVIOUS` | Stop admission to the candidate slot (it is not in the include file, so no new edge traffic), drain, stop it, verify previous readiness. |
| `ROLL_BACK_BINARY` | Rewrite the include file to the previous slot, `nginx -t`, reload, wait for the old edge workers' drain bound, stop and quiesce the candidate slot, read back the route. |
| `RECONCILE_ROUTE` | Read the include file, the edge-readback digest and both slots' readiness. Do not switch again until they agree. |
| `HOLD_FOR_RECOVERY` | Fence writes. The service answers readiness `not ready` for writes. Nothing automatic is attempted. |

**Alternatives.**

- Stop, replace, start (in-place restart). Simplest and no double memory, but downtime on every release and no warm previous release. Acceptable as an emergency mode only; it cannot satisfy "health before traffic switch" or fast rollback.
- Moving a `current` symlink and restarting. Same downtime, and the route and the running process can disagree.
- Nginx upstream with both slots at once and gradual weights. Rejected for v1: two binary versions would serve at once for the same boards, and whether the collaboration protocol tolerates that is not specified.
- Automatic rollback on a failed check. Rejected: the decision table requires reconciling route and migration effects first.

**Failure behaviour.**

- Crash or loss of the SSH session between steps: the lock is released by the kernel, and the switch-intent file records how far it got. The next run must reconcile, never repeat the switch blindly.
- `nginx -t` or reload fails: Nginx keeps serving the old configuration (Nginx control documentation). The include file is restored from the intent record.
- Candidate crash loop: the edge is unaffected until step 6.
- Migration partly applied: fenced, no switch.
- Existing WebSocket connections stay on the previous slot after a reload until the old Nginx workers close, which `worker_shutdown_timeout` bounds. After the bound, clients reconnect through the new route and re-authorize. Accepted operations are durable and retried by identity (system contract).

**Security.** A request on either slot passes the same current session, tenant and policy checks, so the switch grants no authority. Slot ports are loopback only. Both slots use the same secrets and the same database. The lock and the intent file are root-only, so the serving accounts cannot forge rollout state.

### D7. Health and readiness checks

**Decision.** Three kinds of check, none on a public route.

| Check | Where | Passes when |
| --- | --- | --- |
| Liveness | `GET /healthz/live` on the slot's loopback port | The process answers. Used only to decide a restart. |
| Readiness | `GET /healthz/ready` on the slot's loopback port | The reported artifact digest equals the expected one. The migration journal is activated and its compatibility identifier is in the manifest. SQL works over the socket. The asset directories are writable on one filesystem. Configuration is valid. The slot is not draining and not fenced. The body has only status, digest and compatibility identifier, with no paths, versions of dependencies or secrets. |
| Edge readback | A second Nginx `server` on `127.0.0.1` only, sharing the upstream include and proxying only `/healthz/ready` | The digest returned is the digest the edge currently routes to. This is "read the active digest from the serving path" in T10. |
| External synthetic | From outside the host | HTTPS and a WSS upgrade on the public name succeed, an unknown host is rejected, and an unapproved route is rejected. A real Discord launch is separate evidence. |

The public server block does not proxy `/healthz/`. The edge-readback listener and the health endpoints must be proven unreachable from outside with the listener check below.

There is no `Type=notify` readiness because Node has no built-in support and no new dependency is allowed. The deploy procedure polls readiness with a bounded timeout. Timeout means not ready.

**Alternatives.** A public `/health` route (rejected: discloses state and release and invites probing). Readiness that only checks "process up" (rejected: T10 requires expected artifact, schema and private dependencies). Platform watchdog (`WatchdogSec`) (needs the app to speak the notify protocol; deferred).

**Failure behaviour.** Any check that cannot run is a failed check, never a pass. A failed readiness never changes the route.

**Security.** The health bodies are minimal and the listeners are loopback. The readback listener is not an administration interface: it has one route.

### D8. Host network and firewall

**Decision.** Default-deny inbound firewall on the host (`ufw` on Ubuntu, with IPv6 enabled), allowing TCP 80 and 443 for IPv4 and IPv6, and SSH only from restricted sources through the provider-approved management path. Nginx listens on 80 and 443. 80 redirects to HTTPS except for the ACME challenge path. An unknown host name on 443 gets `ssl_reject_handshake on;`. MySQL runs with `skip-networking` and the X Plugin off (`mysqlx=OFF`). Nothing else listens publicly.

The acceptance check is on the host and from outside: `ss -lntup` shows only Nginx on 80 and 443 on non-loopback addresses (plus the management path), and an external port scan from an authorized machine shows the same for both address families. Do not rely on the configuration setting alone to prove the X Plugin or any other listener is off.

Nginx baseline (required behaviour, not a deployable file): `server_tokens off`; bounded request body size per route taken from the T5/T9 limits; connection and request-rate limits; WebSocket headers (`proxy_http_version 1.1`, `Upgrade`, `Connection`) set only on the declared socket route; `X-Forwarded-*` replaced with edge-observed values, never appended to client input; `proxy_read_timeout` on the socket route above the application heartbeat and below the Discord proxy's observed idle limit (both measured, not assumed); access logs without query strings, cookies or authorization headers; `worker_shutdown_timeout` set to the drain bound. Header, CSP and cookie policy belong to T1.

**Alternatives.** Provider firewall only (not evaluated; may be added but cannot replace the host rules). `nftables` directly (fine, but not the default tool on the image; allowed if it enforces the same rules). A private network for SQL (needs a second host, which this topology does not have).

**Failure behaviour.** If the firewall tool is inactive or a second address family is open, preflight fails. If Nginx fails to reload, the old config keeps running.

**Security.** SQL has no network path, and an app bug or an Nginx mistake cannot expose it. The listener check is independent of the services' own opinion of themselves.

### D9. TLS issuance and renewal

**Decision.** Certbot from the distribution package, with HTTP-01 through the webroot `/var/www/acme/` served on port 80, and its packaged systemd timer. A `--deploy-hook` runs `nginx -t` and then a reload. Hosted environments use separate names and separate certificates. Private keys stay root-only in Certbot's directory. Enable ACME Renewal Information where the installed Certbot supports it. If it does not, the twice-daily timer remains compatible with 64-day and 45-day lifetimes.

Monitoring is external, from outside the host: alert when the served leaf expires in 14 days or less, and after every renewal check the served chain and expiry on both address families. The 14-day figure is a proposal for 90 and 64-day certificates and must be reviewed before the 45-day change on 2028-02-16.

**Alternatives.**

- DNS-01. Avoids exposing port 80 but needs a DNS-API credential that can change the zone, which is a broader secret than the host otherwise holds. Not chosen; available if port 80 is not allowed by the provider.
- `lego` or `acme.sh`. No advantage over a packaged client on this OS.
- A certificate bought from the provider. Renewal and delivery are manual and unevaluated; fallback only.
- Nginx's own ACME support. Not evaluated.

**Failure behaviour.** A failed renewal leaves the current certificate serving until expiry, so the external expiry alert is the signal. A hook that fails `nginx -t` leaves Nginx on the running config and the new certificate unused. Closed port 80 or wrong DNS makes HTTP-01 fail.

**Security.** Port 80 serves only the redirect and the challenge directory, which holds no secrets. The web server account cannot read private keys, because Nginx master starts as root and the workers do not need the key files.

### D10. What CI may do

**Decision.** CI for deployment work may only: check out a pinned commit, install locked dependencies, run the repository checks, build the artifact, compute and publish its SHA-256 as a workflow artifact, and run dry runs. Dry runs render unit files and Nginx configuration from templates with `guildboard.example` into a scratch directory, run `systemd-analyze verify` and `nginx -t` there, check the permissions table (D3) against the rendered tree, and run the static topology and rollback fixture (`tests/research/test_t10_deployment_contract.py`).

CI must not: use an SSH key, host name, host key, production or staging credential, or deploy token; run a job in an environment with deployment approval; use `pull_request_target` with untrusted code; or touch a VPS in any way. The workflow permission is `contents: read`. The SQL-backed tests run in CI on a throwaway database service, never against a real one.

This campaign never runs an SSH deployment. Release operators perform the real deployment by hand from the promotion record. The `T10` workstream also lists a protected-environment SSH deploy job. This ADR narrows version 1 to build and dry run. Enabling an SSH deploy job later needs a separate ADR amendment, the owner's authorization, host-key pinning and a protected environment with a least-privilege key.

**Alternatives.** Push-based SSH deploy from CI (more automation, but a standing credential for the host in GitHub, and nothing to test it on here; deferred). Pull-based agent on the host (a new long-running privileged component; rejected for v1).

**Failure behaviour.** A failed dry run fails the CI job. It cannot change a host, because CI holds no way in.

**Security.** A compromised workflow, dependency or fork pull request can at worst produce a bad artifact. It cannot reach a host. The operator's digest comparison against the protected promotion record catches an artifact swapped after the build.

### D11. Service unit profile and backup unit

**Decision.** Units share this sandbox baseline. The API slot below is a sketch of the intent. The directives were accepted by `systemd-analyze verify` (systemd 255.4); limits are placeholders that T11 must replace with measured values.

```ini
[Unit]
Description=Guildboard API and collaboration service, slot %i
After=network-online.target mysql.service
Wants=network-online.target mysql.service

[Service]
Type=simple
User=guildboard-api
Group=guildboard-api
SupplementaryGroups=guildboard-db
EnvironmentFile=/etc/guildboard/guildboard.env
EnvironmentFile=/etc/guildboard/slot-%i.env
LoadCredential=session-secret:/etc/guildboard/secrets/session-secret
ExecStart=/opt/guildboard/slots/%i/runtime/bin/node /opt/guildboard/slots/%i/app/main.mjs
Restart=on-failure
RestartSec=2
TimeoutStopSec=35
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
RestrictNamespaces=yes
LockPersonality=yes
SystemCallArchitectures=native
CapabilityBoundingSet=
UMask=0077
ReadWritePaths=/var/lib/guildboard/assets
MemoryMax=1G
TasksMax=512
LimitNOFILE=8192
```

`TimeoutStopSec` must exceed the application's drain bound. On `SIGTERM` the service stops admitting, drains within that bound and keeps commit-unknown work reconcilable (system contract). The entry path `app/main.mjs` is illustrative; the apps decide. Outbound Internet access is needed for Discord calls, so address families cannot be narrowed to local only. The migration unit uses `Type=oneshot`, its own account, no network family other than `AF_UNIX`, and write access to nothing but its temporary directory. The backup unit and timer run as `guildboard-backup` with its own credentials and a verification step that T11 specifies. A backup job that did not verify is not a recovery point.

**Alternatives.** Looser sandboxes for speed of writing (rejected). `systemd-analyze security` scores as a gate (informative only; a number does not prove the profile fits the app).

**Failure behaviour.** A directive that blocks a needed action (for example a write path) shows up as a failed start or a failed readiness during staging, not in production, because staging uses the same units.

**Security.** The profile removes capabilities, home access, device access and most of the writable file system from every serving process.

## Contracts and security implications

Topology v1 record for each hosted environment (the existing static fixture accepts exactly these values):

```json
{
  "version": 1,
  "environment": "staging",
  "host": "godaddy-linux-vps",
  "public_http_ports": [80, 443],
  "websocket_edge": "nginx",
  "api_listener": "loopback",
  "sql_listener": "unix-socket",
  "asset_storage": "persistent-private",
  "secret_scope": "runtime-only"
}
```

Invariants this ADR adds, each checkable by a preflight or a dry run:

1. Only Nginx listens on a non-loopback address, and only on 80 and 443 (plus the restricted management path).
2. The SQL socket is the only SQL listener. No TCP port is bound by MySQL.
3. Secrets exist only as root-only files and as per-unit credentials. None appear in the artifact, the env files or the journal.
4. A slot runs only from a read-only, root-owned `releases/<digest>/` whose directory name equals the artifact's SHA-256.
5. At most one rollout runs per host. The switch intent is written before the route changes and read before any retry.
6. Normal rollouts apply expand-only migrations. No step reverses DDL or restores data as part of a binary rollback.
7. CI holds no host credential.

Error outcomes use the T10 names. Diagnostics name fields and files, never values.

Fixtures the implementers should add (none exist yet; this ADR builds none):

| Fixture | Expected result |
| --- | --- |
| Artifact whose bytes do not match the record | Refused, no release directory left, route unchanged. |
| Tar containing `..`, an absolute path, an outside link or a device node | Refused. |
| Wrong owner or mode on `secrets/`, a slot symlink or a release directory | Preflight fails before any unit starts. |
| Kill the rollout between writing intent and reload; between reload and readback | Rerun reconciles with `RECONCILE_ROUTE` or `VERIFY_CANDIDATE`, never switches twice. |
| Second rollout while the lock is held | Refused immediately, no changes. |
| `nginx -t` fails on the new include | Old route keeps serving, include restored. |
| Candidate readiness reports another digest or an unknown schema identifier | Not routed. |
| Migration stops after DDL but before the journal | Retry accepts the recorded prefix (T5), no switch until it finishes. |
| Rollback when previous compatibility is `false` or unknown | `HOLD_FOR_RECOVERY`. |
| Rollback uses secrets restored with the old release | Not possible by layout: secrets are not in the release. |
| Listener check with MySQL TCP on, or a health route proxied publicly | Preflight fails. |
| Missing secret file | Unit does not start, no secret value in the journal. |
| CI workflow containing `ssh`, a deploy secret or `pull_request_target` | Workflow lint fails (owned by the workflow job). |

Deny paths and no-side-effect cases apply to the deploy procedure itself. A refused rollout must leave the route, the slots, the database and the release store as they were. Application authorization is untouched by this ADR. HTTP, WSS and bot paths keep the system contract's checks.

## Consumer handoffs and acceptance

No review has been done. This ADR is a proposal. Reviews required on the exact merged revision: Platform Engineering (functional), security (secrets, accounts, firewall, CI boundary), and consuming engineering below. This document records none of them. A merge would still not prove any item in the unproven list.

| Consumer | Needs to review or supply |
| --- | --- |
| T5 Data | SQL role grants, `auth_socket` use, socket URL form, migration unit shape, the 8.4 patch manifest, backup method and cut. |
| T1 and T8 | Entry point reading credentials and port from the unit, `/healthz` behaviour, drain on `SIGTERM`, heartbeat versus Nginx and Discord idle limits, Nginx header and cookie policy. |
| T9 Security | Account split, sandbox profile, secret handling, CI boundary, extraction rules. |
| T11 SRE | Backup unit, rollback window, resource limits, alert thresholds, restore evidence. |
| T12 and T13 | Dry-run workflow, the fixtures above, release evidence format. The workflow files belong to other jobs. |

## Consequences and follow-up

- Compose is not used in v1. `infra/godaddy/services/README.md` can say so once this is accepted. This job does not edit it.
- Two running slots need memory headroom. If measured headroom is too small, fall back to the emergency in-place mode and accept downtime per release. That is a new decision for the owner.
- Bundling Node makes each artifact larger and makes Node updates a release. Disk need for two releases must be measured.
- The ADR index, workflows, lockfile and shared packages are untouched. The index entry belongs to another job.

### Still unproven

None of the following was tested here. Evidence must come from the stated place.

| Item | Needed from |
| --- | --- |
| The account offers Ubuntu 24.04 x86-64, the planned tier, IPv6, storage and snapshots, a usable firewall and SSH policy | GoDaddy account owner and SRE (#324) |
| Discord's proxy, URL mappings, iframe policy and idle limits work with the Nginx routes and timeouts | Authorized Discord application and supported clients |
| Behaviour on real devices and clients, including reconnect after a switch | Device and client testing (T7, T12) |
| Any systemd unit actually starts and sandboxes correctly on the target (only syntax was checked) | Staging VPS |
| `LoadCredential=` behaviour with a missing file, and credential reads by the app | Staging VPS |
| MySQL 8.4 from the vendor repository installs on the image; `auth_socket` works with the chosen driver; X Plugin has no TCP listener | Staging VPS and T5 |
| Nginx reload and `worker_shutdown_timeout` drain WebSocket clients as described | Staging VPS with a real client |
| Certbot issuance and renewal, ARI support, reachability of the CA, the external expiry alert | Staging VPS and DNS owner |
| Two warm slots fit in memory and disk with real data; rollback window and drain bounds | T11 measurements |
| Artifact authenticity (signing or attestation) | Owner decision, later ADR |
| Support dates taken from a secondary aggregator | Reviewer check against vendor pages |
