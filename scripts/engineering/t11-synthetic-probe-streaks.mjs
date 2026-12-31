import { types } from "node:util";
import { evaluateSyntheticProbeWindowV1 } from "./t11-synthetic-probe-window.mjs";

const MINUTE_MS = 60_000;
const MAX_WINDOWS = 10_000;
const ownData = (object, key) => {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, "value") ? descriptor.value : undefined;
};
const isRecord = (value) => value !== null && typeof value === "object" && !types.isProxy(value);

// Each input is { series, window, observations }. Invalid inputs or overlapping
// scheduled minutes return no partial result. Results retain summaries only.
export function evaluateSyntheticProbeStreaksV1(inputs) {
  if (types.isProxy(inputs) || !Array.isArray(inputs) || inputs.length > MAX_WINDOWS) return;

  const windows = [];
  const minutesBySeries = new Map();
  let totalMinutes = 0;

  for (let index = 0; index < inputs.length; index++) {
    const input = ownData(inputs, index);
    if (!isRecord(input)) return;
    const series = ownData(input, "series");
    const window = ownData(input, "window");
    const observations = ownData(input, "observations");
    if (typeof series !== "string" || series.length === 0 || series.length > 128) return;

    // Delegate all schedule and observation validation and accounting to V1.
    const accounting = evaluateSyntheticProbeWindowV1(window, observations);
    if (!accounting) return;
    totalMinutes += accounting.denominator;
    if (totalMinutes > 1_000_000) return;

    const schedule = ownData(window, "schedule");
    const observationsByMinute = new Map();
    for (let observationIndex = 0; observationIndex < observations.length; observationIndex++) {
      const observation = ownData(observations, observationIndex);
      observationsByMinute.set(ownData(observation, "minute"), ownData(observation, "outcome"));
    }

    if (schedule.length > 0) {
      let seriesMinutes = minutesBySeries.get(series);
      if (!seriesMinutes) {
        seriesMinutes = new Map();
        minutesBySeries.set(series, seriesMinutes);
      }
      for (let scheduleIndex = 0; scheduleIndex < schedule.length; scheduleIndex++) {
        const minute = ownData(schedule, scheduleIndex);
        if (seriesMinutes.has(minute)) return;
        seriesMinutes.set(minute, observationsByMinute.get(minute) ?? "missing");
      }
    }
    windows.push(Object.freeze({ series, ...accounting }));
  }

  const seriesResults = [];
  let firstTriggerMinute;
  for (const [series, statuses] of minutesBySeries) {
    const ordered = [...statuses].sort(([left], [right]) => left - right);
    let streakStart;
    let streakEnd;
    let streakLength = 0;
    let seriesFirstTrigger;
    let previousMinute;
    for (const [minute, outcome] of ordered) {
      if (previousMinute !== undefined && minute !== previousMinute + MINUTE_MS) {
        streakStart = undefined;
        streakEnd = undefined;
        streakLength = 0;
      }
      if (outcome === "good") {
        streakStart = undefined;
        streakEnd = undefined;
        streakLength = 0;
      } else {
        if (streakLength === 0) streakStart = minute;
        streakLength++;
        streakEnd = minute;
        if (streakLength === 3 && seriesFirstTrigger === undefined) seriesFirstTrigger = minute;
      }
      previousMinute = minute;
    }
    if (
      seriesFirstTrigger !== undefined &&
      (firstTriggerMinute === undefined || seriesFirstTrigger < firstTriggerMinute)
    )
      firstTriggerMinute = seriesFirstTrigger;
    seriesResults.push(
      Object.freeze({
        series,
        firstTriggerMinute: seriesFirstTrigger,
        trailingStreak: Object.freeze({
          startMinute: streakLength === 0 ? undefined : streakStart,
          endMinute: streakLength === 0 ? undefined : streakEnd,
          length: streakLength,
        }),
      }),
    );
  }

  return Object.freeze({
    scope: "synthetic",
    windows: Object.freeze(windows),
    firstTriggerMinute,
    series: Object.freeze(seriesResults),
  });
}
