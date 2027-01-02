import type { ReconnectClock } from "../../apps/activity/src/reconnect.js";
import {
  createFakeDiscord,
  createFakeEmbeddedSdk,
  createTestClock,
  createTestIdSource,
} from "./index.mjs";

const testClock = createTestClock();
const reconnectClock: ReconnectClock = testClock;
const handle = reconnectClock.setTimeout(() => undefined, 10);
reconnectClock.clearTimeout(handle);
testClock.clearTimeout(handle);

const scopedIds = createTestIdSource({ seed: "typecheck" }).scope("activity");
const generatedUuid: string = scopedIds.nextUuid();
const generatedDecimalId: string = scopedIds.nextDecimalId();
const counter = scopedIds.createCounter({ initial: 1, max: 3 });
const nextCounterValue: string = counter.next();

const discord = createFakeDiscord({ nowMs: () => testClock.nowMs() });
discord.issueCode("code", "actor", testClock.nowMs() + 1_000);
discord.lookupMember(discord.exchangeCode("code"), "guild");

const sdk = createFakeEmbeddedSdk();
const stopListening: () => void = sdk.on("reconnect", (payload) => {
  const observedPayload: unknown = payload;
  void observedPayload;
});
sdk.queueAuthorization({ status: "grant", code: "code" });
void sdk.authorize();
stopListening();

void generatedUuid;
void generatedDecimalId;
void nextCounterValue;

// @ts-expect-error SDK listeners receive unknown payloads, not a promised string.
sdk.on("ready", (payload: string) => payload.toUpperCase());

// @ts-expect-error Fake Discord time must come from a numeric server-time port.
createFakeDiscord({ nowMs: () => "not a timestamp" });

type ReconnectCallback = Parameters<ReconnectClock["setTimeout"]>[0];

// @ts-expect-error A reconnect clock callback cannot require an argument from the caller.
const incompatibleReconnectCallback: ReconnectCallback = (event: string) => event.toUpperCase();
void incompatibleReconnectCallback;
