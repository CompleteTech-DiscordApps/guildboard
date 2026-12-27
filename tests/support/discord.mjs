// Test-only model. This is not an OAuth implementation or a production verifier.
export class FakeDiscordError extends Error {
  constructor(code) {
    super(code);
    this.name = "FakeDiscordError";
    this.code = code;
  }
}

const fail = (code) => {
  throw new FakeDiscordError(code);
};

let authoritySequence = 0n;

export function createDiscordFixtures() {
  const guilds = { subject: "guild-subject", foreign: "guild-foreign" };
  const actors = Object.fromEntries(
    ["viewer", "editor", "moderator", "revoked", "foreign", "observer"].map((role) => [
      role,
      { id: `actor-${role}`, role },
    ]),
  );
  return {
    version: 1,
    guilds,
    actors,
    boards: {
      subject: {
        guildId: guilds.subject,
        id: "board-collision",
        assetId: "asset-collision",
        receiptId: "receipt-collision",
        lineageId: "lineage-collision",
      },
      second: {
        guildId: guilds.subject,
        id: "board-second",
        assetId: "asset-second",
        receiptId: "receipt-second",
        lineageId: "lineage-second",
      },
      foreign: {
        guildId: guilds.foreign,
        id: "board-collision",
        assetId: "asset-collision",
        receiptId: "receipt-collision",
        lineageId: "lineage-collision",
      },
    },
  };
}

export function createFakeDiscord({
  nowMs = () => 0,
  fixture = createDiscordFixtures(),
  sessionTtlMs = 60000,
} = {}) {
  if (typeof nowMs !== "function" || !Number.isSafeInteger(sessionTtlMs) || sessionTtlMs <= 0)
    throw new TypeError("Invalid fake authority options");
  const members = new Map([
    [fixture.guilds.subject, new Map()],
    [fixture.guilds.foreign, new Map()],
  ]);
  for (const [name, actor] of Object.entries(fixture.actors)) {
    if (name !== "revoked")
      members
        .get(name === "foreign" ? fixture.guilds.foreign : fixture.guilds.subject)
        .set(actor.id, actor.role);
  }
  const knownActors = new Set(Object.values(fixture.actors).map((actor) => actor.id));
  const codes = new Map();
  const sessions = new Map();
  const calls = [];
  const namespace = ++authoritySequence;
  let fault = null;
  let sequence = 0n;
  function time() {
    let now;
    try {
      now = nowMs();
    } catch {
      return fail("DEPENDENCY_UNAVAILABLE");
    }
    if (!Number.isSafeInteger(now)) return fail("DEPENDENCY_UNAVAILABLE");
    return now;
  }
  function check(operation) {
    calls.push(operation);
    if (fault === "rate_limit") fail("RATE_LIMITED");
    if (fault !== null) fail("DEPENDENCY_UNAVAILABLE");
  }
  return Object.freeze({
    issueCode(code, actorId, expiresAtMs) {
      if (
        typeof code !== "string" ||
        !code ||
        codes.has(code) ||
        !knownActors.has(actorId) ||
        !Number.isSafeInteger(expiresAtMs)
      )
        throw new TypeError("Invalid code fixture");
      codes.set(code, { actorId, expiresAtMs, used: false });
    },
    exchangeCode(code) {
      check("exchangeCode");
      const now = time();
      const item = codes.get(code);
      if (!item || item.used || now >= item.expiresAtMs) return fail("INVALID_CODE");
      if (!Number.isSafeInteger(now + sessionTtlMs)) return fail("DEPENDENCY_UNAVAILABLE");
      const session = `fake-session-${namespace}-${++sequence}`;
      sessions.set(session, {
        actorId: item.actorId,
        expiresAtMs: now + sessionTtlMs,
        revoked: false,
      });
      item.used = true;
      return session;
    },
    lookupMember(session, guildId) {
      check("lookupMember");
      const now = time();
      const item = sessions.get(session);
      if (!item || item.revoked || now >= item.expiresAtMs) return fail("INVALID_SESSION");
      const guild = members.get(guildId);
      if (!guild || !guild.has(item.actorId)) return fail("MEMBERSHIP_DENIED");
      const role = guild.get(item.actorId);
      return { actorId: item.actorId, guildId, role, roles: role === null ? [] : [role] };
    },
    revokeSession(session) {
      const item = sessions.get(session);
      if (!item) return fail("INVALID_SESSION");
      item.revoked = true;
    },
    removeRole(guildId, actorId) {
      const guild = members.get(guildId);
      if (!guild?.has(actorId)) return fail("MEMBERSHIP_DENIED");
      guild.set(actorId, null);
    },
    removeMember(guildId, actorId) {
      const guild = members.get(guildId);
      if (!guild?.has(actorId)) return fail("MEMBERSHIP_DENIED");
      guild.delete(actorId);
    },
    setFault(value) {
      if (![null, "rate_limit", "timeout", "unavailable"].includes(value))
        throw new TypeError("Invalid fault");
      fault = value;
    },
    callLog() {
      return [...calls];
    },
  });
}

export function createFakeEmbeddedSdk() {
  const listeners = new Map();
  const authorizations = [];
  const validEvents = new Set(["ready", "viewport", "layout", "reconnect", "disconnect"]);
  return Object.freeze({
    on(event, listener) {
      if (!validEvents.has(event) || typeof listener !== "function")
        throw new TypeError("Invalid event listener");
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(listener);
      return () => set.delete(listener);
    },
    emit(event, payload) {
      if (!validEvents.has(event)) return fail("UNEXPECTED_CALL");
      for (const listener of [...(listeners.get(event) ?? [])]) listener(structuredClone(payload));
    },
    queueAuthorization(result) {
      if (
        !result ||
        !["grant", "cancel", "error"].includes(result.status) ||
        (result.status === "grant" && (typeof result.code !== "string" || !result.code))
      )
        throw new TypeError("Invalid authorization result");
      authorizations.push(structuredClone(result));
    },
    async authorize() {
      if (!authorizations.length) return fail("UNEXPECTED_CALL");
      return authorizations.shift();
    },
  });
}
