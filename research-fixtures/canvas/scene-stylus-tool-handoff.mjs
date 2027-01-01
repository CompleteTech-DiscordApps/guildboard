// Synthetic fixture bounds only. Each observation can add at most one sample.
const MAX_EVENTS = 4096;
const MAX_COORDINATE = 1_000_000;
const EVENT_TYPES = new Set(['context', 'begin', 'move', 'tool', 'end', 'cancel', 'capture-lost', 'hover']);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = value => typeof value === 'string' && value.length > 0 && value.length <= 128;
const isCoordinate = value => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE;

function copySample(sample, index) {
  if (!isRecord(sample)) return null;
  const { x, y } = sample;
  if (!isCoordinate(x) || !isCoordinate(y)) return null;
  const point = { index, x, y };
  if (Object.hasOwn(sample, 'pressure')) {
    const { pressure } = sample;
    if (!Number.isFinite(pressure) || pressure < 0 || pressure > 1) return null;
    point.pressure = pressure;
  }
  return point;
}

/**
 * Replay ordered synthetic observations. Only a context observation supplies
 * canWrite. Each view or eligibility change has a higher trace-local generation.
 * Pointer observations repeat guildId, boardId and generation, with pointerType
 * ('pen' or incidental 'touch'), pointerId and a fresh contactId per begin
 * within that generation. IDs are strings of up to 128 characters.
 *
 * A begin supplies a tool and sample. A tool mark applies before its optional
 * sample. Moves supply one sample and an end may supply the last one. Indices
 * refer to the input array. Only a matching end returns a tentative contact,
 * with each nonempty tool interval as a separate path. Nothing edits a scene.
 * Trace rows show the active begin index and tool after each observation.
 * An unfinished draft is cancelled with a null endIndex at either input limit.
 */
export function previewStylusToolHandoff({ observations, maxEvents = MAX_EVENTS }) {
  if (!Array.isArray(observations)) throw new TypeError('observations must be an array');
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > MAX_EVENTS) {
    throw new RangeError('maxEvents must be an integer from 1 to 4096');
  }

  const tentative = [];
  const cancellations = [];
  const trace = [];
  const started = new Set();
  let context = null;
  let draft = null;

  function cancel(reason, endIndex) {
    if (draft) {
      cancellations.push({ ...draft.owner, endIndex, reason });
      draft = null;
    }
    return reason;
  }

  function changeContext({ guildId, boardId, generation, canWrite }, index) {
    if (!isId(guildId) || !isId(boardId) || typeof canWrite !== 'boolean' ||
        !Number.isSafeInteger(generation) || generation < 0) {
      throw new TypeError('invalid synthetic context');
    }
    if (context && generation < context.generation) return 'stale';
    if (generation === context?.generation) {
      if (guildId !== context.guildId || boardId !== context.boardId || canWrite !== context.canWrite) {
        throw new TypeError('conflicting observations for one context generation');
      }
      return 'unchanged';
    }
    const outcome = draft ? cancel(canWrite ? 'context-changed' : 'write-lost', index) : 'context';
    context = { guildId, boardId, generation, canWrite };
    started.clear();
    return outcome;
  }

  function observe(event, index) {
    const { type, guildId, boardId, generation, pointerType, pointerId, contactId } = event;
    if (type === 'context') return changeContext(event, index);
    if (!context || guildId !== context.guildId || boardId !== context.boardId ||
        generation !== context.generation) return 'stale';
    if (!context.canWrite) return 'ineligible';
    // A different pointer may touch the canvas concurrently. Conflicting
    // device labels on the owning pointer make its contact ambiguous.
    if (pointerType === 'touch' && pointerId !== draft?.owner.pointerId) return 'touch';
    if (pointerType !== 'pen' || !isId(pointerId) || !isId(contactId)) {
      return cancel('ambiguous-contact', index);
    }

    if (type === 'begin') {
      if (started.has(contactId) && draft?.owner.contactId !== contactId) return 'replayed-start';
      started.add(contactId);
      if (draft) return cancel('ambiguous-contact', index);
      const owner = { guildId, boardId, generation, pointerId, contactId, startIndex: index };
      draft = { owner, segments: [], interval: null };
    } else {
      if (!draft) return 'no-contact';
      if (pointerId !== draft.owner.pointerId) return 'not-owner';
      if (contactId !== draft.owner.contactId) {
        // A known earlier contact can release late. An unknown one leaves
        // ownership of this pointer uncertain until a fresh begin.
        return started.has(contactId) ? 'late' : cancel('ambiguous-contact', index);
      }
      if (type === 'capture-lost' || type === 'cancel' || type === 'hover') return cancel(type, index);
    }

    let outcome = 'sampled';
    if (type === 'begin' || type === 'tool') {
      const { tool } = event;
      if (tool !== 'pen' && tool !== 'eraser') return cancel('invalid-tool', index);
      if (tool !== draft.interval?.tool) {
        // Break continuity at the mark even if this interval gets no points.
        draft.interval = { tool, startIndex: index, samples: [] };
        outcome = type === 'begin' ? 'began' : 'switched';
      } else {
        outcome = 'unchanged';
      }
    } else if (event.tool !== undefined && event.tool !== draft.interval.tool) {
      return cancel('unmarked-tool-change', index);
    }

    if (type === 'begin' || type === 'move' || event.sample !== undefined) {
      const sample = copySample(event.sample, index);
      if (!sample) return cancel('invalid-sample', index);
      const { interval } = draft;
      if (interval.samples.length === 0) draft.segments.push(interval);
      interval.samples.push(sample);
    }
    if (type === 'end') {
      tentative.push({ ...draft.owner, endIndex: index, segments: draft.segments });
      draft = null;
      return 'ended';
    }
    return outcome;
  }

  const exhausted = observations.length > maxEvents;
  const count = Math.min(observations.length, maxEvents);
  for (let index = 0; index < count; index++) {
    const event = observations[index];
    if (!isRecord(event) || !EVENT_TYPES.has(event.type)) throw new TypeError('invalid observation');
    const outcome = observe(event, index);
    trace.push({
      index, type: event.type, outcome,
      activeStart: draft?.owner.startIndex ?? null,
      activeTool: draft?.interval.tool ?? null,
    });
  }
  // No extra trace row or synthetic end at the input boundary.
  if (draft) cancel(exhausted ? 'exhausted' : 'missing-end', null);
  return { tentative, cancellations, trace, exhausted };
}
