const bucketKey = (guildRef, userRef) => JSON.stringify([guildRef, userRef]);
const copy = (value) => (value === undefined ? undefined : structuredClone(value));

/** A serialized in-memory SharedBucketPort with controlled commit ambiguity. */
export function createBucketCommitUncertaintyPort(initialEntries = []) {
  const states = new Map(initialEntries.map(([key, state]) => [key, copy(state)]));
  const tails = new Map();
  const events = [];
  let nextFailure;

  return {
    events,
    seed(guildRef, userRef, state) {
      states.set(bucketKey(guildRef, userRef), copy(state));
    },
    readState(guildRef, userRef) {
      return copy(states.get(bucketKey(guildRef, userRef)));
    },
    failNext(phase, { pause = false } = {}) {
      if (!["before-update", "after-proposal", "after-persist"].includes(phase)) {
        throw new TypeError("unsupported failure phase");
      }
      if (nextFailure) throw new Error("a failure is already queued");
      let signalPaused;
      let resume;
      const paused = pause
        ? new Promise((resolve) => {
            signalPaused = resolve;
          })
        : undefined;
      const resumed = pause
        ? new Promise((resolve) => {
            resume = resolve;
          })
        : undefined;
      nextFailure = { phase, paused, signalPaused, resumed, resume };
      return { paused, release: () => resume?.() };
    },
    transact(guildRef, userRef, update) {
      const key = bucketKey(guildRef, userRef);
      const prior = tails.get(key) ?? Promise.resolve();
      events.push({ type: "enqueued", key });
      const run = prior.then(async () => {
        const failure = nextFailure;
        nextFailure = undefined;
        events.push({ type: "started", key });
        if (failure?.phase === "before-update") {
          events.push({ type: "failed-before-update", key });
          throw new Error("injected failure before update");
        }

        const proposal = update(copy(states.get(key)));
        events.push({ type: "proposed", key, result: copy(proposal) });
        if (failure?.phase === "after-proposal") {
          events.push({ type: "failed-after-proposal", key });
          throw new Error("injected failure after proposal");
        }

        if (proposal.state !== undefined) states.set(key, copy(proposal.state));
        events.push({ type: "persisted", key, state: copy(states.get(key)) });
        if (failure?.phase === "after-persist") {
          failure.signalPaused?.();
          await failure.resumed;
          events.push({ type: "failed-after-persist", key });
          throw new Error("injected failure after persistence");
        }
        return proposal.decision;
      });
      tails.set(key, run.then(() => undefined, () => undefined));
      return run;
    },
  };
}
