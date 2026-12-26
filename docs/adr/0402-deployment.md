# ADR 0402: Deployment and delivery on the VPS

Status: proposed (until merged). Stable issue ID: GB-T10.S1 ([#325](https://github.com/CompleteTech-DiscordApps/guildboard/issues/325)). Prerequisite research GB-T10.R1 ([#324](https://github.com/CompleteTech-DiscordApps/guildboard/issues/324)) is still open, so every provider-dependent choice below is conditional. Date: 2026-12-26.

This ADR settles choices inside the [T10 topology v1](../workstreams/T10.md#deployment-topology-v1). It does not change that topology, the [system contract](../specifications/GB-T0-S1-system-contract.md), the [persistence contract](../specifications/GB-T5-S1-persistence-recovery-contract.md) or the [configuration contract](../../planning/configuration-contract.md). It builds nothing, provisions nothing and deploys nothing.

## Question and constraints

How are Guildboard's services installed, configured, released, checked and rolled back on the mandatory GoDaddy Linux VPS (staging and production on separate hosts), and what may CI do about it?

Fixed inputs:

- ADR 0001: the GoDaddy Linux VPS is mandatory. Managed Node hosting stays optional and unverified.
- ADR 0004: MySQL 8.4 is the first database experiment, MariaDB the fallback. The repository engine constraint is Node `>=24 <25`. `database/README.md` names the verified catalog manifests: MySQL Community 8.4.11 and MariaDB 11.4.13.
- T10 topology v1: Nginx is the only ingress. The API listens on loopback or a private network. SQL uses a unix socket or a private network, with no public port. Secrets are injected at run time. The promotion record, the outcomes (`READY_TO_SWITCH`, `KEEP_PREVIOUS`, `ROLL_BACK_BINARY` and the others) and the digest form `sha256:` plus 64 lowercase hex digits are already defined. This ADR uses them as they are.
- T5 §2: expand-only migrations with phase-specific compatibility checks or fencing for old readers and writers. No automatic reverse DDL. Contraction only after old writers are fenced.
- `infra/godaddy/services/README.md` leaves "Compose or systemd" to this ADR.
- No real host names, addresses or secrets appear here. `guildboard.example` is a reserved example name.

## Evidence

All pages were read on 2026-12-26 unless another date is given. Documentation is mutable. None of it shows what the GoDaddy account offers.

| Claim | Source | Limit |
| --- | --- | --- |
| Node 24 "Krypton" has been in Maintenance LTS since 2026-10-20 and reaches end of life on 2028-04-30. Node 26 "Lithium" became Active LTS on 2026-10-28. Latest 24.x seen was v24.24.0 (2026-12-07). | [Node.js Release schedule](https://github.com/nodejs/Release/blob/main/schedule.json) and [nodejs.org dist index](https://nodejs.org/dist/index.json) | Official. The repo pins `>=24 <25`, so Node 26 is out of scope until that changes. |
| Ubuntu 24.04 LTS: the archive has `nginx` 1.24.0 and `mysql-server` 8.0.x (source package `mysql-8.0`), and no 8.4. | [packages.ubuntu.com noble nginx](https://packages.ubuntu.com/noble/nginx), [noble mysql-server](https://packages.ubuntu.com/noble/mysql-server) | Official package index. MySQL 8.4 therefore needs a vendor repository or tarball. |
| Support dates: Ubuntu 24.04 to 2029-05-31, MySQL 8.4 to 2032-04-30, Debian 12 to 2028-06-30. | [endoflife.date](https://endoflife.date/) API | Secondary aggregator. Confirm on [Ubuntu](https://ubuntu.com/about/release-cycle), [MySQL](https://www.mysql.com/support/supportedplatforms/database.html) and [Debian](https://www.debian.org/releases/) pages before relying on a date. |
| systemd 255.4 (Ubuntu 24.04) accepts directives including `LoadCredential=`, `ProtectSystem=strict`, `NoNewPrivileges=` and `RestrictAddressFamilies=`. | The initial sketch was checked with `systemd-analyze verify` (systemd 255.4-1ubuntu8.18). The only complaint reported was the absent binary. Directive reference: [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) | Syntax only. No unit was started. Sandboxing behaviour on the target is unproven. |
| `nginx -s reload` checks the new configuration. If it fails, nginx keeps the old one. Old workers finish existing clients. `worker_shutdown_timeout` (since 1.11.11) bounds that wait and then closes open connections. `Upgrade` is hop-by-hop, so the WebSocket route must set it explicitly. | [Nginx control](https://nginx.org/en/docs/control.html), [core module](https://nginx.org/en/docs/ngx_core_module.html#worker_shutdown_timeout), [WebSocket proxying](https://nginx.org/en/docs/http/websocket.html) | Documentation only. A prior local Nginx run is recorded in the [T10 research](../research/t10-godaddy-vps-research.md). |
| MySQL `skip_networking` allows only local, non-TCP connections. The `auth_socket` plugin authenticates by operating-system user name. | [MySQL 8.4 server variables](https://dev.mysql.com/doc/refman/8.4/en/server-system-variables.html), [socket authentication](https://dev.mysql.com/doc/refman/8.4/en/socket-pluggable-authentication.html) | Documentation only. Whether the X Plugin listener is also disabled is not shown here. This ADR requires a listener check instead of assuming. |
| Ports published by Docker bypass the rules of host firewall front ends such as `ufw`. | [Docker packet filtering](https://docs.docker.com/engine/network/packet-filtering-firewalls/) | Documentation only. |
| Let's Encrypt issues 90-day certificates now, 64-day on its default profile from 2027-02-10 and 45-day from 2028-02-16. It recommends ACME Renewal Information. Certbot updates its live certificate paths on renewal and runs `--deploy-hook` after successful renewal. | [Let's Encrypt announcement 2025-12-02](https://letsencrypt.org/2025/12/02/from-90-to-45), [Certbot certificate paths](https://eff-certbot.readthedocs.io/en/stable/using.html#where-are-my-certificates), [Certbot renewal](https://eff-certbot.readthedocs.io/en/stable/using.html#renewing-certificates) | Official. Whether the GoDaddy host can reach the CA is unproven. |

Not shown by any of this: which image, tier, architecture, IPv6 support, firewall features or snapshot options the GoDaddy account offers (#324), how Discord's proxy treats the routes, and how any of it performs on the host.

## Alternatives and decision

Each choice lists what was rejected, what happens when it fails, and the security effect.

### D1. Service manager: systemd units on the host

**Decision.** Plain systemd units, no container runtime. Nginx and MySQL run as host services from packages. Guildboard services are units with a fixed sandbox profile.

**Alternatives.**

- Docker Compose. It gives reproducible images and networks. Rejected for v1: it adds a root daemon and a second image supply chain. Published ports bypass `ufw`-style rules (Docker source above), which works against the T10 "no public SQL" invariant. Compose stays possible later if it enforces the same isolation, digest pinning and drain behaviour.
- Managed Node hosting. Optional and unverified (ADR 0001). Not evaluated here.
- Bare `nohup` or a process manager such as pm2. Rejected: no sandbox, no ordering, new dependency.

**Failure behaviour.** `Restart=on-failure` with the explicit D11 start-rate limit. Repeated early exits end in a failed unit, which the readiness check and alerts see. Before the switch, the edge keeps its current route. After the switch, an operator reconciles and recovers under D6.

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
| `/var/lib/guildboard/` | `root:guildboard-assets`, `0750` | Private parent traversable by the API and backup identities. |
| `/var/lib/guildboard/assets/` | `root:guildboard-assets`, `0750` | One filesystem for quarantine and finalization, outside every Nginx root. |
| `/var/lib/guildboard/assets/quarantine/` | `guildboard-api:guildboard-api`, `0700` | Owner-only staging area. |
| `/var/lib/guildboard/assets/final/` | `guildboard-api:guildboard-assets`, `2750` | Finalized assets. Nested directories use the same owner, group and mode. Finalized files are `guildboard-api:guildboard-assets`, `0640`. |
| `/var/lib/guildboard/state/` | `root:root`, `0700` | Rollout lock, rollout and recovery intents, last verified edge configuration, admission state, protected canary evidence, promotion records and pending TLS reload marker. |
| `/etc/guildboard/tls/<version>/` | `root:root`, directory `0700`, files `0600` | Immutable certificate, chain and key files selected by Nginx activations (D9). |
| `/var/lib/mysql/` | `mysql:mysql` | SQL data. |
| `/run/mysqld/` | `mysql:guildboard-db`, `0750` | The unix socket. Only members of `guildboard-db` can reach it. |
| `/etc/nginx/conf.d/guildboard-route.inc` | `root:root`, `0644` | One generation binding the static root, API upstream and loaded route identity, or the empty application route. |
| `/var/www/guildboard/activity-assets/<bundle-id>/` | `root:root`, read-only to Nginx | Manifest-listed public build assets for each retained Activity bundle (D5). |
| `/var/www/acme/` | `root:root`, `0755` | HTTP-01 challenge files only. |

Accounts (system accounts, no login shell, no home):

| Account | Runs | SQL role | Notes |
| --- | --- | --- | --- |
| `guildboard-api` | API and collaboration service, both slots | Application: data changes only, no DDL | Writes assets. |
| `guildboard-bot` | Bot adapter, if T8 makes it a separate process | Application, narrowed by T8 | Same sandbox profile. No asset write. |
| `guildboard-migrate` | One-shot migration unit | Migration: application schema only. DDL, journal access and migration-specific reads and bounded updates on affected tables for backfill and verification. | Not enabled at boot. Started only by the deploy procedure under the durable T5 migration fence. |
| `guildboard-backup` | Backup unit and timer | Backup: read-only, plus what the dump method needs | Reads `assets/final/` through the supplementary `guildboard-assets` group. Holds the backup encryption key and the off-host credential, which the serving accounts never see. |
| `www-data` (Nginx) | Nginx workers | none | Serves the public static web bundle and ACME challenges from disk. Workers inherit loaded TLS keys (D9). |
| `mysql` | MySQL | n/a | Package default. |

People use named personal accounts with key-only SSH and `sudo`. There is no shared deploy account and no deploy key stored on the host. Exact SQL `GRANT` lists belong to T5 (the existing schema tool already requires separate migration, writer, backup and audit grants).

Only `guildboard-api` and `guildboard-backup` join `guildboard-assets`. During finalization, set the validated file's group to `guildboard-assets` and its mode to `0640` before the same-filesystem rename, while the file is still inside owner-only quarantine. Set the owner, group and mode of finalized directories explicitly as they are created. The rename preserves the inode's group and mode, and the unit's `UMask=0077` does not grant backup access. If setting permissions fails, leave the file in quarantine and fail finalization under the T5/T9 protocol.

**Alternatives.** One account for everything (rejected: a bug in the bot would reach migration rights and backups). `DynamicUser=` units (attractive, but private asset ownership across units, backup reads and socket groups need stable IDs; rejected for v1). Running Nginx and the app as the same account (rejected).

**Failure behaviour.** Check provisioned ownership and modes before starting units. In staging, exercise finalization and verify traversing and reading the finalized tree, and denial of quarantine reads and traversal, under the backup unit's identity and group configuration. A backup with missing asset coverage cannot verify a recovery cut.

**Security.** Separate accounts give separate SQL roles, so a compromise of the serving process cannot run DDL, read backups or read other secrets. The static web bundle and ACME challenges are public by design. Assets and quarantine are never reachable by Nginx, so every asset read goes through the server's tenant check.

### D4. Secrets: root-owned files delivered as systemd credentials

**Decision.** Each service credential is one file under `/etc/guildboard/secrets/`, readable only by root. A unit receives only the secrets it needs through `LoadCredential=`. systemd then exposes them to that unit as files under `$CREDENTIALS_DIRECTORY` that no other account can read. Secrets never go into `Environment=`, the artifact, the env files, command lines, URLs or the journal. Staging and production hosts use different values issued separately per role.

Planned secret names: `session-secret`, `discord-client-secret`, `bot-token`, `backup-key`, `offhost-backup-credential`, and, only if the password fallback below is used, one SQL password per role.

SQL authentication on the socket uses `auth_socket` (identity by OS account). With it the application needs no SQL password at all. If a driver or test shows this does not work, the fallback is a password file per role.

**Alternatives.**

- `EnvironmentFile=` for secrets. Rejected: environment is visible through `/proc/<pid>/environ` to the same account and is inherited by children and crash dumps.
- Encrypted credentials (`systemd-creds`). Not rejected, but the host key lives on the same disk, so it adds little against disk theft of a running system. Revisit with provider evidence on TPM or key storage.
- An external secret manager. Rejected for v1: no evaluated provider and a new dependency.

Before opening admission, verify current credentials for the exact running systemd invocation. Through the protected operator path, compare the required current root-only source files with that invocation's systemd credential snapshot, and confirm the entry point validated and loaded those credentials for the same invocation. Bind the admission command to that invocation so an intervening restart requires fresh verification. Record only the invocation identity and check outcome. If a warm slot's credentials are stale or cannot be verified, keep it fenced, restart it with the current credentials and repeat preparation and verification before it can serve. A binary rollback uses the current secret files independently of release age.

Rotate credentials for the serving slot under D6's fence. Rotating a secret that sessions depend on invalidates those sessions by design (T1 owns the effect).

1. Take the rollout lock, reconcile any outstanding intent and verify the loaded route selects the expected serving slot and release. Record durable restart intent with the route, slot and affected credential names before changing admission or credentials.
2. Close admission for the serving slot, including existing WebSockets, and drain admitted work within the bound. Close or fence remaining connections and verify quiescence and complete work accounting as in D6.
3. Stage new files as root with mode `0600` under temporary names, atomically rename them into place and make the replacements durable before restarting. Keep all affected slots fenced while the authorized credential set is being installed. Restart the serving slot with admission closed.
4. Verify the restarted invocation has the current credentials, passes prepared readiness for the expected release and is selected by the confirmed loaded route. Check TLS under D9 and complete any pending certificate activation as part of restart reconciliation while admission stays closed. Verify the served bundle, retained bundle assets and prepared API through D7. After a session-secret rotation, obtain a fresh T1 session through D6 canary preparation and reuse the existing board and receipt baseline. Run the D6 scoped admission probe before reopening. With other slots fenced, explicitly reopen general admission for this invocation through the protected control path once the probe passes.
5. Verify admitting readiness and the served bundle and API, then exercise public HTTPS and WSS on each published address family with a current authorized session before resolving the restart intent.

**Failure behaviour.** Preflight checks for missing or unreadable source files and the entry point fails closed if any required credential is absent or invalid. If restart, verification or serving checks fail, hold or close admission again and leave the restart intent pending for fenced reconciliation under the lock. Confirm the authorized credential set and account for admitted work before retrying. For an unplanned restart of the serving slot, reconcile the interruption and work inventory under the lock and use the same reopening checks. If the restart interrupts a pending switch, record it under the existing switch intent and use the D6 path for TLS reconciliation. Apply the same source and invocation verification to other units that consume rotated credentials before resuming their work.

**Security.** The serving account cannot read `/etc/guildboard/secrets` directly, only its own credentials through systemd. A server compromise still exposes that process's secrets while it runs, so rotation after suspected disclosure is mandatory (`SECURITY.md`).

**Gap to hand off.** The configuration contract takes `SESSION_SECRET` and `DATABASE_URL` from environment variables, and requires `DATABASE_URL` to have a `mysql:` scheme and a non-empty host. Credentials arrive as files, and a socket connection has no host. The service entry point must read `$CREDENTIALS_DIRECTORY` into the map it gives `parseConfig`, and the URL form for a socket connection (for example a host of `localhost` plus a driver option for the socket path) must be settled when the SQL driver is chosen. This ADR does not change the contract and does not claim that a particular driver supports it.

### D5. Artifacts addressed by SHA-256, previous one kept

**Decision.** An authorized release build produces one tar file from the exact reviewed commit (D10). The artifact's identity is `sha256:<64 hex>` of that file, the same form as the promotion record. The artifact contains the production build output, production dependencies, the static web bundle, migration files, the bundled Node runtime and `manifest.json` (source commit, Node version, supported schema-compatibility identifiers such as `schema-v1`, migration digests and expected web entry point and asset content hashes). Entries use fixed timestamps and sorted order, so a rebuild is checkable. The operator takes the expected digest from the protected promotion record.

After the read-only prerequisites in D6 pass, copy the selected artifact to `incoming/`, compute the SHA-256 and compare with the promotion record. Unpack as root into a disposable tree on the release filesystem. Keep the tree outside the served roots and slot references. Check the manifest against the record and the unpacked contents. Give the isolated configuration check read access as the candidate service account. Only after manifest and configuration validation may the operator make the tree read-only and atomically rename it to `releases/<hex>/`. On a retry, reuse an existing release only after verifying it against the same evidence. Never replace an installed directory in place.

Activity shells reference public build assets under `/activity-assets/<bundle-id>/`. The bundle ID is the 64 lowercase hex digits of the SHA-256 of the canonical, sorted public asset path and hash manifest, excluding the shell. List every referenced public asset, including lazy chunks and their transitive dependencies. Compile inter-asset references relative to the bundle namespace, so asset bytes can be hashed before generating the shell that names the namespace. The shell is revalidated on new loads and still comes from the selected release's immutable static root.

After release validation and under the rollout lock, publish the namespace before any route can serve its shell. Copy only manifest-listed regular files from the verified public bundle, verify paths and hashes, and atomically install them read-only in the separate public bundle store. Make that installation durable before activating the route. Refuse links, traversal and an existing namespace with different files or manifest. Leave existing URLs and bytes intact when publishing or retrying. Nginx never uses the release store or private tenant asset paths to resolve this namespace.

Retention: keep the active release and the immediately previous release. Budget for the candidate, all retained public bundles and temporary files before unpacking. Pin each release and slot mapping while a slot, loaded edge generation (including draining workers), or unresolved switch intent can still reference it. Prune older release directories only after the previous release is verified ready. Independently retain and serve each published bundle for its approved cached-shell support interval, measured from the last possible serving of its shell (including by draining workers). Keep both switch participants' public bundles through the rollback window and keep any bundle that a loaded generation or unresolved intent can still reference. If the last possible serving time is unknown, retain the bundle. T1 and T11 must approve the support interval and verify refresh and rejoin for shells older than that interval before pruning. Verify that no supported shell references a namespace before removing it under the rollout lock. Recheck retained URLs under D7 after pruning. Empty-route isolation remains in force under D7.

**Alternatives.**

- Version numbers or Git tags as identity. Rejected: not tied to the bytes.
- Separate runtime and app digests. Rejected: two things to keep in step, and rollback could pair mismatched halves.
- Build on the host. Rejected: puts a compiler and network access on the serving host.
- Container images by digest. Equivalent addressing but tied to Compose (D1).
- Signed provenance (attestations or detached signatures). Not chosen yet. A digest proves integrity, not who built it. Adding signature verification at deploy time is an open item (see limits).

**Failure behaviour.** On digest mismatch, invalid tar or manifest, insufficient space or invalid application configuration, refuse and remove all files staged by this attempt. Leave the installed release store, slots, SQL and route intact. Under the lock, reconcile an interrupted attempt and remove its abandoned temporary files before retrying. Use `PREREQUISITE_UNAVAILABLE` or `CONFIG_INVALID` as applicable.

**Security.** Read-only root-owned releases cannot be altered by the service accounts. Because the artifact is data to be unpacked, extraction must refuse absolute paths, `..`, links leaving the tree and special files. Anything outside the tree is a failed verification.

### D6. Migration order and rollout (blue/green slots)

**Decision.** Two slots, `a` and `b`, as templated units `guildboard-api@a` and `guildboard-api@b`, each on its own loopback port. One slot admits application traffic at a time. The other holds the candidate or the warm previous release. One Nginx route generation binds the release's immutable static root, API upstream and loaded route identity (D7).

Every Nginx reload takes the same rollout lock at `/var/lib/guildboard/state/rollout.lock`. Serialize route changes, including rollback and isolation, with renewal, maintenance, serving-slot restart or credential rotation (D4) and any action that can load the include. Start or restart Nginx after an interruption only with a reconciled configuration under the same fence. An unresolved intent allows only the activation authorized by the recorded change or its reconciliation. Gate package hooks, service management and operator paths that can load the include on the same procedure.

Record durable intent and render a fresh activation ID in the route include for every reload, even when the route generation itself stays the same. Before editing the configuration, bind the activation intent and the effective configuration to the same immutable TLS version (D9), or record that the edge is HTTP-only during bootstrap. Route-only changes carry forward the verified TLS version. Keep a protected copy of the last verified effective edge configuration with its route, activation and the same pinned TLS files for recovery. Update that copy only after fresh route readback and the applicable D9 checks confirm the selection. Record that the signal may be sent before requesting the reload so interruption around signal delivery leaves a pending activation. Hold the lock until fresh edge readback returns that activation ID, validation fails before any signal could have been sent, or the attempt is left durably unresolved. A reload signal returning successfully or readback of the old activation ID does not establish that the master finished loading the include. Reconcile a pending activation before any further include edits or unrelated reloads.

**Recovery from an unresolved edge activation.** If fresh D7 readback does not confirm the requested activation within the approved bound, recovery may use a fenced stop and restart. This incurs an edge outage, including for existing WebSockets and ACME challenges. It also covers master-side rejection after signal delivery, where the old activation ID can persist indefinitely.

1. Under the rollout lock, record durable recovery intent. For a standalone TLS activation, carry forward the recorded serving slot and prior admission state in the recovery intent before fencing; preserve that state across retries. Then fence affected admission. Drain or fence admitted work and account for it before stopping Nginx. Block package hooks, automatic start or restart and other service actions that could load either configuration until authorized by this recovery. The guard applies across operator interruption and host restart.
2. Stop Nginx through systemd. Allow the bounded worker drain, then terminate remaining unit processes through systemd if necessary. Verify that the unit is inactive, there is no queued start or reload, the systemd cgroup is empty and all Nginx listeners are closed, including the protected probe, before any configuration edit. This proves the old master and any pending reload are gone. If stop cannot be proved, keep the fences and intent in place and leave the configuration untouched.
3. Restore the last verified effective configuration authorized by the recorded action, using its pinned TLS version. Record the selected configuration and its fresh activation ID durably before writing it. Validate it with `nginx -t`, start Nginx under the lock and require fresh D7 readback of the restored route and activation ID. During first TLS bootstrap the last verified configuration may be the empty HTTP-only edge. If the initial start was interrupted before any configuration was verified, apply the same stop proof before retrying the vetted HTTP-only start under D9.
4. Keep the parent intent open until the applicable D4, D6 or D9 serving and recovery checks pass. Resolve the old activation with the observed stop and restored readback. Reopen application admission only through the applicable verified recovery path. If validation, start or readback fails, keep admission closed and recovery pending. Record only allowlisted lifecycle outcomes and protected evidence references (D8 and T11).

Before serving-path verification under a switch intent, use D9 to check for a pending certificate activation. Before applying a route-preserving TLS reload, verify the loaded route required by the recorded switch or recovery action and resolve any pending route configuration and activation. Preserve the applicable admission fences and keep the switch intent open until the normal serving-path and recovery checks pass.

Reconcile any outstanding intent under the rollout lock before starting a normal promotion. Under that lock, run the following steps:

1. **Check prerequisites.** In a read-only preflight, verify the authorized release build, target, mounts, owner and modes, free space, slot headroom, firewall and listeners (D8), and the approved DNS, edge, mapping and resource profiles. The referenced recovery cut must already be verified and within its approved age. Obtain a new verified cut before retrying if needed. For a replacement, verify the loaded route serves the planned previous release and verify the compatibility plan against the observed database generation. For a first release, require completed D9 bootstrap and verify the current empty HTTPS route and TLS on every published address. For production, verify the receipt from approved staging for this target and exact candidate digest. For a replacement, bind that receipt to the verified serving digest and the candidate digest as an ordered pair. Require passing migration, switch, rollback and retained-asset evidence for that pair, including both directions of the retained bundle check in D7. A first release requires a staging pass for the exact candidate from an empty application route. Refuse missing or mismatched evidence before copying or unpacking the artifact, installing the release, fencing any readers or writers for promotion, or migrating the database.
2. **Stage and validate.** For a production replacement, record the verified pair and staging receipt reference in the protected rollout intent before staging. Verify the artifact in a disposable tree (D5). Validate configuration as the candidate service account without binding a listener or modifying shared state. On refusal, remove the newly staged files and leave the installed store and slot references intact.
3. **Install the release.** Atomically install the validated tree (or reuse the checked release). Assign the inactive slot only when earlier edge workers can no longer use its mapping.
4. **Expand and verify the schema.** Run the candidate release's migration unit as `guildboard-migrate` under the durable T5 migration fence. Expand and backfill only. Limit reads to the columns needed to backfill and verify both representations. Update only the migration's target columns in bounded, tenant-scoped batches with durable progress. Before each phase, verify the journal and catalog for the actual database generation and require evidence that all running readers and writers left active, including the previous slot, preserve both versions' invariants and that live writes preserve backfill progress, including updates to already backfilled rows. Include existing HTTP and WSS work, bot commands and background writers that can reach the affected data. Record the phase and its guards durably before applying it. In the durable rollout intent, record each affected path's unit or job, running invocation if any, prior admission state and required resume evidence before fencing it. Preserve the original admission state across retries. Fence and drain paths without compatibility evidence before running the phase, and verify quiescence and work accounting. Refuse the phase if those paths cannot be fenced. Verify actual catalog and data postconditions before advancing.
5. **Prepare the candidate.** Start the candidate without public traffic and with application admission closed. Verify its loopback preparation checks (D7).
6. **Fence the previous slot.** For a replacement, recheck the migration postconditions and verify read/write, protocol and asset compatibility through the rollback window, including reconnect and cached Activity shells fetching referenced bundles. Verify both bundle manifests and the retention plan. For production, recheck the step 1 staging receipt against fresh loaded route readback of the previous digest and the exact candidate digest, including migration, switch, rollback and both directions of the retained bundle check in D7. Hold the switch if the route is unknown or the receipt or pair evidence is missing or mismatched. Add the old and proposed generations and the prior admission state to the durable rollout intent before fencing or editing the include. Close previous-slot admission, including existing WebSockets, and drain admitted work within the bound. Close or fence remaining connections and verify previous-slot quiescence and work accounting before moving on. If step 4 already fenced the slot, retain its recorded prior admission, keep the fence in place and recheck quiescence and work accounting. For a first release, record the verified empty route and closed candidate admission in the intent.
7. **Switch the route.** Publish the candidate's public bundle under D5 before replacing the include. Atomically replace the include with the candidate generation, switching the static root and API upstream together. Run `nginx -t` and request a reload. Confirm the new loaded generation via D7 before opening candidate admission.
8. **Open candidate admission.** Open only after the loaded route is verified and any previous slot's quiescence and work accounting are established. Check the served bundle, retained bundle assets, private API readiness with general admission closed and the candidate invocation's current credentials (D4). Prepare the canary inputs as described below. Run the scoped admission probe before using the protected control path to reopen general admission. If an old edge connection still tries to use the previous slot, it must reconnect and reauthorize on the new route.
9. **Verify serving paths.** Verify admitting readiness, served bundle and API, retained bundle assets and public HTTPS and WSS through D7. Complete the resume checks for separately fenced paths before resolving the rollout intent. Record success after all checks pass. On failure, close admission again for the slot and any paths reopened by the attempt, account for admitted work and keep the intent pending.
10. **Keep the previous slot warm.** Keep it fenced for the rollback window and stop it after the window and the edge drain. Set the window from T11 measurements. A first release has no previous slot to retire.

Admission is a service-side fence that applies to HTTP and WebSocket requests, protected deliveries, writes and any bot commands dispatched to the slot. A socket established before the fence has to honor it. Persist admission decisions in the protected rollout state. Each process starts with admission closed, and only the operator's protected control path can open it after verifying the recorded state and loaded route for that slot. For every admission opening, apply D4's current credentials check to the running invocation. Use the existing policy and transaction boundaries to drain or fence admitted work. A prepared or warm slot can answer private probes while its application admission stays closed. A normal switch interrupts collaboration while the previous slot drains and the candidate route is verified.

**Scoped admission probe.** Keep general admission closed on all slots. After verifying the required loaded route, TLS, prepared readiness and current credentials and completing canary preparation, use the protected control path to grant a short-lived permit bound to that route generation and activation and to the selected slot invocation. Admit only the probe's approved synthetic principals, board and test actions on the ordinary public paths. The permit allows requests to reach normal authentication, tenant and policy checks, which still make every access decision. Run D7's scoped admission probe through the verified public route before reopening general admission. Revoke and drain the permit before reopening and recheck the route, invocation and credentials. If the probe fails, is interrupted or loses its binding, revoke the permit, account for its work, keep general admission closed and leave promotion, restart or recovery pending. If a retry finds general admission open without current evidence for the gate, fence and account for work before repeating it. Record protected evidence references and allowlisted outcomes only.

Use one bounded, state-changing edit of a dedicated probe element on the synthetic board per published address family, in sequence. Preserve the original baseline and its receipt. Before submitting each edit, durably record the scoped operation identity (guild, board, lineage, actor and operation ID), exact command and preconditions, route generation, activation, invocation, address family and database generation in protected evidence. Derive and record the expected canonical state and revision from the prior protected evidence and the planned edit. Only advance the expected current board state after verifying the matching committed receipt and authorized readback. Keep probe edits and receipts within the approved canary and receipt retention bounds.

On interruption, reconcile pending edits by the original scoped identity through authorized receipt recovery and readback before planning another edit. If the operation may be safely retried under the system contract, use its original identity, command and preconditions. Keep admission closed while any outcome or expected state is unresolved. Recovered evidence can satisfy the write check only if it proves the edit was submitted and committed through the required route and invocation for this gate. A new route or invocation binding requires a fresh edit after reconciliation.

**Canary preparation.** Keep general admission closed and apply the same route, TLS, readiness and credential guards as for the probe. The protected control path grants a separate short-lived preparation permit with the same route and invocation binding. Use normal T1 authentication and tenant policy for approved synthetic principals of the controlled T11 tenant. Require preapproved tenant, principals and setup actions in the protected rollout evidence before routing the candidate. Before a session exists, allow only the ordinary T1 login and callback for the approved canary login attempt, bound to its normal launch provenance and OAuth state. T1 must verify the returned identity matches an approved principal before issuing a session under the permit. After login, limit setup to the approved synthetic tenant, planned board and named setup actions. Normal membership, role and authorization rules still apply to every action. Bound the attempts and lifetime, then revoke and drain the preparation permit and account for its work before granting the probe permit. On failure, interruption or loss of binding, revoke and drain the permit, account for work and leave admission closed and the parent intent pending.

On first release, once the selected schema is ready, use authorized tenant setup and board creation through the ordinary application workflows. Use a dedicated board for the deployment baseline, seed its probe element and keep other synthetic workloads off it. Record the planned scope and setup identities durably before creating anything. Derive the expected canonical state from the known seed and deterministic test operation before submitting that operation. Require its committed receipt through the ordinary write path and save the receipt evidence independently of later readback before the probe. Keep the expected state, revision, lineage, receipt and database generation as protected evidence. After interruption, reconcile setup against that plan through authorized reads and receipt recovery. Reuse a completed baseline even if the first release had to be isolated. Use the original scoped identity for any permitted retry and account for the work before continuing. Keep admission closed if the outcome or baseline cannot be verified.

On an established target, reuse the existing synthetic board and protected baseline. If the session is absent, expired or invalidated, including after D4 session-secret rotation, use the bounded T1 login to obtain a fresh session before the probe. If the baseline is missing or mismatched, keep general admission closed for reconciliation. Never recreate the board or replace expected values with observed results to pass a recovery check.

After a migration interruption, stop rollout. Fence paths whose compatibility with the observed phase cannot be established, reconcile the journal and actual effects against the bound database generation, and repeat the phase gate before any retry or advance. Before resuming a production replacement migration, recheck the step 1 staging receipt and the loaded previous digest against the original replacement pair recorded in the rollout intent. Keep existing migration fences in force until their paths are verified compatible with the reconciled state and the applicable admission reopening checks pass. If the catalog, data or journal cannot be reconciled, keep affected paths fenced for reviewed recovery under T5.

**Resume separately fenced paths.** Before completing promotion or serving recovery, reconcile every separately fenced reader or writer against the selected schema, verified migration postconditions and its exact running invocation. For each path previously open, verify its binary is compatible with that schema and the selected release's dependencies. Verify current credentials and prepared readiness for the running invocation before resuming through the protected control path. Bind the resume to that invocation and schema. Keep previously closed paths closed, and keep the nonselected slot fenced. For each resumed path, verify admitting readiness and its authorized serving or work path, such as a synthetic bot command or a bounded job, and record evidence before completing the intent. If a check fails or the binding changes, fence paths reopened by the attempt, drain or fence admitted work and account for it, and keep the rollout or recovery intent pending. Before changing the selected schema or release in recovery, reapply the phase gate and re-fence any resumed path whose compatibility with the change is unverified. Isolation keeps affected paths fenced and requires their quiescence and work accounting.

Schema activation requires the verified T5 postconditions and evidence that all serving binaries support the target. Contraction (dropping old columns or representations) is never part of a normal rollout. It ships in a later release, after the rollback window, after old writers are fenced, and after a reviewed repair path exists (T5 §2).

Binary rollback requires verified previous compatibility and readiness to resume against the current schema, assets and dependencies. Recheck those before switching and revalidate readiness after reopening. Preserve SQL, assets and durable receipts. If previous compatibility or readiness is missing, hold for a reviewed forward repair or an isolated restore under separate approval (T10 decision table).

Fence candidate admission under the lock, including on existing WebSockets, before rerouting or shutting that slot down. Drain admitted work within the configured bound and then close or fence remaining connections and in-flight work so they cannot serve requests or mutate state. Account for every admitted attempt, including work accepted before failure. Preserve durable commits and original receipts, and retain each commit-unknown attempt's original scoped operation identity, digest and preconditions for safe reconciliation. Before recording recovery or isolation complete, verify the effective route, candidate quiescence and an accounted inventory of all admitted work. Keep recovery pending if any of that evidence is missing and follow the [T11 recovery handoff](../specifications/GB-T11-S1-sre-operations-contract.md#incident-roles-and-handoffs), including when the previous route was already loaded.

| T10 outcome | Mechanics |
| --- | --- |
| `READY_TO_SWITCH` | After steps 1–5 pass, record intent and run steps 6–9. |
| `VERIFY_CANDIDATE` | Reconcile intent, admission and migration effects against the loaded candidate generation. Verify the same admission and serving-path requirements as in steps 8–9 and D7 before recording the outcome without repeating the switch. |
| `KEEP_PREVIOUS` | Fence candidate admission first. Drain or fence candidate work and account for it. Verify the previous generation remains loaded. Once the candidate is quiescent and the previous slot is ready to resume, verify current credentials under D4 and check the served bundle and API and retained bundle assets. Prepare the canary and require the scoped admission probe on the previous route before reopening general admission. Verify admitting readiness and serving paths and complete the resume checks for separately fenced paths before recording recovery complete. |
| `ROLL_BACK_BINARY` | Fence candidate admission first. Verify the loaded generation still points to the candidate and reconfirm previous readiness, compatibility and current credentials under D4. With durable intent, switch the static root and API upstream together to the previous release, validate, reload and read back the loaded route. Drain or fence candidate work and account for it, then verify current credentials for the ready previous invocation and check the served bundle and API and retained bundle assets. Prepare the canary and require the scoped admission probe on the restored previous route before reopening general admission. Verify admitting readiness and serving paths and complete the resume checks for separately fenced paths before recording recovery complete. |
| `RECONCILE_ROUTE` | Read the loaded edge route even when a slot is down. Compare it with the switch intent and the include on disk. Separately check responding slots, admission and durable migration effects. Fence affected admission while the route or data integrity is uncertain. Resolve any pending on-disk configuration under the lock before a retry or unrelated reload. |
| `HOLD_FOR_RECOVERY` | Fence candidate admission first and fence any other affected writes. On a failed first release, load an empty application route under recorded intent and verify it is empty through D7. Verify isolation, quiescence and work accounting before closing isolation. Keep the target isolated until readiness and durable integrity are verified. On replacement without a viable previous release, keep recovery pending for reviewed repair. |

Both previous-slot recovery paths use the scoped probe to meet the [GoDaddy operations guide's reopening checks](../godaddy-operations-guide.md#recovery-planned). If admitting readiness, a serving check or a separate path's resume check fails after reopening the previous slot, close admission again for the slot and any paths reopened by the attempt, account for admitted work and keep recovery pending.

**Alternatives.**

- Stop, replace, start (in-place restart). Simplest and no double memory, but downtime on every release and no warm previous release. Acceptable as an emergency mode only; it cannot satisfy "health before traffic switch" or fast rollback.
- Moving a `current` symlink and restarting. Same downtime, and the route and the running process can disagree.
- Nginx upstream with both slots at once and gradual weights. Rejected for v1: two binary versions would serve at once for the same boards, and whether the collaboration protocol tolerates that is not specified.
- Automatic rollback on a failed check. Rejected: the decision table requires reconciling route and migration effects first.

**Failure behaviour.**

- Crash or loss of the SSH session releases the lock. Keep the fsynced, atomically written intent until the loaded generation, on-disk configuration, admission state and any migration or credential changes have been reconciled.
- If `nginx -t` fails and intent proves no signal could have been sent, the running generation stays loaded. Verify it before restoring its include under the lock. If an activation may still be pending, confirm it by fresh readback or use the fenced stop and restart. Keep intent unresolved and affected admission fenced while the loaded generation is unknown.
- A candidate crash loop before the switch leaves the loaded route in place. A crash after the switch leaves the route readable independently of the candidate and triggers the T10 failure decision.
- Migration partly applied: reconcile under the phase gate before advancing or reopening affected paths.
- Old Nginx workers may retain previous connections until `worker_shutdown_timeout`. Their upstream stays fenced. Clients reconnect through the new route, reauthorize and retry unsettled operations by original identity (system contract).

**Security.** A request on either slot passes the same current session, tenant and policy checks, so the switch grants no authority. Slot ports are loopback only. Both slots share the database and require the current credential set when they serve. The lock and the intent file are root-only, so the serving accounts cannot forge rollout state.

### D7. Health and readiness checks

**Decision.** Check loaded route identity separately from the application and bundle it serves. The public edge exposes no health or route diagnostics.

| Check | Where | Passes when |
| --- | --- | --- |
| Liveness | `GET /healthz/live` on the slot's loopback port | The process answers. Used only to decide a restart. |
| Slot readiness | `GET /healthz/ready` on the slot's loopback port | The process reports the expected artifact digest and compatibility identifier. It has valid configuration, an activated compatible migration journal, working SQL over the socket and writable asset directories on one filesystem. Status distinguishes prepared with admission closed, ready and admitting, and unavailable (including a draining slot or an integrity fence). The body contains only status, digest and compatibility identifier. |
| Loaded edge route | Operator makes fresh requests on a protected Unix socket. Nginx answers directly without contacting the upstream. | The loaded generation and activation ID identify the selected slot and artifact digest, or a verified empty application route for that generation. Fresh requests must agree. Missing, mixed or unexpected readback is unknown. |
| Served bundle | Fetch through the public HTTPS virtual host on fresh connections, bypassing caches. | The served Activity shell and its versioned entry assets match the expected release manifest by content hashes. Check actual response bytes, including assets named by the shell. |
| Retained bundle assets | Fetch through public HTTPS on fresh connections, bypassing caches on each published address family. | In staging, on promotion request an uncached lazy chunk from the previous shell loaded before the switch, then on rollback request an uncached lazy chunk from the candidate shell loaded before rollback. At each cutover and replacement recovery, also request versioned assets from the retained namespaces, including from any candidate that may already have served a shell. Compare response bytes with the corresponding manifest hashes. |
| Scoped admission probe | Through public HTTPS and WSS on each published address family with D6's bounded permit. | Reauthorize the current T1 session obtained or verified during D6 canary preparation and verify authorized rejoin to the synthetic board. Verify a denied action reaches policy and has no durable or broadcast side effects. Verify the durable board state and a pre-existing committed receipt against the independently recorded, protected expected state and receipt evidence, including any previously verified probe edits in the expected current state. Submit a fresh authorized edit through the selected public WSS route. Require its matching committed receipt and read back the resulting board through the same selected public route under current read authorization. Compare the returned lineage, revision and canonical state with the independently recorded expected state. A WSS upgrade alone cannot pass. |
| Served API | Private Nginx probe using the same API upstream as the public route | The proxied readiness response comes from the expected release and reports the expected digest, compatibility identifier and readiness for the current phase. Check the scoped public HTTPS and WSS routes as well. |
| External synthetic | From outside the host, on each published address family | HTTPS and a WSS upgrade on the approved name succeed, an unapproved TLS server name is rejected during the handshake, and an unapproved route is rejected. Exercise unapproved HTTP Host on port 80 and on port 443 after a successful TLS handshake with approved SNI. Both HTTP requests must be rejected. A real Discord launch is separate evidence. |

Render the private route response from the same loaded configuration that sets the public static root and API upstream. Use one route definition for the approved public virtual host across all published address families and the private probes. Verify loaded responses from fresh connections against the expected generation in the intent. The include on disk is evidence of what was written. An upstream `502` fails the served-API check while the loaded-route probe can still identify the selected slot for recovery. Use a dedicated mapping on every nonempty application route for the public bundle store under `/activity-assets/`. The mapping is independent of the selected static root and slot, including on rollback and recovery of a verified configuration. Reject invalid path segments and never follow links under that mapping. Missing or unlisted paths return 404 without fallback to the shell or API. For an empty application route, verify the loaded empty marker and confirm that Activity, API, WSS and versioned public bundle paths do not serve the application on new connections. Keep ACME and, after D9 bootstrap, HTTPS handling available. The bootstrap HTTP-only phase verifies emptiness over HTTP and checks that port 443 has no listener.

The public server block does not proxy `/healthz/`. Keep the Nginx probe socket in a root-only directory, and prove the probes and slot health endpoints unreachable from outside. Verify the actual public serving paths on each published address family for promotion, rollback, `KEEP_PREVIOUS` recovery, serving-slot restart (D4) and standalone TLS recovery (D9).

At process start, resolve the slot to its verified immutable release and pin that release's digest for readiness. Derive the digest from the installed release identity, since the tar file's digest is computed after its manifest is written.

There is no `Type=notify` readiness because Node has no built-in support and no new dependency is allowed. The deploy procedure polls readiness with a bounded timeout. Timeout means not ready.

**Alternatives.** A public `/health` route (rejected: discloses state and release and invites probing). Readiness that only checks "process up" (rejected: T10 requires expected artifact, schema and private dependencies). Platform watchdog (`WatchdogSec`) (needs the app to speak the notify protocol; deferred).

**Failure behaviour.** Failed serving checks hold promotion or recovery open. Unknown loaded identity requires reconciliation. A failed API readiness probe alone cannot establish which route is loaded.

**Security.** Slot health is on loopback. The operator's socket exposes only loaded route identity and proxied readiness, with no control endpoints.

### D8. Host network and firewall

**Decision.** Default-deny inbound firewall on the host (`ufw` on Ubuntu, with IPv6 enabled), allowing TCP 80 and 443 for IPv4 and IPv6, and SSH only from restricted sources through the provider-approved management path. Nginx listens on 80 and 443 after D9 activates HTTPS. During HTTP-only bootstrap Nginx listens publicly on port 80 only. MySQL runs with `skip-networking` and the X Plugin off (`mysqlx=OFF`). Nothing else listens publicly.

Configure a default HTTP server for both ports on every published address family to reject requests without serving application content, redirecting or proxying. On port 443 the default server also uses `ssl_reject_handshake on;` for unapproved TLS server names. In the public virtual hosts require an explicit approved HTTP authority (Host or the protocol's equivalent), including after TLS has accepted an approved SNI. Reject missing or unapproved authority and conflicting authorities in the request target and Host. The selected server name or SNI alone cannot satisfy this HTTP check. Port 80 provides HTTPS redirects and ACME challenges only for approved hosts after D9 activates HTTPS. During HTTP-only bootstrap, enable only the approved challenge responses and reject other requests. Build redirect destinations from the configured canonical names and restrict challenge responses to `/.well-known/acme-challenge/` under the D9 webroot.

The acceptance check is on the host and from outside: `ss -lntup` shows only Nginx on 80 and 443 on non-loopback addresses (port 80 only before HTTPS activation), plus the management path. An external port scan from an authorized machine shows the permitted listeners for both address families. Do not rely on the configuration setting alone to prove the X Plugin or any other listener is off.

Nginx baseline (required behaviour, not a deployable file): `server_tokens off`; bounded request body size per route taken from the T5/T9 limits; connection and request-rate limits; WebSocket headers (`proxy_http_version 1.1`, `Upgrade`, `Connection`) set only on the declared socket route; `X-Forwarded-*` replaced with edge-observed values, never appended to client input; `proxy_read_timeout` on the socket route above the application heartbeat and below the Discord proxy's observed idle limit (both measured, not assumed); `worker_shutdown_timeout` set to the drain bound. Header, CSP and cookie policy belong to T1.

Apply the [T11 Telemetry v1 allowlist](../specifications/GB-T11-S1-sre-operations-contract.md#telemetry-v1) to both access and error logging before records reach any operational sink. Emit access records with only the schema's fixed fields, a UTC timestamp and classified outcomes derived from finite mappings. Disable default and inherited raw access formats. For the stock Nginx error formatter, which can append the raw request line and upstream URI, set `error_log /dev/null;` at main scope and remove any overriding or extra sinks in the effective configuration, including server and location overrides. Set the startup default error log to `/dev/null` too, and prevent raw diagnostics from stderr, service or reload wrappers and package hooks from reaching the journal, syslog, ordinary files or exports. Report classified edge failures from bounded response outcomes and synthetic probes. For example, an upstream connection refusal produces a `dependency unavailable` outcome without the request path, query or upstream URI. The staging check inspects local sinks as well as exports because filtering at export would leave additional copies on the host.

**Alternatives.** Provider firewall only (not evaluated; may be added but cannot replace the host rules). `nftables` directly (fine, but not the default tool on the image; allowed if it enforces the same rules). A private network for SQL (needs a second host, which this topology does not have).

**Failure behaviour.** If the firewall tool is inactive or a second address family is open, preflight fails. A rejected Nginx reload can leave the old configuration running. Use D6 readback and fenced recovery to establish which configuration serves.

**Security.** SQL has no network path, and an app bug or an Nginx mistake cannot expose it. The listener check is independent of the services' own opinion of themselves.

### D9. TLS issuance and renewal

**Decision.** Certbot from the distribution package, with HTTP-01 through the webroot `/var/www/acme/` served on port 80, and its packaged systemd timer for renewal after bootstrap. Hosted environments use separate names and separate certificates. Enable ACME Renewal Information where the installed Certbot supports it. If it does not, the twice-daily timer remains compatible with 64-day and 45-day lifetimes.

**Versioned TLS files.** Certbot runs in certificate-only mode and its output is input only to the guarded activation. No effective or saved Nginx configuration may reference Certbot's live or archive paths. Under the rollout lock, resolve the certificate, chain and key to one complete Certbot archive version for the approved lineage, then copy those exact regular files into a private staging directory. If the live paths disagree on the version or move during staging, discard the staged copy and retry. Verify name coverage, validity, chain and the matching private key from the staged bytes, then atomically publish a durable, immutable root-only version under `/etc/guildboard/tls/`, with a protected record of its source archive version. Render every Nginx certificate, chain and key reference from that version, including any concatenated full chain. Record the version and expected leaf identity in the D6 activation intent before writing the configuration. Do not overwrite or reuse a version with different bytes. Retain all versions that any on-disk or loaded configuration, including draining workers, a pending intent or the last verified recovery configuration can reference. Remove an unreferenced version only under the rollout lock.

**First issuance and HTTPS activation.** Bootstrap a fresh edge before its first application promotion. Repeat the procedure independently in staging and production.

1. Take the rollout lock and confirm there is no prior application release or pending rollout on this target. Record durable bootstrap intent with the target and approved names and keep all application admission closed. Verify the approved DNS, all published addresses and firewall rules against the target. Guard package and boot paths against starting Nginx before the HTTP-only configuration is authorized. Keep the renewal timer inactive and exclude concurrent Certbot invocations during bootstrap.
2. With no active or pending Nginx start on the fresh host, record activation intent for a vetted HTTP-only configuration with a fresh activation ID and the protected D7 probe. Validate it with `nginx -t` and start it under the lock. Serve only the restricted webroot challenge path for approved request authority using D8's default rejection. Verify the loaded empty application route and activation ID. From outside, check challenge reachability with an approved synthetic token on every published address for each name, rejection for unapproved authority and application paths, and the absence of a port 443 listener.
3. Run Certbot in `certonly` webroot mode for the approved names, without an installer or deploy hooks, while holding the lock. Verify the installed certificate's name coverage, chain, validity and matching private key and publish the pinned version as above. On retry, reuse a valid installed certificate that meets the same checks.
4. The bootstrap intent authorizes the first HTTPS activation while the verified application route is empty and admission is closed. Keep the empty application route and challenge path, add the D8 HTTPS listeners with the pinned TLS version, and enable approved-host redirects on port 80. Record this activation with a fresh activation ID, validate with `nginx -t`, reload under D6 and verify fresh loaded readback via D7.
5. From outside the host on every published address for each approved name, verify the served leaf matches the pinned version and check hostname, chain and expiry with normal TLS verification. Verify the empty application route on HTTPS, including denial on Activity, API and WSS paths, and the D8 host and SNI denials. Record bootstrap completion and enable normal renewal before allowing a first promotion. Application admission stays closed until D6 opens it for a verified release.

If any step is interrupted or fails, keep bootstrap pending and admission closed. Under the lock, reconcile the loaded activation, on-disk configuration and installed certificate against the recorded phase before retrying. Use D6's fenced stop and restart when activation remains unresolved. Issuance failure can leave the verified HTTP-only challenge edge running. A verified HTTPS activation with incomplete external checks stays pending for those checks. The hook and periodic renewal reconciliation defer during bootstrap. The first HTTPS activation uses the bootstrap intent and proceeds without a previously served leaf.

**Renewal and reconciliation.**

The deploy hook acquires the rollout lock and checks for unresolved switch intent, unresolved restart intent, unresolved activation or an unconfirmed route. If any is present it records the pending TLS reload and defers without reloading. Otherwise it runs the guarded reconciliation below.

Run periodic reconciliation at least twice daily independently of the Certbot deploy hook. Run it even when there is no marker and Certbot skips renewal. Under the rollout lock, for each approved certificate name, compare the installed leaf fingerprint with the served leaf fingerprint from a fresh external TLS handshake with that SNI on each published address in every published address family. Also compare the complete installed archive version with the source version recorded for the loaded configuration's pinned files, so a changed chain is detected even when the leaf stays the same. Use the same comparisons during D4 and D6 reconciliation. A diagnostic probe may read the presented leaf fingerprint for comparison even when certificate verification fails because the leaf has expired. All acceptance checks require normal certificate verification. On mismatch, record the pending reload durably before attempting the guarded reload. If a probe cannot read the leaf, leave verification pending and trigger retry and alerting.

Under the rollout lock, confirm the loaded generation and activation with the protected D7 probe and verify that the on-disk route matches the confirmed loaded route. Defer the reload if an activation is unresolved, the route is unconfirmed or mismatched, or other Nginx configuration changes are pending. A pending switch or restart also defers a standalone reload. The hook and periodic check hand off pending certificate activation to D6 switch reconciliation or D4 restart reconciliation, as applicable. Reconcile a pending standalone intent before starting another standalone activation.

During D4 reconciliation, a pending restart intent authorizes a route-preserving TLS reload with admission closed. Verify that the loaded route matches the generation, slot and release recorded in the restart intent. Defer the reload if there is an unresolved switch. During D6 reconciliation, the recorded switch or recovery action can authorize a route-preserving reload once the required route has been confirmed and its on-disk configuration reconciled. Defer the reload if there is an unresolved restart. Both paths apply the activation and route guards above and keep the applicable admission fences in force.

Before reloading, verify and publish the replacement as a pinned version. Use the D6 procedure to record durable activation intent with a fresh activation ID, that TLS version and the same application route generation, validate with `nginx -t` and reload. Link this activation to the restart or switch intent when it is part of that reconciliation. Before a standalone reload can signal Nginx, record durable standalone intent with the confirmed route, serving slot and release or empty route, running invocation if present, and prior admission state. If that state cannot be established, defer and reconcile it first.

Verify the selected activation using fresh loaded activation and route readback. Confirm the served leaf and chain match the pinned version and check hostname, chain and expiry on every published endpoint with normal TLS verification. Keep the activation's evidence bound to the selected version if Certbot installs a newer one. Clear the obligation only after rereading the current installed leaf and complete archive version, confirming they still match the pinned selection and verifying the served hostname, chain and expiry. If that version is already served, complete the same checks without a reload. If a newer version is installed during verification, keep its renewal obligation pending for a new guarded activation once the current intent is resolved. After certificate verification, continue with D4 or D6 completion checks for any pending restart or switch intent.

**Standalone renewal recovery.** Follow D6 to resolve the failed activation against the recorded route and pinned recovery configuration. If the restored certificate cannot pass normal TLS verification, keep admission fenced and the intent pending. Once the restored route and activation are confirmed, the same intent may authorize a guarded route-preserving activation of a valid pinned replacement before application checks continue. With verified route and TLS, if the prior admission state was open and recovery closed it or lost the verified invocation binding, verify the selected release and running invocation, prepared readiness and current credentials under D4, and the served bundle, retained assets and API under D7. Prepare the canary and pass the scoped admission probe before using the protected control path to reopen general admission for that invocation. Require admitting readiness, served bundle and API, and public HTTPS and WSS on each published address family before resolving the standalone intent. Apply those serving checks also when admission stayed open. For a previously closed slot, verify that admission stays closed and use prepared readiness when applicable. For an empty route, verify it remains empty. If an invocation, credential, probe or serving check fails, close admission again, account for admitted work and leave the intent pending. An unplanned application restart remains subject to D4's reconciliation gates.

Monitoring is external, from outside the host: alert when a served leaf expires in 14 days or less on any published address. The 14-day figure is a proposal for 90 and 64-day certificates and must be reviewed before the 45-day change on 2028-02-16.

**Alternatives.**

- DNS-01. Avoids exposing port 80 but needs a DNS-API credential that can change the zone, which is a broader secret than the host otherwise holds. Not chosen; available if port 80 is not allowed by the provider.
- `lego` or `acme.sh`. No advantage over a packaged client on this OS.
- A certificate bought from the provider. Renewal and delivery are manual and unevaluated; fallback only.
- Nginx's own ACME support. Not evaluated.

**Failure behaviour.** Bootstrap failure holds first promotion. A failed renewal can leave the old certificate serving until expiry, so keep the external expiry alert. A deferred reload or a failed `nginx -t` leaves the running configuration in place and the certificate load pending. Alert on a pending reload and use the guarded retry after reconciliation. If the hook never runs or is interrupted before recording the marker, periodic reconciliation discovers the mismatch. Closed port 80 or wrong DNS makes HTTP-01 fail.

**Security.** Port 80 serves only approved-host challenges during bootstrap and adds redirects after HTTPS activation. The challenge directory holds no secrets. Root-only permissions on the Certbot and pinned key files prevent unprivileged accounts, including Nginx workers, from opening those files directly. In this software TLS configuration, the root Nginx master loads the key into its OpenSSL context before forking the TLS workers. Workers inherit the loaded key in memory and use it to terminate TLS. A compromised TLS worker can expose that key. See the Nginx 1.24.0 code for [loading the private key](https://github.com/nginx/nginx/blob/release-1.24.0/src/event/ngx_event_openssl.c#L530) and [forking workers](https://github.com/nginx/nginx/blob/release-1.24.0/src/os/unix/ngx_process.c#L186).

### D10. What CI may do

**Decision.** CI for deployment work may only check out a pinned commit, install locked dependencies, run the repository checks, build the artifact, compute and publish its SHA-256 with the workflow artifact, and run dry runs. Dry runs render unit files and Nginx configuration from templates with `guildboard.example` into a scratch directory, run `systemd-analyze verify` and `nginx -t` there, check the permissions table (D3) against the rendered tree, and run the static T10 tests.

The protected promotion record binds the artifact digest to the exact reviewed commit and an authorized release build from that commit in the canonical repository's approved release workflow on a protected ref. Before approving the record, the operator verifies the repository, workflow, run and artifact identities, successful required checks and review evidence from the trusted source and run metadata. Select the artifact from that run and verify its bytes against the approved digest before installing it. Store build and review evidence through protected opaque references scoped to the target and decision, using the T10 record. Fork and untrusted pull request build outputs are ineligible for promotion even if their commits or checksums match.

CI must not: use an SSH key, host name, host key, production or staging credential, or deploy token; run a job in an environment with deployment approval; use `pull_request_target` with untrusted code; or touch a VPS in any way. The workflow permission is `contents: read`. The SQL-backed tests run in CI on a throwaway database service, never against a real one.

This campaign never runs an SSH deployment. Release operators perform the real deployment by hand from the promotion record. The `T10` workstream also lists a protected-environment SSH deploy job. This ADR narrows version 1 to build and dry run. Enabling an SSH deploy job later needs a separate ADR amendment, the owner's authorization, host-key pinning and a protected environment with a least-privilege key.

**Alternatives.** Push-based SSH deploy from CI (more automation, but a standing credential for the host in GitHub, and nothing to test it on here; deferred). Pull-based agent on the host (a new long-running privileged component; rejected for v1).

**Failure behaviour.** A failed dry run fails the CI job. It cannot change a host, because CI holds no way in.

**Security.** CI has no direct deployment access. An operator can still deploy code from an authorized build, and compromise of an authorized build or its dependencies remains a risk while signing or attestation is undecided. The build and review checks bind the selected artifact to its release workflow. The protected digest detects later substitution of its bytes.

### D11. Service unit profile and backup unit

**Decision.** Units share this sandbox baseline. The API slot below is a sketch of the intent. T11 must replace the placeholder limits with measured values.

```ini
[Unit]
Description=Guildboard API and collaboration service, slot %i
After=network-online.target mysql.service
Wants=network-online.target mysql.service
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
User=guildboard-api
Group=guildboard-api
SupplementaryGroups=guildboard-db guildboard-assets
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

`TimeoutStopSec` must exceed the application's drain bound. On `SIGTERM` the service stops admitting, drains within that bound and keeps commit-unknown work reconcilable (system contract). The entry path `app/main.mjs` is illustrative. Outbound Internet access is needed for Discord calls. The migration unit uses `Type=oneshot`, `User=guildboard-migrate`, `SupplementaryGroups=guildboard-db` for socket access, network family `AF_UNIX`, and filesystem write access to its temporary directory only. The backup unit runs as `guildboard-backup` with `SupplementaryGroups=guildboard-assets guildboard-db`, its own credentials and a read-only view of finalized assets. Its timer produces a recovery point only after T11 verification of the matching SQL cut and asset manifest.

**Alternatives.** Looser sandboxes for speed of writing (rejected). `systemd-analyze security` scores as a gate (informative only; a number does not prove the profile fits the app).

**Failure behaviour.** Staging uses the same unit profile to catch directives that block needed actions. Use the explicit start limit for serving units with automatic restart. With `RestartSec=2`, five immediate failures place the sixth start request about ten seconds after the first, inside the 60-second window. For repeated early exits within one second, that request still falls within about 15 seconds. Require systemd to refuse the sixth start for rate limiting. Check the manager's rate-limit diagnostic, that the unit remains failed and that there is no further automatic restart, including after the interval elapses. The unit's result can retain the process exit cause. Stage this with an isolated failing entry point before enabling the profile on the host. After correcting the cause, an operator may clear the failed state and retry through the normal readiness and admission checks.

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
3. Service credentials are stored in root-only source files and per-unit credential snapshots. None appear in the artifact, the env files or the journal. Admission requires the currently authorized credentials for the running invocation. D9 governs the Nginx TLS keys.
4. A slot runs only from a read-only, root-owned `releases/<digest>/` whose directory name equals the artifact's SHA-256.
5. Rollouts, serving-slot restarts, TLS bootstrap and all Nginx activations share one lock per host. Durable intent precedes route and credential changes and governs reconciliation and retry. A loaded route generation binds the static root, API upstream and route identity. First promotion requires a verified empty HTTPS edge.
6. Normal rollouts apply expand-only migrations. Each phase requires compatibility evidence for paths left active or a verified fence before the phase begins. No step reverses DDL or restores data as part of a binary rollback.
7. CI holds no host credential. Promotion requires authorized build and exact source review evidence tied to the verified digest. Production replacement also requires an approved staging receipt for the verified serving and candidate digest pair before production changes and again before switching.
8. Public bundle URLs and bytes stay available for all supported shells on each nonempty application route, independent of the selected release.
9. Opening general admission requires a passing scoped probe for the verified route and invocation, including historical integrity and a fresh authorized write with a committed receipt and readback. This applies during recovery too.

Error outcomes use the T10 names. Diagnostics name fields and files, never values.

The [static ADR tests](../../tests/research/test_t10_deployment_adr.py) check the written procedure. Implementers still need the operational fixtures below.

**Lost-acknowledgment check.** Reconcile with the original digest and preconditions. Verify one committed operation, one revision, one receipt and one logical outbox event for the scoped identity. Repeat with a crash after broadcast but before recording delivery. After restart, allow redelivery of the same event and require current recipient authorization on every release. Inject a duplicate delivery to an authorized client and verify the client applies each scoped (lineage, revision) pair once.

| Fixture | Expected result |
| --- | --- |
| Artifact whose bytes do not match the record | Refused, no release directory left, route unchanged. |
| Matching digest from a fork or wrong commit or build | Refused before staging. |
| Tar containing `..`, an absolute path, an outside link or a device node | Refused. |
| Missing or mismatched staging receipt | Staging rehearsed A to C while production still serves B. Production refuses before copying or unpacking C, with the release store unchanged and slots, admission and database unchanged. Repeat with a B-to-C receipt missing each required evidence item in turn. With a complete B-to-C receipt, recheck it before the switch and hold if the loaded previous route or receipt no longer matches. |
| Invalid candidate configuration | Validation runs in the disposable tree, staging files are removed and the installed release store unchanged. |
| Wrong owner or mode on `secrets/`, a slot symlink or a release directory | Preflight fails before any unit starts. |
| Asset finalized by rename under `UMask=0077` | The backup identity can traverse finalized directories and read the renamed file for its manifest. Quarantine traversal and reads are denied. |
| Kill the rollout between writing intent and reload, or between reload and readback | Rerun resolves the loaded generation, migration effects and admission using the intent before taking another action. |
| Second rollout while the lock is held | Refused immediately, no changes. |
| `nginx -t` fails on the new include | Verify the old generation is still loaded and restore its include. Reconcile admission using the applicable recovery outcome. |
| Nginx master rejects the new configuration after signal delivery | Validation and signal delivery succeed, but fresh probes keep returning the old activation ID. After the readback deadline, fence and account for application work and perform the fenced stop. First deny completion while the old cgroup still has a process. After proving the unit stopped and listeners closed, restore the last verified configuration and check the fresh activation and route at restart. Verify serving and recovery checks before completing recovery. No raw error output reaches any sink. |
| Candidate readiness reports another digest or an unknown schema identifier | Not routed. |
| Right API digest with a stale shell or asset on promotion or rollback | Serving-path verification fails and the outcome stays pending. |
| Cached previous shell across promotion | In staging load the previous shell before promotion without fetching a previous-only lazy chunk. After promotion, fetch that chunk through the new public route on a fresh connection without caches. Require the previous manifest hash and verify the candidate shell and API. |
| Cached candidate shell across rollback | In staging load the candidate shell before rollback without fetching a candidate-only lazy chunk. After rollback, fetch that chunk through the restored public route on a fresh connection without caches. Require the candidate manifest hash and verify the previous shell and API. |
| Another promotion follows rollback while a candidate shell is still supported | Keep that candidate's public namespace and serve the same bytes even when neither slot refers to its release directory. Check that unknown namespaces and private asset paths cannot be served through the public bundle mapping. |
| Previous WebSocket remains connected during promotion | Its slot stops admission and reaches quiescence before the candidate admits work. Reconnect uses the current route and reauthorizes. |
| Candidate crashes after Nginx reload | Loaded readback still identifies its generation. Served readiness fails. Use the observed route and previous readiness and compatibility for the recovery decision. |
| Migration stops after DDL but before the journal | Retry accepts the recorded prefix (T5), no switch until it finishes. |
| Backfill is interrupted while a previous-slot writer is active | In staging, start with existing rows and run backfill, verification and retry as `guildboard-migrate` with the planned T5 grants. Check that reads and updates on an unrelated table are denied and its rows remain unchanged. In the compatible case, update an already backfilled row from the previous slot and interrupt backfill before the progress journal advances. Reconcile actual effects and progress, repeat the phase gate and verify both representations and resumed progress without divergence. Repeat with an old-only writer. It is fenced and drained before the phase starts, and an existing connection cannot update an already backfilled row during the interruption or retry. |
| A separate bot or background writer is fenced for backfill | In staging, run promotion and rollback with a previously admitting separate writer fenced during backfill. Present an incompatible binary or stale invocation and show completion stays pending even when the API checks pass. Supply a compatible current invocation and verify prepared readiness, resume and an authorized command or bounded job before completion. Repeat with a path that was already closed and verify it stays closed. |
| Rollback when previous compatibility is `false` or unknown | `HOLD_FOR_RECOVERY`. |
| Candidate has an existing socket and admitted work when rollback begins or when the previous route is already loaded | Candidate admission stops before reroute or shutdown. Recovery stays pending until previous serving paths, candidate quiescence and complete work accounting are verified. Commit-unknown work retains scoped retry evidence. |
| Restored route upgrades WSS but authorized rejoin fails | Run for both `KEEP_PREVIOUS` and `ROLL_BACK_BINARY`. The route and readiness match and WSS returns 101, but authorized rejoin fails. General admission stays fenced and recovery stays pending. Repeat with rejoin succeeding and independently fail the denied action or durable state and receipt integrity check. Reopen only after all checks pass. |
| Authorized edit fails after historical reads and denial pass | Run on promotion and rollback with a matching route, prepared readiness, successful rejoin, denial with no side effects and a verified historical baseline. Fail the fresh authorized WSS edit, then repeat with a committed receipt but incorrect readback. Keep general admission closed and the intent pending in each case. |
| Probe edit commits but its acknowledgment is lost | Interrupt after commit and before receipt verification. Keep admission closed, reconcile by the original scoped identity and run the lost-acknowledgment check. Verify the committed receipt and expected readback. Repeat after a route activation or invocation change and require a fresh edit through the new binding before reopening. |
| Failed first release is still routed | Fence candidate admission, load and verify the empty application route, and require quiescence and work accounting before recording isolation. |
| First release starts with an empty application database | In staging, keep general admission closed and use normal T1 login and tenant policy to create the synthetic board and record expected state and a committed receipt before the scoped probe. Deny an unrelated login and any setup request outside the approved scope. Interrupt after commit and before saving the receipt, then reconcile by the original scoped identity and run the lost-acknowledgment check. |
| Serving slot restarts during secret rotation | An existing WSS connection stops admitting work before restart. The restarted slot passes prepared readiness with admission closed. Verify the loaded route and credentials, then require explicit reopening and successful public HTTPS and WSS before completion. If any check fails, leave admission closed and the intent pending. |
| Session-secret rotation invalidates the canary session | In staging, verify the old session is denied with general admission closed. Obtain a fresh T1 session through the preparation permit and verify the existing synthetic board and receipt before reopening. If fresh login fails or the original baseline is missing, keep admission closed and leave the intent pending without reseeding the board. |
| Warm previous slot holds stale credentials | In both `KEEP_PREVIOUS` and `ROLL_BACK_BINARY` the slot stays fenced. Restart it with the current credentials, verify current credentials for the new invocation and recheck readiness before reopening. |
| Listener check with MySQL TCP on, or a health route proxied publicly | Preflight fails. |
| Missing secret file | Unit does not start, no secret value in the journal. |
| Serving unit repeatedly exits early | In staging start an isolated instance with the D11 restart policy and an entry point that exits nonzero within one second. Verify five starts, a rate-limit refusal on the sixth request, the failed unit state and no automatic restart even after the limit interval. |
| Unapproved or absent HTTP Host on port 80 | Reject before any redirect or challenge response on each published address family. Approved hosts can serve the restricted challenge path and redirect only after HTTPS activation. |
| Approved TLS SNI with an unapproved HTTP Host | TLS succeeds and the HTTP request is rejected on each published address family, with no redirect, challenge, static file or proxy response. Check HTTPS and WSS with approved authority as the positive controls. |
| Upstream failure with synthetic private identifiers in the request | Send a request with synthetic identifiers in its path and query to a declared proxied route while the upstream is unavailable. The values are absent from access and error logs, ordinary host files, the journal, syslog and exports. Only an allowlisted `dependency unavailable` record or counter describes the failure. |
| Fresh host has no certificate or HTTPS listener | Start the verified empty HTTP-only edge. An approved challenge succeeds and unapproved hosts and application paths are rejected. Issue the certificate, use the bootstrap intent for the first HTTPS activation and verify trusted TLS and an empty application route on all published addresses before allowing first promotion. Inject issuance failure and interruption after certificate installation. Bootstrap stays pending and admission closed until reconciliation verifies HTTPS and the empty route. |
| Renewal after an interrupted switch wrote the pending include | The hook defers and the loaded route and current certificate stay unchanged. After reconciliation, a guarded retry loads the certificate and verifies the served chain and expiry. |
| Certbot renews during promotion or fenced recovery | In staging, advance Certbot's live paths while the hook is blocked on the lock. Verify promotion reload and fenced recovery start each serve the pinned leaf and chain for their recorded configuration on all published addresses. Only a guarded activation of the new version changes the served leaf. Repeat with another renewal during verification and require a separate activation for that version. |
| Renewal has signaled Nginx but only the old activation ID is visible | The reload remains unresolved and a rollout cannot write a new include even though the application route generation matches. |
| Standalone renewal reload is rejected after signaling | In staging, with no switch or application restart, reject the reload after signaling and fence the previously open slot for D6 stop and restore. Verify pinned TLS, the restored route, credentials and a fresh scoped probe for the same invocation, then reopen and verify public HTTPS and WSS. Inject a probe failure before reopening and a serving failure afterward. Both leave admission closed and the intent pending. Repeat with a previously closed slot and verify it stays closed. |
| Certbot installs a certificate but the hook never records a marker | Interrupt renewal after certificate installation and before the marker can be written. Periodic reconciliation detects the stale served leaf even when Certbot skips renewal. It uses the guarded reload and verifies the installed leaf, chain and expiry on all published addresses before clearing the obligation. |
| Expired served leaf with a valid installed replacement and pending restart intent | Take the rollout lock for restart reconciliation with admission closed and prepared readiness proven. Verify the unchanged route, activate the replacement and confirm the fresh activation and verified TLS on all published addresses. Continue D4 reopening checks. Keep the restart intent pending until public HTTPS and WSS, admitting readiness, and served bundle and API checks pass. If WSS fails after certificate activation, close admission again and leave the restart intent pending. |
| TLS activation during restart reconciliation is unsafe or unverified | Defer the reload while a switch or activation is unresolved or the route is unknown or mismatched. If only the old activation ID is visible after a reload request, keep the activation unresolved. In both cases keep admission closed and the restart intent pending. |
| Expired served leaf after the switch route is reconciled | With a valid replacement installed, switch reconciliation uses the guarded reload for its confirmed route. Verify TLS and complete the normal serving-path and recovery checks before resolving the switch intent. |
| CI workflow containing `ssh`, a deploy secret or `pull_request_target` | Workflow lint fails (owned by the workflow job). |

Deny paths and no-side-effect cases apply to pre-installation refusals. A pre-installation refusal leaves the route, slots, database and installed release store as they were, and removes temporary files from the attempt. Failures after installation enter fenced reconciliation. Preserve durable migration effects and admitted work under T10. HTTP, WSS and bot paths keep the system contract's authorization checks.

## Consumer handoffs and acceptance

This ADR is proposed. Require fresh independent Platform Engineering, security and consumer review on the exact revision before merge. Platform and device acceptance require the evidence listed below.

| Consumer | Needs to review or supply |
| --- | --- |
| T5 Data | SQL role grants, `auth_socket` use, socket URL form, migration unit shape, phase-specific compatibility evidence, fencing and resume checks, the 8.4 patch manifest, backup method and cut. |
| T1 and T8 | Entry point reading credentials and port from the unit, per-invocation credential verification, readiness, canary preparation and scoped probe, separate bot resume checks, reconnect, public bundle mapping and cached-shell support, drain on `SIGTERM`, heartbeat versus Nginx and Discord idle limits, Nginx header and cookie policy. |
| T9 Security | Account split and asset permissions, sandbox profile, secret handling, CI trust boundary and build evidence, extraction rules. |
| T11 SRE | Backup unit, staging receipts for replacement pairs, switch and recovery receipts, controlled synthetic tenant and protected canary baseline and edit evidence, guarded restarts and reloads, fenced Nginx recovery and admission restoration, TLS versioning, bootstrap and periodic certificate reconciliation, allowlisted edge telemetry, rollback and cached-shell support windows, resource limits, alert thresholds, restore evidence. |
| T12 and T13 | Dry-run workflow, the fixtures above, release evidence format. The workflow files belong to other jobs. |

## Consequences and follow-up

- Compose is not used in v1. `infra/godaddy/services/README.md` can say so once this is accepted. This job does not edit it.
- Two running slots need memory headroom. If measured headroom is too small, fall back to the emergency in-place mode and accept downtime per release. That is a new decision for the owner.
- Bundling Node makes each artifact larger and makes Node updates a release. Measure storage for active, previous and candidate releases and temporary files.

### Still unproven

None of the following was tested here. Evidence must come from the stated place.

| Item | Needed from |
| --- | --- |
| The account offers Ubuntu 24.04 x86-64, the planned tier, IPv6, storage and snapshots, a usable firewall and SSH policy | GoDaddy account owner and SRE (#324) |
| Discord's proxy, URL mappings, iframe policy and idle limits work with the Nginx routes and timeouts | Authorized Discord application and supported clients |
| Behaviour on real devices and clients, including reconnect after a switch | Device and client testing (T7, T12) |
| Any systemd unit actually starts and sandboxes correctly on the target (only syntax was checked) | Staging VPS |
| `LoadCredential=` behaviour with a missing file, per-invocation credential verification, guarded serving-slot rotation and reopening a warm slot | Staging VPS |
| MySQL 8.4 from the vendor repository installs on the image; `auth_socket` works with the chosen driver; X Plugin has no TCP listener | Staging VPS and T5 |
| Loaded route and served release readback, uncached chunk loads in both switch directions, dual-slot fencing, `worker_shutdown_timeout`, canary setup on an empty database, session renewal after rotation and scoped admission probes, including authorized rejoin, denial, historical integrity and fresh durable edits with readback | Staging VPS with authorized Discord and supported clients |
| Terminal start-limit failure for repeated early exits and no automatic restart after the limit interval | Staging VPS |
| Migration phase gates and interruption with compatible and incompatible old writers, including invocation-bound resume and serving checks for separate writers | Staging VPS, T5 and T8 |
| Fenced Nginx recovery after a master-side reload rejection, including restoration of prior admission after standalone renewal | Staging VPS |
| HTTP host rejection after TLS, and allowlisted edge telemetry on upstream failures | Staging VPS |
| Fresh-host issuance and first HTTPS activation, renewal overlapping promotion or recovery, guarded reload during restart or switch reconciliation, renewal after a missing hook marker, ARI support, reachability of the CA, the external expiry alert | Staging VPS and DNS owner |
| Finalization permissions and matched asset manifest under the backup unit identity | Staging VPS, T5 and T11 |
| Two warm slots fit in memory and disk with real data; rollback window and drain bounds | T11 measurements |
| Artifact authenticity (signing or attestation) | Owner decision, later ADR |
| Support dates taken from a secondary aggregator | Reviewer check against vendor pages |
