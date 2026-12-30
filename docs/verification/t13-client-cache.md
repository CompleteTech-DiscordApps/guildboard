# Activity launch comparison exercise

**GB-T13.01.02.V1 (#428)** · offline developer diagnosis exercise · synthetic
examples only.

Use this worksheet when launch observations differ across Activity client or
application builds. It helps reviewers decide whether two rows isolate one
changed factor and what evidence is still needed. It does not establish Discord
client behavior, diagnose a real cache, or direct anyone to clear client data.
Do not change Developer Portal settings as part of this exercise.

## Keep the observation dimensions separate

Record the Discord client product/build/channel and operating-system build, the
Activity application build and SDK version, the URL mapping revision and a
redacted description of the route used, and whether the launch was classified
cold or warm under the run's declared procedure. Record the outcome using a
fixed vocabulary and include a source reference to the restricted observation.
Do not copy tokens, URLs containing credentials, guild or user identifiers,
board content, or raw logs into this worksheet.

T12's candidate launch metric is time from user launch to an authenticated,
usable accepted board. Its cold and warm cache cohorts are reported separately;
its starting target figures are unmeasured engineering targets, not product
claims. URL override is a separate route condition: Discord's local-development
guide says it can bypass the Activity proxy. A successful URL-override run
therefore does not establish that the mapped Discord path works.

## Synthetic rows

All values below are invented labels and outcomes. They are not Discord builds,
measurements, or evidence of a real platform result. `ready` and `incomplete`
are illustrative outcomes only. Each candidate pairing names its intended
single changed factor. The unavailable-prerequisite row is deliberately
unusable for causal comparison.

```json
{
  "rows": [
    {"id":"base-cold","client_build":"client-A","app_build":"app-1","sdk":"sdk-X","mapping":"map-1","route":"mapped-proxy","cohort":"cold","prerequisite":"available","outcome":"ready"},
    {"id":"client-B-cold","client_build":"client-B","app_build":"app-1","sdk":"sdk-X","mapping":"map-1","route":"mapped-proxy","cohort":"cold","prerequisite":"available","outcome":"incomplete"},
    {"id":"app-2-cold","client_build":"client-A","app_build":"app-2","sdk":"sdk-X","mapping":"map-1","route":"mapped-proxy","cohort":"cold","prerequisite":"available","outcome":"incomplete"},
    {"id":"map-2-cold","client_build":"client-A","app_build":"app-1","sdk":"sdk-X","mapping":"map-2","route":"mapped-proxy","cohort":"cold","prerequisite":"available","outcome":"incomplete"},
    {"id":"base-warm","client_build":"client-A","app_build":"app-1","sdk":"sdk-X","mapping":"map-1","route":"mapped-proxy","cohort":"warm","prerequisite":"available","outcome":"ready"},
    {"id":"base-override","client_build":"client-A","app_build":"app-1","sdk":"sdk-X","mapping":"map-1","route":"url-override","cohort":"cold","prerequisite":"available","outcome":"ready"},
    {"id":"mapping-unavailable","client_build":"client-A","app_build":"app-1","sdk":"sdk-X","mapping":null,"route":"mapped-proxy","cohort":"cold","prerequisite":"mapping-readback-unavailable","outcome":"unknown"}
  ],
  "pairings": [
    {"left":"base-cold","right":"client-B-cold","changed":"client_build","interpretation":"candidate client-build comparison"},
    {"left":"base-cold","right":"app-2-cold","changed":"app_build","interpretation":"candidate application-build comparison"},
    {"left":"base-cold","right":"map-2-cold","changed":"mapping","interpretation":"candidate mapping-revision comparison"},
    {"left":"base-cold","right":"base-warm","changed":"cohort","interpretation":"separate cold/warm cohort comparison"},
    {"left":"base-cold","right":"base-override","changed":"route","interpretation":"mapped path versus URL override; not proxy verification"},
    {"left":"base-cold","right":"mapping-unavailable","changed":"mapping","interpretation":"inconclusive because mapping prerequisite is unavailable"}
  ]
}
```

The first five pairs vary exactly the named factor. They are useful only if the
remaining environment and procedure are comparable and both observations have
the evidence needed to verify their recorded values. A one-factor difference
does not prove that the changed factor caused the outcome. The final pair is
inconclusive: without mapping readback, the reviewer cannot establish that the
mapping was the only changed factor or even identify the effective mapping.

Cold and warm rows are distinct cohorts; do not pool them or treat a warm
success as a cold result. Keep the URL-override row separate from the mapped
proxy evidence. Do not generalize any synthetic outcome to Discord clients.

## Reviewer handoff

Ask the observation owner for redacted versions of the Activity application
build and SDK, Discord client build/channel and operating-system build, and the
mapping revision or a safe mapping fingerprint. Also request the declared
cold/warm classification procedure, route class (mapped or URL override),
timestamp window, outcome definition, prerequisite status and a restricted
reference to the original observation. Keep credentials, personal identifiers,
guild/board identifiers, content and raw traces out of this document.

Mark the comparison **inconclusive** when a required version or effective
mapping cannot be verified, a prerequisite is unavailable, more than one
dimension changed, the observation procedures or outcome definitions differ,
or the cold/warm cohort is unknown. State exactly which evidence is missing and
which owner needs to provide it. A local or synthetic comparison is not a
supported-client acceptance result; real Discord and device observations remain
open with the relevant client and integration owners.

## References

- Discord Developer Documentation, [Local Development](https://docs.discord.com/developers/activities/development-guides/local-development), accessed 2026-10-26 UTC; T12 recorded the source and its pinned official MDX fallback in [source observations](../research/t12-source-observations.json). The documented URL-override caveat is that it can bypass the proxy.
- Discord Developer Documentation, [Production Readiness](https://docs.discord.com/developers/activities/development-guides/production-readiness), accessed 2026-10-26 UTC; cited by T12 for asset cache busting and API rate-limit handling, not for undocumented client-cache clearing.
- [T12 research](../research/t12-quality-engineering-research.md), including the distinction between SDK mock/URL override and actual mapped Discord clients.
- [T12 validation matrix](../research/t12-validation-matrix.json), which defines cold-launch timing and requires cold and warm cache results to be separate; these are proposed targets, not achieved measurements.
- [ADR 0401](../adr/0401-test-harness.md), which records the source basis and limits of T12's offline and external-client evidence.

No live client, Discord account, service, Portal setting, or cache was accessed
for this exercise.
