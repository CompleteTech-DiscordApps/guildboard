const RESOURCE_CLASSES = Object.freeze(["worker", "connection", "temporary-resource"]);
const PHASE_ORDER = Object.freeze(["worker", "connection", "temporary-resource"]);

function validClock(clock) {
  return (
    typeof clock === "object" &&
    clock !== null &&
    typeof clock.monotonicMs === "function" &&
    typeof clock.setTimeout === "function" &&
    typeof clock.clearTimeout === "function"
  );
}

function validBudget(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function raceWithinBudget(clock, work, remainingMs) {
  let handle;
  const timeout = new Promise((resolve) => {
    handle = clock.setTimeout(() => resolve({ timedOut: true }), remainingMs);
  });
  return Promise.race([
    Promise.resolve(work).then(
      (value) => ({ timedOut: false, value }),
      (error) => ({ timedOut: false, error, failed: true }),
    ),
    timeout,
  ]).finally(() => clock.clearTimeout(handle));
}

/** Create an isolated, test-only registry for one fixture run. */
export function createResourceDrain({ clock, budgetMs }) {
  if (!validClock(clock) || !validBudget(budgetMs)) {
    throw new TypeError("Invalid resource drain configuration");
  }

  const records = [];
  let accepting = true;
  let drainPromise;

  function acquire(resourceClass, { stop, close, verify }) {
    if (!accepting) return false;
    if (!RESOURCE_CLASSES.includes(resourceClass)) {
      throw new TypeError("Invalid resource class");
    }
    const teardown = resourceClass === "worker" ? stop : close;
    if (typeof teardown !== "function" || typeof verify !== "function") {
      throw new TypeError("Resource callbacks are required");
    }
    records.push({ resourceClass, teardown, verify, outcome: "acquired" });
    return true;
  }

  function cancel() {
    accepting = false;
  }

  async function performDrain() {
    accepting = false;
    const startedAt = clock.monotonicMs();
    const deadline = startedAt + budgetMs;
    let timedOut = false;

    for (const resourceClass of PHASE_ORDER) {
      const phaseRecords = records.filter((record) => record.resourceClass === resourceClass).reverse();
      for (const record of phaseRecords) {
        const remainingMs = deadline - clock.monotonicMs();
        if (remainingMs <= 0) {
          timedOut = true;
          record.outcome = "timed-out";
          continue;
        }

        let stopped;
        try {
          stopped = await raceWithinBudget(clock, record.teardown(), remainingMs);
        } catch {
          record.outcome = "failed";
          continue;
        }
        if (stopped.timedOut) {
          timedOut = true;
          record.outcome = "timed-out";
          continue;
        }
        if (stopped.failed) {
          record.outcome = "failed";
          continue;
        }

        const verifyRemaining = deadline - clock.monotonicMs();
        if (verifyRemaining <= 0) {
          timedOut = true;
          record.outcome = "timed-out";
          continue;
        }
        let verified;
        try {
          verified = await raceWithinBudget(clock, record.verify(), verifyRemaining);
        } catch {
          record.outcome = "failed";
          continue;
        }
        if (verified.timedOut) {
          timedOut = true;
          record.outcome = "timed-out";
        } else if (verified.failed) {
          record.outcome = "failed";
        } else if (verified.value === true) {
          record.outcome = "verified";
        } else {
          record.outcome = "unverified";
        }
      }
    }

    const counts = Object.fromEntries(
      RESOURCE_CLASSES.map((resourceClass) => [
        resourceClass,
        Object.freeze({
          acquired: records.filter((record) => record.resourceClass === resourceClass).length,
          verified: records.filter(
            (record) => record.resourceClass === resourceClass && record.outcome === "verified",
          ).length,
          quarantined: records.filter(
            (record) => record.resourceClass === resourceClass && record.outcome !== "verified",
          ).length,
        }),
      ]),
    );
    const quarantine = records
      .filter((record) => record.outcome !== "verified")
      .map((record) => Object.freeze({ resourceClass: record.resourceClass, outcome: record.outcome }));
    return Object.freeze({
      outcome: quarantine.length === 0 ? "drained" : timedOut ? "timed-out" : "quarantined",
      counts: Object.freeze(counts),
      quarantine: Object.freeze(quarantine),
    });
  }

  function drain() {
    cancel();
    drainPromise ??= performDrain();
    return drainPromise;
  }

  return Object.freeze({ acquire, cancel, drain, isAccepting: () => accepting });
}
