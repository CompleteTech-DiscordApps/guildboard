import { createDiscordFixtures, createFakeEmbeddedSdk } from "./discord.mjs";

const MAX_QUEUED_ENTRIES = 4_096;
const MAX_LABEL_LENGTH = 128;
const MAX_INSTANCE_ID_LENGTH = 128;

function validText(value, maxLength) {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

function findBoard(fixture, guildId, boardId) {
  return Object.values(fixture.boards).find(
    (board) => board.guildId === guildId && board.id === boardId,
  );
}

export function createFixtureSdkInstanceScope({
  fixture = createDiscordFixtures(),
  maxQueuedEntries = 128,
  clockPeriodMs = 10,
} = {}) {
  if (!fixture || typeof fixture !== "object") throw new TypeError("Invalid fixture topology");
  if (
    !Number.isSafeInteger(maxQueuedEntries) ||
    maxQueuedEntries < 1 ||
    maxQueuedEntries > MAX_QUEUED_ENTRIES
  )
    throw new RangeError("Invalid fixture queue limit");
  if (!Number.isSafeInteger(clockPeriodMs) || clockPeriodMs < 1 || clockPeriodMs > 2_147_483_647)
    throw new RangeError("Invalid fixture clock period");

  const instances = new Map();
  const byHandle = new WeakMap();
  const transcript = [];
  let nextId = 0;
  let selected;
  let disposed = false;

  function requireScopeActive() {
    if (disposed) throw new Error("Fixture instance scope is disposed");
  }

  function requireInstance(handle) {
    requireScopeActive();
    const instance = byHandle.get(handle);
    if (!instance) throw new TypeError("Unknown fixture instance");
    return instance;
  }

  function enqueue(instance, type, payload) {
    if (instance.lifecycle === "closed") return false;
    if (instance.inbox.length >= maxQueuedEntries)
      throw new RangeError("Fixture inbox capacity exceeded");
    instance.inbox.push(
      Object.freeze({
        instanceId: instance.id,
        label: instance.label,
        guildId: instance.guildId,
        boardId: instance.boardId,
        localEventNumber: ++instance.localEventNumber,
        type,
        payload: structuredClone(payload),
      }),
    );
    return true;
  }

  function unsubscribe(instance) {
    for (const off of instance.unsubscribers.splice(0)) off();
    if (instance.clock && instance.clockHandle !== undefined) {
      instance.clock.clearInterval(instance.clockHandle);
      instance.clockHandle = undefined;
    }
  }

  function closeInstance(instance) {
    if (instance.lifecycle === "closed") return;
    instance.lifecycle = "closed";
    if (selected === instance) selected = undefined;
    unsubscribe(instance);
    instance.inbox.length = 0;
  }

  return Object.freeze({
    start({ id, label, guildId, boardId, clock } = {}) {
      requireScopeActive();
      if (!validText(id, MAX_INSTANCE_ID_LENGTH) || instances.has(id))
        throw new TypeError("Invalid or duplicate fixture instance id");
      if (!validText(label, MAX_LABEL_LENGTH))
        throw new TypeError("Invalid fixture instance label");
      if (
        !validText(guildId, MAX_INSTANCE_ID_LENGTH) ||
        !validText(boardId, MAX_INSTANCE_ID_LENGTH) ||
        !findBoard(fixture, guildId, boardId)
      )
        throw new TypeError("Unknown fixture board scope");
      if (
        clock !== undefined &&
        (!clock ||
          typeof clock.setInterval !== "function" ||
          typeof clock.clearInterval !== "function")
      )
        throw new TypeError("Invalid fixture clock");

      const sdk = createFakeEmbeddedSdk();
      const instance = {
        id: `${id}:${++nextId}`,
        requestedId: id,
        label,
        guildId,
        boardId,
        lifecycle: "starting",
        inbox: [],
        localEventNumber: 0,
        clockTicks: 0,
        clock,
        clockHandle: undefined,
        sdk,
        unsubscribers: [],
      };
      instance.unsubscribers.push(
        sdk.on("ready", () => {
          if (instance.lifecycle === "starting") instance.lifecycle = "ready";
        }),
      );
      for (const event of ["viewport", "layout", "reconnect", "disconnect"]) {
        instance.unsubscribers.push(sdk.on(event, (payload) => enqueue(instance, event, payload)));
      }
      if (clock) {
        instance.clockHandle = clock.setInterval(() => {
          if (instance.lifecycle !== "closed") instance.clockTicks += 1;
        }, clockPeriodMs);
      }
      const handle = Object.freeze(Object.create(null));
      byHandle.set(handle, instance);
      instances.set(id, instance);
      return handle;
    },
    ready(handle, payload = {}) {
      const instance = requireInstance(handle);
      if (instance.lifecycle !== "starting") throw new Error("Fixture instance is not starting");
      instance.sdk.emit("ready", payload);
      return instance.lifecycle;
    },
    emit(handle, event, payload = {}) {
      const instance = requireInstance(handle);
      if (instance.lifecycle === "closed") throw new Error("Fixture instance is closed");
      instance.sdk.emit(event, payload);
    },
    enqueue(handle, type, payload = {}) {
      const instance = requireInstance(handle);
      if (instance.lifecycle !== "ready") throw new Error("Fixture instance is not ready");
      return enqueue(instance, type, payload);
    },
    select(handle) {
      const instance = requireInstance(handle);
      if (instance.lifecycle !== "ready") throw new Error("Fixture instance is not ready");
      selected = instance;
      return instance.id;
    },
    drainSelected() {
      requireScopeActive();
      if (!selected || selected.lifecycle !== "ready") return Object.freeze([]);
      const delivered = selected.inbox.splice(0).map((entry) =>
        Object.freeze({
          ...entry,
          payload: structuredClone(entry.payload),
        }),
      );
      transcript.push(
        ...delivered.map((entry) =>
          Object.freeze({
            ...entry,
            payload: structuredClone(entry.payload),
          }),
        ),
      );
      return Object.freeze(delivered);
    },
    snapshot(handle) {
      const instance = requireInstance(handle);
      return Object.freeze({
        id: instance.id,
        label: instance.label,
        guildId: instance.guildId,
        boardId: instance.boardId,
        lifecycle: instance.lifecycle,
        queuedEntries: instance.inbox.length,
        localEventNumber: instance.localEventNumber,
        clockTicks: instance.clockTicks,
        selected: selected === instance,
      });
    },
    transcript() {
      requireScopeActive();
      return Object.freeze(
        transcript.map((entry) =>
          Object.freeze({
            ...entry,
            payload: structuredClone(entry.payload),
          }),
        ),
      );
    },
    dispose(handle) {
      const instance = byHandle.get(handle);
      if (!instance || instance.lifecycle === "closed") return;
      closeInstance(instance);
    },
    disposeAll() {
      if (disposed) return;
      disposed = true;
      for (const instance of instances.values()) closeInstance(instance);
      instances.clear();
      selected = undefined;
    },
  });
}
