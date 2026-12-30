import {
  createDiscordFixtures,
  createFakeDiscord,
  createFakeEmbeddedSdk,
  createTestClock,
} from "./index.mjs";

// A deterministic test journey across the existing client SDK and authority fakes.
// Trace entries describe only browser-visible stages; authority calls remain in callLog().
export function createSdkExchangeJourney({
  fixture = createDiscordFixtures(),
  initialTime = 1_000,
  codeTtlMs = 500,
  sessionTtlMs = 1_000,
} = {}) {
  if (!Number.isSafeInteger(codeTtlMs) || codeTtlMs <= 0) {
    throw new TypeError("Invalid journey code lifetime");
  }

  const clock = createTestClock({ initialTime });
  const sdk = createFakeEmbeddedSdk();
  const authority = createFakeDiscord({
    fixture,
    nowMs: clock.nowMs,
    sessionTtlMs,
  });
  const trace = [];

  function recordAuthorization(result) {
    trace.push(`authorization:${result.status}`);
  }

  return Object.freeze({
    fixture,
    sdk,
    authority,
    clock,
    queueGrant(actorName, code, expiresAtMs = clock.nowMs() + codeTtlMs) {
      const actor = fixture.actors[actorName];
      if (!actor) throw new TypeError("Unknown fixture actor");
      authority.issueCode(code, actor.id, expiresAtMs);
      sdk.queueAuthorization({ status: "grant", code });
    },
    queueCancellation(detail = undefined) {
      sdk.queueAuthorization(
        detail === undefined ? { status: "cancel" } : { status: "cancel", detail },
      );
    },
    queueSdkError(detail = undefined) {
      sdk.queueAuthorization(detail === undefined ? { status: "error" } : { status: "error", detail });
    },
    async authorize() {
      const result = await sdk.authorize();
      recordAuthorization(result);
      return result;
    },
    exchange(code) {
      return authority.exchangeCode(code);
    },
    resolveMember(session, guildId = fixture.guilds.subject) {
      return authority.lookupMember(session, guildId);
    },
    browserTrace() {
      return [...trace];
    },
  });
}
