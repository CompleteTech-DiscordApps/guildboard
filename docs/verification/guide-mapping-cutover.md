# Activity mapping cutover rehearsal

**Stable ID:** GB-T13.01.02.T1. **Evidence level:** synthetic local rehearsal.
Actual execution and acceptance remain pending. This guide is for reviewing a
proposed mapping inventory change with the Activity, API and deployment owners;
it does not register an application, edit the Discord Portal, or establish
production behavior.

## Purpose and evidence boundary

Use the [Discord developer guide's mapping examples](../discord-developer-guide.md#discord-registration-mappings)
and [synthetic mapping preflight](t1-mapping-preflight.md) as review inputs.
The preflight checks that each supplied environment has one API, asset, WSS
and fallback mapping, that more-specific prefixes precede parents, and that
the supplied sample paths select the declared targets. It can expose a
misspelled or cross-environment fixture target and a fallback that shadows a
more-specific prefix.

Those checks establish only consistency inside the supplied local inventory
and sample set. They do not establish which inventory Discord currently uses,
how an actual client selects or caches a mapping, that an API request or WSS
upgrade is forwarded, that reconnect works, or that an asset path is reachable
and authorized. A successful API sample says nothing about socket or asset
paths without their own checks. Actual client and approved target observations
are required for those claims.

Use synthetic labels and hosts throughout. For example, use `old-inventory`
and `new-inventory`, with `api.example.test`, `socket.example.test`,
`assets.example.test`, and `shell.example.test`. These names are placeholders,
not approved hostnames or registration instructions.

## Four-way client and inventory walk-through

Review both clients against both inventories. “Old” and “new” identify the
proposed versions under discussion; they do not imply compatibility. For each
cell, record the client build and inventory digest in the evidence table. Do
not infer runtime routing from the local preflight result.

| Scenario | What to compare | What local preflight can establish | What still needs an actual client observation |
| --- | --- | --- | --- |
| `old-client-old-inventory` | Baseline shell fallback and API, socket, and asset prefixes and targets. | The old inventory is internally ordered and its chosen samples resolve to its declared targets. | The old client launches, loads the shell, reaches the API, opens WSS and fetches an authorized asset on the supported client and approved target. |
| `old-client-new-inventory` | Whether the old client still has the routes and payload expectations represented by the new inventory. | New inventory ordering, fallback coverage and sample target selection. | The old client actually launches and its API, socket and asset paths still work. A valid inventory does not prove compatibility or that the old client uses each mapping. |
| `new-client-old-inventory` | Whether the new client expects routes absent from the old inventory or can use its represented paths. | Old inventory consistency and only the explicit old samples. | The new client launch, API, WSS upgrade/reconnect and asset fetch. Missing samples leave those paths unproven. |
| `new-client-new-inventory` | Candidate pairing, including all intended API, socket and asset paths and the shell fallback. | Candidate inventory structure and supplied route samples. | Each supported client version against the approved target, including launch, API response, WSS upgrade and rejoin, asset delivery and authorization. |

For each cell, check prefix overlap and order rather than assuming a fallback
priority. The local checker applies its documented segment-boundary model to
the input; Discord's actual matching and forwarding behavior are not proven by
that model. A sample for `/api/boards` does not cover `/socket/connect` or
`/private/files/item`.

### Fallback and environment mismatch prompts

- Does the fallback cover every required prefix in the inventory under review,
  and do specific prefixes precede it? What exact sample demonstrates the
  intended route selection?
- Are the client build, inventory label and target set from the same declared
  environment? If a staging client is paired with a production inventory (or
  the reverse), mark the scenario mismatched and stop treating its result as a
  compatibility observation.
- If a sample resolves to another environment's target, the local checker can
  reject that fixture. It cannot tell whether a live Portal entry, proxy rule,
  client cache or DNS route is mismatched.
- If API works while WSS or assets have not been observed, record API only as
  observed and keep socket and asset status unverified and pending. Do not
  generalize one successful route to the other paths.

## Local preflight procedure

Start from the repository root. First read the complete example and limits in
[`t1-mapping-preflight.md`](t1-mapping-preflight.md), then run its checker
against a synthetic fixture for each declared environment:

```sh
python3 scripts/verification/t1_mapping_preflight.py path/to/synthetic-mappings.json
python3 -B -m unittest discover -s tests/verification -p test_t1_mapping_preflight.py -v
```

The fixture must use synthetic hosts and include explicit API, asset, WSS and
fallback samples for each environment. A pass means only that the local input
meets the checker's structural, ordering, coverage and sample-selection rules.
It is not an observed Discord mapping, compatibility pass, security result or
authorization check. The test suite exercises the local checker; it does not
run a Discord client or service.

For the API/socket/asset split, retain separate observations: an API request
and response, a WSS upgrade plus authorized reconnect/rejoin, and an asset
request with the expected access outcome. Capture the client and environment
identifiers, route class, time, observed outcome and relevant build/inventory
revision without tokens, credentials, private board content or real account
data. An unobserved path stays pending.

## Rollback review questions and owner routing

Before proposing a cutover, ask the owners to answer these questions against
the actual candidate and supported-client set:

1. Which exact previous inventory and client builds are still required, and
   what evidence shows the previous routes remain available for them?
2. What observable failure triggers rollback? Who can stop progression, and
   who confirms API, WSS/rejoin and asset behavior after restoring the prior
   inventory?
3. Can the prior inventory be restored without changing client or backend
   contracts? If not, which version combinations require a coordinated
   client/backend rollback or a hold for recovery?
4. How will the team distinguish stale client or mapping state from a bad
   backend route, and what observation is safe to use before deciding?
5. What evidence confirms the restored route is serving the intended shell,
   API, socket and asset destinations for each supported client? Keep each
   path independently pending until observed.

Route the review by responsibility: T1 owns Discord identity, launch and
client observations; T8 owns API and socket interfaces and compatibility; T10
owns ingress, proxy and deployment routing; T12 owns verification evidence
and scenario execution; T13 owns guide and release evidence handoff. The
maintainer coordinates the proposed change and records the decision. This
rehearsal does not decide route policy, compatibility windows, rollout order
or rollback mechanics.

## Blank evidence table

Fill this only after an authorized execution. Use the synthetic host examples
above in rehearsals; replace them with approved environment labels only in
the controlled evidence system. Never include credentials or private data.

| Scenario | Client/build | Inventory/revision | Environment and synthetic host | API observation | Socket/rejoin observation | Asset observation | Evidence owner and date | Result or pending reason |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `old-client-old-inventory` |  |  | `api.example.test`, `socket.example.test`, `assets.example.test` |  |  |  |  |  |
| `old-client-new-inventory` |  |  | `api.example.test`, `socket.example.test`, `assets.example.test` |  |  |  |  |  |
| `new-client-old-inventory` |  |  | `api.example.test`, `socket.example.test`, `assets.example.test` |  |  |  |  |  |
| `new-client-new-inventory` |  |  | `api.example.test`, `socket.example.test`, `assets.example.test` |  |  |  |  |  |

## References

- [Discord developer guide, registration and mapping decisions](../discord-developer-guide.md#discord-registration-mappings); its cited Discord Activity setup and local-development pages are rolling official documentation, with source dates recorded in that guide. No new live Discord observation is claimed here.
- [Synthetic Activity mapping preflight](t1-mapping-preflight.md), including its checker scope and limits.
- [ADR 0100](../adr/0100-identity-membership-sessions.md), [ADR 0110](../adr/0110-roles-permissions-onboarding.md), and [ADR 0120](../adr/0120-api-and-bot.md) for accepted identity, authorization and transport boundaries. Their contracts do not turn this rehearsal into runtime evidence.
- [ADR 0402](../adr/0402-deployment.md) describes a proposed deployment decision; it is not treated here as an accepted mapping design.

Live registration, credentials, portal edits, real client execution and
acceptance are excluded and remain pending with the responsible owners.
