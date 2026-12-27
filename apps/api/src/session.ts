import { createHash, randomBytes } from "node:crypto";

export type SessionBinding = Readonly<{
  userId: string;
  guildId: string;
  channelId: string;
  generation: number;
  evidenceVersion: number;
}>;
export type SessionRecord = SessionBinding &
  Readonly<{
    sessionId: string;
    hash: string;
    issuedAt: number;
    expiresAt: number;
    revokedAt: number | null;
  }>;

// All operations must atomically reject time rollback against a shared, continuous
// high-water mark, as well as enforce both limits across workers. Persistent stores
// must preserve that mark with the records and fail closed if continuity is lost.
export interface SessionStore {
  insert(record: SessionRecord): boolean;
  get(hash: string, now: number): SessionRecord | null;
  revoke(hash: string, now: number): boolean;
  listSessionIds(userId: string, now: number): readonly string[];
  revokeById(userId: string, sessionId: string, now: number): boolean;
}

function isLive(record: SessionRecord, now: number): boolean {
  return record.revokedAt === null && record.issuedAt <= now && now < record.expiresAt;
}

export class MemorySessionStore implements SessionStore {
  private readonly records = new Map<string, SessionRecord>();
  private lastTime = 0;
  constructor(
    private readonly limit: number,
    private readonly perUserLimit: number = 1,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1) throw new Error("Invalid limit");
    if (!Number.isSafeInteger(perUserLimit) || perUserLimit < 1)
      throw new Error("Invalid per-user limit");
  }
  private observe(now: number): void {
    if (!Number.isSafeInteger(now) || now < this.lastTime) throw new Error("Invalid clock");
    this.lastTime = now;
  }
  insert(record: SessionRecord): boolean {
    this.observe(record.issuedAt);
    if (this.records.size >= this.limit || this.records.has(record.hash)) return false;
    let live = 0;
    for (const existing of this.records.values()) {
      if (existing.sessionId === record.sessionId) return false;
      // Count future-issued records too if the clock moves backward, to fail closed.
      if (
        existing.userId === record.userId &&
        existing.revokedAt === null &&
        existing.expiresAt > record.issuedAt
      )
        live++;
    }
    if (live >= this.perUserLimit) return false;
    this.records.set(record.hash, Object.freeze({ ...record }));
    return true;
  }
  get(hash: string, now: number): SessionRecord | null {
    this.observe(now);
    return this.records.get(hash) ?? null;
  }
  listSessionIds(userId: string, now: number): readonly string[] {
    this.observe(now);
    const ids: string[] = [];
    for (const record of this.records.values()) {
      if (record.userId === userId && isLive(record, now)) ids.push(record.sessionId);
    }
    return ids;
  }
  revokeById(userId: string, sessionId: string, now: number): boolean {
    this.observe(now);
    for (const record of this.records.values()) {
      if (record.userId === userId && record.sessionId === sessionId)
        return this.revoke(record.hash, now);
    }
    return false;
  }
  revoke(hash: string, now: number): boolean {
    this.observe(now);
    const record = this.records.get(hash);
    if (!record || !isLive(record, now)) return false;
    this.records.set(hash, Object.freeze({ ...record, revokedAt: now }));
    return true;
  }
}

type Result =
  | { ok: true; session: Readonly<Omit<SessionRecord, "hash" | "revokedAt">> }
  | { ok: false; error: "UNAUTHENTICATED" | "DEPENDENCY_UNAVAILABLE" };
const denied = (): Result => ({ ok: false, error: "UNAUTHENTICATED" });
const unavailable = (): Result => ({ ok: false, error: "DEPENDENCY_UNAVAILABLE" });
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");
const snowflake = (value: string): boolean =>
  /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;

