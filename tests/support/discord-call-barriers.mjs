// Test-only gates for individual createFakeDiscord membership lookups.
const cancelled = () => Object.assign(new Error("Membership lookup consumer cancelled"), { code: "CANCELLED" });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

/**
 * Wrap a fake Discord authority so a test can stop one lookup before invoking
 * the fake or after its result has been captured. Handles contain no session
 * or guild data and each represents exactly one consumer.
 */
export function createDiscordCallBarriers(authority, { maxPending = 32 } = {}) {
  if (!authority || typeof authority.lookupMember !== "function")
    throw new TypeError("A fake Discord authority is required");
  if (!Number.isSafeInteger(maxPending) || maxPending < 1)
    throw new TypeError("maxPending must be a positive safe integer");

  let nextId = 0;
  const pending = new Map();

  function lookupMember(session, guildId, { hold = "before" } = {}) {
    if (hold !== "before" && hold !== "after") throw new TypeError("Invalid lookup hold stage");
    if (pending.size >= maxPending)
      throw Object.assign(new Error("Too many pending membership lookups"), { code: "CAPACITY_EXCEEDED" });

    const gate = deferred();
    const reply = deferred();
    const id = ++nextId;
    const entry = { id, gate, active: true };
    pending.set(id, entry);

    const handle = Object.freeze({
      id,
      result: reply.promise,
      release() {
        if (!entry.active) return false;
        entry.active = false;
        pending.delete(id);
        gate.resolve();
        return true;
      },
      cancel() {
        if (!entry.active) return false;
        entry.active = false;
        pending.delete(id);
        gate.reject(cancelled());
        return true;
      },
    });

    if (hold === "before") {
      gate.promise.then(() => {
        try {
          reply.resolve(authority.lookupMember(session, guildId));
        } catch (error) {
          reply.reject(error);
        }
      }, (error) => reply.reject(error));
    } else {
      try {
        const value = authority.lookupMember(session, guildId);
        gate.promise.then(() => reply.resolve(value), (error) => reply.reject(error));
      } catch (error) {
        gate.promise.then(() => reply.reject(error), (cancelError) => reply.reject(cancelError));
      }
    }
    return handle;
  }

  function assertClean() {
    if (pending.size) throw new Error(`${pending.size} membership lookup barrier(s) still pending`);
  }

  function cleanup() {
    for (const entry of [...pending.values()]) {
      entry.active = false;
      pending.delete(entry.id);
      entry.gate.reject(cancelled());
    }
  }

  return Object.freeze({
    lookupMember,
    assertClean,
    cleanup,
    pendingCount: () => pending.size,
  });
}
