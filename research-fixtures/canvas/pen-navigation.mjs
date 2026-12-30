// Deterministic normalized pointer trace; it makes no browser or device support claim.
const POINTER_TYPES = new Set([
  'pointerdown', 'pointermove', 'pointerup', 'pointercancel',
  'gotpointercapture', 'lostpointercapture',
]);
const DEVICE_KINDS = new Set(['pen', 'touch', 'mouse', 'eraser']);
const DEFAULT_INCIDENTAL_KINDS = ['touch', 'mouse', 'eraser'];

function validateOptions({incidentalKinds, maxEntries, maxSamples}) {
  if (!Array.isArray(incidentalKinds) || incidentalKinds.some(kind => !DEVICE_KINDS.has(kind))) {
    throw new TypeError('incidentalKinds must contain supported device kinds');
  }
  if (!Number.isInteger(maxEntries) || maxEntries < 1 || !Number.isInteger(maxSamples) || maxSamples < 1) {
    throw new RangeError('trace and sample bounds must be positive integers');
  }
}

function normalize(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
    throw new TypeError('event must be a typed object');
  }
  if (event.type === 'blur' || event.type === 'focus') return {type: event.type};
  if (!POINTER_TYPES.has(event.type)) throw new TypeError('unsupported event type');
  if (!Number.isSafeInteger(event.id) || event.id < 0 || !DEVICE_KINDS.has(event.kind)) {
    throw new TypeError('pointer events need a nonnegative safe id and supported device kind');
  }
  const pressure = event.pressure === undefined ? null : event.pressure;
  if (pressure !== null && (typeof pressure !== 'number' || !Number.isFinite(pressure) || pressure < 0 || pressure > 1)) {
    throw new TypeError('pressure must be absent or between zero and one');
  }
  return {type: event.type, id: event.id, kind: event.kind, pressure};
}

export function createPenNavigationTrace({
  incidentalKinds = DEFAULT_INCIDENTAL_KINDS,
  maxEntries = 500,
  maxSamples = 200,
} = {}) {
  validateOptions({incidentalKinds, maxEntries, maxSamples});
  const incidental = new Set(incidentalKinds);
  const entries = [];
  const contacts = [];
  const strokes = [];
  const activeById = new Map();
  let activeStroke = null;
  let focused = true;
  let overflow = false;

  function append(entry) {
    if (entries.length >= maxEntries) {
      overflow = true;
      return false;
    }
    entries.push(structuredClone(entry));
    return true;
  }

  function sample(stroke, value) {
    if (stroke.samples.length >= maxSamples) {
      overflow = true;
      return;
    }
    stroke.samples.push(value);
  }

  function finish(active, status, reason) {
    active.stroke.status = status;
    active.stroke.endReason = reason;
    active.contact.status = status;
    activeById.delete(active.contact.id);
    if (activeStroke === active) activeStroke = null;
    append({type: 'stroke-end', strokeIndex: strokes.indexOf(active.stroke), status, reason});
  }

  function consume(raw) {
    const event = normalize(raw);
    if (event.type === 'blur') {
      focused = false;
      for (const active of [...activeById.values()]) {
        if (active.stroke) finish(active, 'cancelled', 'focus-lost');
        else { active.contact.status = 'cancelled'; activeById.delete(active.contact.id); }
      }
      append({type: 'focus', focused});
      return;
    }
    if (event.type === 'focus') {
      focused = true;
      append({type: 'focus', focused});
      return;
    }
    const current = activeById.get(event.id);
    if (current && current.contact.kind !== event.kind) throw new TypeError('pointer kind changed during contact');

    if (event.type === 'pointerdown') {
      if (current) throw new TypeError('pointer id is already active');
      if (contacts.length >= maxEntries) {
        overflow = true;
        return;
      }
      const role = !focused ? 'ignored' : (incidental.has(event.kind) || activeStroke ? 'incidental' : 'stroke');
      const contact = {id: event.id, kind: event.kind, role, captured: false, status: 'active'};
      contacts.push(contact);
      const active = {contact, stroke: null};
      if (role === 'stroke') {
        const stroke = {id: event.id, kind: event.kind, status: 'active', endReason: null, samples: []};
        strokes.push(stroke);
        active.stroke = stroke;
        activeStroke = active;
        sample(stroke, {id: event.id, pressure: event.pressure});
      }
      activeById.set(event.id, active);
      append({type: 'pointerdown', id: event.id, kind: event.kind, role, pressure: event.pressure});
      return;
    }

    if (!current) {
      append({type: event.type, id: event.id, kind: event.kind, ignored: true, focused});
      return;
    }
    if (event.type === 'gotpointercapture') {
      current.contact.captured = true;
      append({type: event.type, id: event.id, kind: event.kind});
    } else if (event.type === 'lostpointercapture') {
      current.contact.captured = false;
      append({type: event.type, id: event.id, kind: event.kind});
      if (current.stroke) finish(current, 'cancelled', 'capture-lost');
    } else if (event.type === 'pointermove') {
      if (current.stroke) sample(current.stroke, {id: event.id, pressure: event.pressure});
      append({type: event.type, id: event.id, kind: event.kind, role: current.contact.role, pressure: event.pressure});
    } else if (event.type === 'pointercancel') {
      append({type: event.type, id: event.id, kind: event.kind, role: current.contact.role});
      if (current.stroke) finish(current, 'cancelled', 'pointer-cancelled');
      else { current.contact.status = 'cancelled'; activeById.delete(event.id); }
    } else if (event.type === 'pointerup') {
      if (current.stroke) sample(current.stroke, {id: event.id, pressure: event.pressure});
      append({type: event.type, id: event.id, kind: event.kind, role: current.contact.role, pressure: event.pressure});
      if (current.stroke) finish(current, 'completed', 'pointer-up');
      else { current.contact.status = 'completed'; activeById.delete(event.id); }
    }
  }

  return {
    consume,
    read() {
      return structuredClone({entries, contacts, strokes, focused, overflow});
    },
  };
}
