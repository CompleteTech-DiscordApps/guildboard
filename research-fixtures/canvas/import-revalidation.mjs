import { projectImportReview } from './import-review.mjs';

const reviewRecords = new WeakMap();
const cancelledReviews = new WeakSet();

function stableValue(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const result = {};
    for (const key of Object.keys(value).sort()) result[key] = stableValue(value[key]);
    return result;
  }
  throw new TypeError('Destination context must be finite JSON data');
}

function freezeProjection(projection) {
  const entries = projection.entries.map((entry) => Object.freeze({ ...entry }));
  const summary = Object.freeze({
    ...projection.summary,
    repeatedReferences: Object.freeze(
      projection.summary.repeatedReferences.map((reference) => Object.freeze({ ...reference })),
    ),
    unresolvedAssets: Object.freeze([...projection.summary.unresolvedAssets]),
  });
  return Object.freeze({ ok: true, entries: Object.freeze(entries), summary });
}

function project(serialized, inputs) {
  try {
    const destination = JSON.stringify(stableValue(inputs.destinationContext));
    const projection = projectImportReview(serialized, inputs);
    return { destination, projection };
  } catch {
    return { error: { ok: false, code: 'INVALID_REVIEW_INPUT' } };
  }
}

function sameProjection(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Model the inspect/confirm boundary for the inert canvas review fixture.
 * Every confirmation reprojects with caller-supplied current inputs. It never
 * fetches, publishes, authorizes, or performs an import.
 */
export function createImportRevalidation() {
  let generation = 0;
  let activeReview;

  return Object.freeze({
    async inspect(serialized, readInputs) {
      const request = ++generation;
      activeReview = undefined;
      let inputs;
      try {
        inputs = await readInputs();
      } catch {
        return { ok: false, code: 'INVALID_REVIEW_INPUT' };
      }
      if (request !== generation) return { ok: false, code: 'STALE_REVIEW' };

      const projected = project(serialized, inputs ?? {});
      if (projected.error) return projected.error;
      if (!projected.projection.ok) return projected.projection;

      const outcome = freezeProjection(projected.projection);
      reviewRecords.set(outcome, {
        serialized,
        destination: projected.destination,
        projection: outcome,
        generation: request,
      });
      activeReview = outcome;
      return outcome;
    },

    async confirm(outcome, readInputs) {
      const record = reviewRecords.get(outcome);
      if (!record) return { ok: false, code: 'INVALID_REVIEW' };
      if (cancelledReviews.has(outcome)) return { ok: false, code: 'REVIEW_CANCELLED' };
      if (activeReview !== outcome || record.generation !== generation) {
        return { ok: false, code: 'STALE_REVIEW' };
      }

      let inputs;
      try {
        inputs = await readInputs();
      } catch {
        return { ok: false, code: 'REVIEW_REQUIRED' };
      }
      if (activeReview !== outcome || record.generation !== generation) {
        return { ok: false, code: 'STALE_REVIEW' };
      }

      const source = inputs?.serialized ?? record.serialized;
      const projected = project(source, inputs ?? {});
      if (
        projected.error ||
        !projected.projection.ok ||
        projected.destination !== record.destination ||
        !sameProjection(projected.projection, record.projection)
      ) {
        return { ok: false, code: 'REVIEW_REQUIRED' };
      }
      return { ok: true, outcome };
    },

    cancel(outcome) {
      if (!reviewRecords.has(outcome) || activeReview !== outcome) {
        return { ok: false, code: 'INVALID_REVIEW' };
      }
      generation++;
      activeReview = undefined;
      cancelledReviews.add(outcome);
      return { ok: false, code: 'REVIEW_CANCELLED' };
    },
  });
}
