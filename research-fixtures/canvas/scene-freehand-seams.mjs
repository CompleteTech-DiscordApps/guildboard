function cloneSample(sample) {
  const result = {index: sample.index, x: sample.x, y: sample.y};
  if (Object.hasOwn(sample, 'pressure')) result.pressure = sample.pressure;
  return result;
}

function sameSample(left, right) {
  return left.index === right.index && left.x === right.x && left.y === right.y &&
    Object.hasOwn(left, 'pressure') === Object.hasOwn(right, 'pressure') &&
    (!Object.hasOwn(left, 'pressure') || left.pressure === right.pressure);
}

function validateSample(sample) {
  if (!sample || typeof sample !== 'object' || Array.isArray(sample) ||
      !Number.isSafeInteger(sample.index) || sample.index < 0 ||
      !Number.isFinite(sample.x) || !Number.isFinite(sample.y) ||
      (Object.hasOwn(sample, 'pressure') &&
        (!Number.isFinite(sample.pressure) || sample.pressure < 0 || sample.pressure > 1))) {
    throw new TypeError('sample must have a non-negative index, finite position, and optional pressure in [0, 1]');
  }
}

/** A bounded, callback-batch-independent draft accumulator for one stroke. */
export class FreehandStrokeAccumulator {
  constructor({maxSamples = 4096} = {}) {
    if (!Number.isSafeInteger(maxSamples) || maxSamples < 1) {
      throw new RangeError('maxSamples must be a positive safe integer');
    }
    this.maxSamples = maxSamples;
    this.strokeId = undefined;
    this.samples = new Map();
    this.state = 'idle';
    this.reason = undefined;
  }

  start(strokeId) {
    if (typeof strokeId !== 'string' || strokeId.length === 0) {
      throw new TypeError('strokeId must be a non-empty string');
    }
    const previous = this.state === 'collecting' ? this.#draft('incomplete', 'replaced') : undefined;
    this.strokeId = strokeId;
    this.samples = new Map();
    this.state = 'collecting';
    this.reason = undefined;
    return previous;
  }

  appendBatch(strokeId, batch) {
    if (strokeId !== this.strokeId) return this.#draft('incomplete', 'stroke-mismatch', strokeId);
    if (this.state !== 'collecting') return this.#draft('incomplete', this.reason ?? 'not-collecting');
    if (!Array.isArray(batch)) throw new TypeError('batch must be an array');
    for (const sample of batch) {
      validateSample(sample);
      if (sample.index >= this.maxSamples) {
        this.state = 'incomplete';
        this.reason = 'capacity';
        return this.#draft('incomplete', this.reason);
      }
    }

    const incoming = new Map();
    for (const sample of batch) {
      const priorInBatch = incoming.get(sample.index);
      const prior = this.samples.get(sample.index);
      if ((priorInBatch && !sameSample(priorInBatch, sample)) || (prior && !sameSample(prior, sample))) {
        this.state = 'incomplete';
        this.reason = 'conflicting-repeat';
        return this.#draft('incomplete', this.reason);
      }
      incoming.set(sample.index, sample);
    }

    const additions = [...incoming].filter(([index]) => !this.samples.has(index));
    if (this.samples.size + additions.length > this.maxSamples) {
      this.state = 'incomplete';
      this.reason = 'capacity';
      return this.#draft('incomplete', this.reason);
    }
    for (const [index, sample] of additions) this.samples.set(index, cloneSample(sample));
    return this.#draft('collecting');
  }

  finish(strokeId, finalIndex) {
    if (strokeId !== this.strokeId) return this.#draft('incomplete', 'stroke-mismatch', strokeId);
    if (this.state !== 'collecting') return this.#draft('incomplete', this.reason ?? 'not-collecting');
    if (!Number.isSafeInteger(finalIndex) || finalIndex < 0) {
      throw new RangeError('finalIndex must be a non-negative safe integer');
    }
    if (finalIndex >= this.maxSamples) {
      this.state = 'incomplete';
      this.reason = 'capacity';
      return this.#draft('incomplete', this.reason);
    }
    const missing = [];
    for (let index = 0; index <= finalIndex; index++) {
      if (!this.samples.has(index)) missing.push(index);
    }
    if (missing.length) {
      this.state = 'incomplete';
      this.reason = 'missing-samples';
      return {...this.#draft('incomplete', this.reason), missing};
    }
    if (this.samples.size !== finalIndex + 1) {
      this.state = 'incomplete';
      this.reason = 'samples-after-final';
      return this.#draft('incomplete', this.reason);
    }
    this.state = 'complete';
    return this.#draft('complete');
  }

  cancel(strokeId) {
    if (strokeId !== this.strokeId) return this.#draft('incomplete', 'stroke-mismatch', strokeId);
    if (this.state === 'collecting') {
      this.state = 'incomplete';
      this.reason = 'pointer-cancelled';
    }
    return this.#draft('incomplete', this.reason ?? 'pointer-cancelled');
  }

  #draft(status, reason, strokeId = this.strokeId) {
    const samples = strokeId === this.strokeId
      ? [...this.samples.values()].sort((a, b) => a.index - b.index).map(cloneSample)
      : [];
    return {status, strokeId, ...(reason ? {reason} : {}), samples};
  }
}
