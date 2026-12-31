const positive = value => Number.isSafeInteger(value) && value > 0;

function area(dimensions) {
  const { width, height } = dimensions ?? {};
  if (!positive(width) || !positive(height)) return undefined;
  const pixels = width * height;
  return Number.isSafeInteger(pixels) ? pixels : undefined;
}

function scopeKey(scope) {
  const fields = [scope?.guildId, scope?.boardId, scope?.lineageId, scope?.accessPeriod];
  if (fields.some(value => typeof value !== 'string' || !value.length)) {
    throw new TypeError('Incomplete preview scope');
  }
  return JSON.stringify(fields);
}

/**
 * Synthetic previews for already authorized references. setScope returns a view
 * whose acquire(reference, estimate) borrows a bitmap while visible. Call release
 * on each consumer when hidden. Only the scheduler closes bitmaps.
 *
 * Reservations cover estimates in flight plus actual visible pixels. The double
 * can produce a larger result before we see its dimensions, so this measures
 * admission and retention, not transient decoder memory.
 */
export function createDecodeBudget({ decode, maxConcurrent, maxPixels }) {
  if (typeof decode !== 'function') throw new TypeError('Missing decoder');
  if (!positive(maxConcurrent) || !positive(maxPixels)) {
    throw new RangeError('Both budgets must be positive safe integers');
  }

  const entries = new Map();
  const queue = new Set();
  let currentKey;
  let view;
  let disposed = false;
  let active = 0;
  let reservedPixels = 0;
  let peakActive = 0;
  let peakReservedPixels = 0;
  let rejected = 0;
  let failed = 0;

  function reserve(pixels) {
    reservedPixels += pixels;
    peakReservedPixels = Math.max(peakReservedPixels, reservedPixels);
  }

  async function run(entry) {
    // Turn synchronous decoder errors into the same outcome as rejected scripts.
    const bitmap = await Promise.try(decode, entry.reference).catch(() => undefined);
    active--;
    reservedPixels -= entry.pixels;

    // Identity also fences a reference hidden and reacquired in the same scope.
    if (entries.get(entry.reference) !== entry) {
      bitmap?.close();
    } else if (!bitmap) {
      failed++;
      entry.status = 'failed';
      entries.delete(entry.reference);
    } else {
      const actual = area(bitmap);
      if (actual === undefined || actual > maxPixels - reservedPixels) {
        rejected++;
        bitmap.close();
        entry.status = 'rejected';
        entries.delete(entry.reference);
      } else {
        reserve(actual);
        entry.pixels = actual;
        entry.bitmap = bitmap;
        entry.status = 'ready';
      }
    }
    pump();
  }

  function pump(candidates = queue) {
    // Oldest fitting request first. A large waiter need not block smaller work.
    for (const entry of candidates) {
      if (active === maxConcurrent) break;
      if (entry.pixels > maxPixels - reservedPixels) continue;
      queue.delete(entry);
      entry.status = 'decoding';
      active++;
      peakActive = Math.max(peakActive, active);
      reserve(entry.pixels);
      void run(entry);
    }
  }

  function retire(entry) {
    entries.delete(entry.reference);
    queue.delete(entry);
    if (entry.bitmap) {
      entry.bitmap.close();
      entry.bitmap = undefined;
      reservedPixels -= entry.pixels;
    }
    // Running work stays charged until settlement, even across scope changes.
    entry.status = 'stale';
  }

  function acquire(reference, estimate) {
    if (typeof reference !== 'string' || !reference.length) {
      throw new TypeError('Missing preview reference');
    }
    const pixels = area(estimate);
    if (pixels === undefined || pixels > maxPixels) {
      rejected++;
      return { status: 'rejected', release() {} };
    }

    // The first consumer supplies the estimate for this shared decode.
    let entry = entries.get(reference);
    if (!entry) {
      entry = { reference, pixels, consumers: 1, status: 'queued' };
      entries.set(reference, entry);
      queue.add(entry);
      // No capacity was freed, so older waiters still cannot fit.
      pump([entry]);
    } else {
      entry.consumers++;
    }

    let released = false;
    return {
      get status() { return released ? 'released' : entry.status; },
      get bitmap() { return released ? undefined : entry.bitmap; },
      release() {
        if (released) return;
        released = true;
        entry.consumers--;
        if (!entry.consumers && entries.get(reference) === entry) {
          const freedPixels = entry.status === 'ready';
          retire(entry);
          if (freedPixels) pump();
        }
      },
    };
  }

  function clear() {
    for (const entry of entries.values()) retire(entry);
    view = undefined;
  }

  function setScope(scope) {
    if (disposed) throw new Error('Scheduler disposed');
    const key = scopeKey(scope);
    if (currentKey === key) return view;
    clear();
    currentKey = key;
    const next = {
      acquire(reference, estimate) {
        if (disposed) throw new Error('Scheduler disposed');
        if (view !== next) throw new Error('Cannot acquire from a stale scope');
        return acquire(reference, estimate);
      },
    };
    view = next;
    return view;
  }

  function stats() {
    return {
      active, queued: queue.size, reservedPixels, peakActive, peakReservedPixels, rejected, failed,
    };
  }

  function dispose() {
    disposed = true;
    clear();
  }

  return { setScope, stats, dispose };
}
