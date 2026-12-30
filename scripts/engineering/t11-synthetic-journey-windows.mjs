import { types } from "node:util";

const WINDOW_MS = 5 * 60_000;
const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);
const ownData = (object, key) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
};

// Evaluate synthetic, already-closed five-minute summaries. This fixture does not
// decide journey eligibility or connect to a producer, recorder, or paging route.
export function evaluateSyntheticJourneyWindowsV1(windows) {
  if (types.isProxy(windows) || !Array.isArray(windows)) return;

  const stateByKey = new Map();
  let previousStart = -1;
  for (let index = 0; index < windows.length; index++) {
    const summary = ownData(windows, index);
    if (!isRecord(summary)) return;
    const profile = ownData(summary, "profile");
    const journey = ownData(summary, "journey");
    const start = ownData(summary, "start");
    const eligible = ownData(summary, "eligible");
    const bad = ownData(summary, "bad");
    const complete = ownData(summary, "complete");
    if (
      typeof profile !== "string" ||
      profile.length === 0 ||
      (journey !== "board_open" && journey !== "edit") ||
      !Number.isSafeInteger(start) ||
      start < 0 ||
      start % WINDOW_MS !== 0 ||
      start < previousStart ||
      !Number.isSafeInteger(eligible) ||
      eligible < 0 ||
      !Number.isSafeInteger(bad) ||
      bad < 0 ||
      bad > eligible ||
      typeof complete !== "boolean"
    ) {
      return;
    }
    previousStart = start;

    const key = JSON.stringify([profile, journey]);
    let state = stateByKey.get(key);
    if (!state) {
      state = { profile, journey, lastStart: undefined, rateStreak: 0, coverageStreak: 0 };
      stateByKey.set(key, state);
    }
    if (state.lastStart === start) return;
    const consecutive = state.lastStart !== undefined && start - state.lastStart === WINDOW_MS;
    if (!consecutive) {
      state.rateStreak = 0;
      state.coverageStreak = 0;
    }
    state.lastStart = start;

    if (complete) {
      state.coverageStreak = 0;
      const sufficient = eligible >= 20;
      const overBadRate = sufficient && BigInt(bad) * 100n > BigInt(eligible) * 5n;
      state.rateStreak = overBadRate ? state.rateStreak + 1 : 0;
    } else {
      state.rateStreak = 0;
      state.coverageStreak++;
    }
  }

  const series = [...stateByKey.values()].map(({ profile, journey, rateStreak, coverageStreak }) =>
    Object.freeze({
      profile,
      journey,
      rateStreak,
      coverageStreak,
      ratePage: rateStreak >= 2,
      coverageIncident: coverageStreak >= 2,
    }),
  );
  return Object.freeze({ scope: "synthetic", series: Object.freeze(series) });
}
