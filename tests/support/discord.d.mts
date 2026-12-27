export declare class FakeDiscordError extends Error {
  readonly code: string;
  constructor(code: string);
}
export interface DiscordActor {
  id: string;
  role: string;
}
export interface DiscordBoard {
  guildId: string;
  id: string;
  assetId: string;
  receiptId: string;
  lineageId: string;
}
export interface DiscordFixtures {
  version: number;
  guilds: { subject: string; foreign: string };
  actors: Record<
    "viewer" | "editor" | "moderator" | "revoked" | "foreign" | "observer",
    DiscordActor
  >;
  boards: Record<"subject" | "second" | "foreign", DiscordBoard>;
}
export type DiscordFault = null | "rate_limit" | "timeout" | "unavailable";
export interface FakeDiscord {
  issueCode(code: string, actorId: string, expiresAtMs: number): void;
  exchangeCode(code: string): string;
  lookupMember(
    session: string,
    guildId: string,
  ): { actorId: string; guildId: string; role: string | null; roles: string[] };
  revokeSession(session: string): void;
  removeRole(guildId: string, actorId: string): void;
  removeMember(guildId: string, actorId: string): void;
  setFault(value: DiscordFault): void;
  callLog(): string[];
}
export declare function createDiscordFixtures(): DiscordFixtures;
export declare function createFakeDiscord(options?: {
  nowMs?: () => number;
  fixture?: DiscordFixtures;
  sessionTtlMs?: number;
}): FakeDiscord;
export type FakeSdkEvent = "ready" | "viewport" | "layout" | "reconnect" | "disconnect";
export type FakeAuthorization = { status: "grant"; code: string } | { status: "cancel" | "error" };
export interface FakeEmbeddedSdk {
  on(event: FakeSdkEvent, listener: (payload: unknown) => void): () => void;
  emit(event: FakeSdkEvent, payload?: unknown): void;
  queueAuthorization(result: FakeAuthorization): void;
  authorize(): Promise<FakeAuthorization>;
}
export declare function createFakeEmbeddedSdk(): FakeEmbeddedSdk;