export class SessionService {
  // The clock must be trusted, monotonic elapsed milliseconds in the same time
  // domain for every service sharing a store, including time spent suspended.
  // Wall clocks cannot bound lifetime. Lose clock continuity: invalidate sessions.
  constructor(
    private readonly store: SessionStore,
    private readonly clock: () => number,
    // Server-only recovery across all scopes. Bind this check to a trusted
    // principal with user-wide authority, never to claims from the request.
    private readonly authorizeRecovery?: (userId: string, action: "list" | "revoke") => boolean,
  ) {}
  private now(): number {
    const time = this.clock();
    if (!Number.isSafeInteger(time) || time < 0 || time > Number.MAX_SAFE_INTEGER - 3600000)
      throw new Error("Invalid clock");
    return time;
  }
  // The caller must supply already verified identity, channel access and evidence.
  issue(binding: SessionBinding): string {
    try {
      if (
        !snowflake(binding.userId) ||
        !snowflake(binding.guildId) ||
        !snowflake(binding.channelId) ||
        !Number.isSafeInteger(binding.generation) ||
        binding.generation < 1 ||
        !Number.isSafeInteger(binding.evidenceVersion) ||
        binding.evidenceVersion < 1
      )
        throw new Error("Invalid binding");
      const now = this.now();
      const token = randomBytes(32).toString("base64url");
      const record: SessionRecord = {
        userId: binding.userId,
        guildId: binding.guildId,
        channelId: binding.channelId,
        generation: binding.generation,
        evidenceVersion: binding.evidenceVersion,
        sessionId: randomBytes(32).toString("base64url"),
        hash: hashToken(token),
        issuedAt: now,
        expiresAt: now + 3600000,
        revokedAt: null,
      };
      if (!this.store.insert(record)) throw new Error("Store refused");
      return token;
    } catch {
      throw new Error("DEPENDENCY_UNAVAILABLE");
    }
  }
  authenticate(token: unknown): Result {
    if (typeof token !== "string" || !tokenPattern.test(token)) return denied();
    try {
      const now = this.now();
      const record = this.store.get(hashToken(token), now);
      if (!record || !isLive(record, now)) return denied();
      const session = {
        sessionId: record.sessionId,
        userId: record.userId,
        guildId: record.guildId,
        channelId: record.channelId,
        generation: record.generation,
        evidenceVersion: record.evidenceVersion,
        issuedAt: record.issuedAt,
        expiresAt: record.expiresAt,
      };
      return { ok: true, session: Object.freeze(session) };
    } catch {
      return unavailable();
    }
  }
  // Only a successful lookup can report an empty list.
  listSessionIds(userId: string): readonly string[] | null {
    try {
      if (
        typeof userId !== "string" ||
        !snowflake(userId) ||
        this.authorizeRecovery?.(userId, "list") !== true
      )
        return null;
      return this.store.listSessionIds(userId, this.now());
    } catch {
      return null;
    }
  }
  revokeById(userId: string, sessionId: string): boolean {
    try {
      if (
        typeof userId !== "string" ||
        !snowflake(userId) ||
        typeof sessionId !== "string" ||
        !tokenPattern.test(sessionId) ||
        this.authorizeRecovery?.(userId, "revoke") !== true
      )
        return false;
      return this.store.revokeById(userId, sessionId, this.now());
    } catch {
      return false;
    }
  }
  revoke(token: unknown): boolean {
    if (typeof token !== "string" || !tokenPattern.test(token)) return false;
    try {
      return this.store.revoke(hashToken(token), this.now());
    } catch {
      return false;
    }
  }
}

export function authenticateHeader(sessions: SessionService, header: unknown): Result {
  if (typeof header !== "string") return denied();
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header);
  return match ? sessions.authenticate(match[1]) : denied();
}

// The transport counts all fragments, enforces the deadline and supplies the
// canonical closed AuthV1 decoder when contracts define it. No room is joined here.
export function authenticateFirstMessage(
  sessions: SessionService,
  frame: unknown,
  bytes: number,
  elapsedMs: number,
  decode: (frame: unknown) => string | null,
): Result {
  if (
    !Number.isSafeInteger(bytes) ||
    bytes < 0 ||
    bytes > 4096 ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0 ||
    elapsedMs >= 10000
  )
    return denied();
  try {
    return sessions.authenticate(decode(frame));
  } catch {
    return denied();
  }
}
