import { evaluateSyntheticProbeWindowV1 } from "./t11-synthetic-probe-window.mjs";

const MINUTE_MS = 60_000;
const WINDOW_MINUTES = 30 * 24 * 60;
const ALLOWANCE_DENOMINATOR = 200;

// Analyze each scheduled minute as the end of a trailing window. The first
// windows are intentionally partial until a complete 30 days have elapsed.
export function evaluateSyntheticProbeRollingBudgetV1(window, observations) {
  const validated = evaluateSyntheticProbeWindowV1(window, observations);
  if (!validated) return;

  const schedule = [];
  for (let index = 0; index < window.schedule.length; index++)
    schedule.push(window.schedule[index]);
  schedule.sort((a, b) => a - b);
  const outcomes = new Map();
  for (let index = 0; index < observations.length; index++) {
    const observation = observations[index];
    outcomes.set(observation.minute, observation.outcome);
  }

  const results = [];
  let good = 0;
  let failed = 0;
  let missing = 0;
  for (let index = 0; index < schedule.length; index++) {
    const minute = schedule[index];
    const outcome = outcomes.get(minute);
    if (outcome === "good") good++;
    else if (outcome === "failed") failed++;
    else missing++;

    const first = Math.max(0, index - WINDOW_MINUTES + 1);
    if (first > 0) {
      const expired = outcomes.get(schedule[first - 1]);
      if (expired === "good") good--;
      else if (expired === "failed") failed--;
      else missing--;
    }

    const denominator = index - first + 1;
    const badMinutes = failed + missing;
    const allowedBadMinutes = Math.floor(denominator / ALLOWANCE_DENOMINATOR);
    const coverageComplete = denominator === WINDOW_MINUTES && missing === 0;
    const withinBudget = badMinutes <= allowedBadMinutes;
    results.push(
      Object.freeze({
        start: schedule[first],
        end: minute + MINUTE_MS,
        good,
        failed,
        missing,
        denominator,
        badMinutes,
        allowedBadMinutes,
        remainingBadMinutes: allowedBadMinutes - badMinutes,
        withinBudget,
        coverageComplete,
        objectiveMet: coverageComplete && withinBudget,
      }),
    );
  }
  return Object.freeze(results);
}
