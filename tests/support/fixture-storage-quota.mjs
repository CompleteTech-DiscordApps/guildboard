function requireSafeByteCount(value, name) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a nonnegative safe integer`);
  }
}

function requireKey(key) {
  if (typeof key !== "string") {
    throw new TypeError("key must be a string");
  }
}

/** Create an isolated in-memory quota for synthetic draft or preview objects. */
export function createFixtureStorageQuota(capacityBytes) {
  requireSafeByteCount(capacityBytes, "capacityBytes");

  const entries = new Map();
  const reservations = new Map();
  let committedBytes = 0;
  let pendingBytes = 0;

  function snapshot() {
    return Object.freeze({
      capacityBytes,
      committedBytes,
      pendingBytes,
      availableBytes: capacityBytes - committedBytes - pendingBytes,
    });
  }

  function reserve(key, sizeBytes) {
    requireKey(key);
    requireSafeByteCount(sizeBytes, "sizeBytes");

    const previousReservation = reservations.get(key);
    const previousPending = previousReservation?.pendingBytes ?? 0;
    const pendingWithoutPrevious = pendingBytes - previousPending;
    const currentSize = entries.get(key) ?? 0;
    const growthBytes = Math.max(0, sizeBytes - currentSize);
    if (growthBytes > capacityBytes - committedBytes - pendingWithoutPrevious) {
      return null;
    }

    if (previousReservation) {
      previousReservation.active = false;
    }

    const reservation = {
      active: true,
      pendingBytes: growthBytes,
    };
    reservations.set(key, reservation);
    pendingBytes = pendingWithoutPrevious + growthBytes;

    return Object.freeze({
      commit() {
        if (!reservation.active || reservations.get(key) !== reservation) {
          return false;
        }

        reservations.delete(key);
        reservation.active = false;
        pendingBytes -= reservation.pendingBytes;
        committedBytes = committedBytes - currentSize + sizeBytes;
        entries.set(key, sizeBytes);
        return true;
      },
      abandon() {
        if (!reservation.active || reservations.get(key) !== reservation) {
          return false;
        }

        reservations.delete(key);
        reservation.active = false;
        pendingBytes -= reservation.pendingBytes;
        return true;
      },
    });
  }

  function remove(key) {
    requireKey(key);
    const reservation = reservations.get(key);
    if (reservation) {
      reservations.delete(key);
      reservation.active = false;
      pendingBytes -= reservation.pendingBytes;
    }

    if (!entries.has(key)) {
      return false;
    }

    committedBytes -= entries.get(key);
    entries.delete(key);
    return true;
  }

  return Object.freeze({
    reserve,
    delete: remove,
    get(key) {
      requireKey(key);
      return entries.get(key);
    },
    has(key) {
      requireKey(key);
      return entries.has(key);
    },
    snapshot,
  });
}
