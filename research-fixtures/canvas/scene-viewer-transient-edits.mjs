import {isDeepStrictEqual} from 'node:util';

const SURFACES = Object.freeze([
  'textEditor',
  'resizeGrip',
  'stylePopover',
  'activeTool',
  'navigationControl',
]);
const PROHIBITED_FOR_VIEWERS = new Set(SURFACES.slice(0, 4));
const MAX_FRAMES = 256;
const MAX_ID_LENGTH = 128;

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateIdentity(identity, name) {
  if (!isRecord(identity) || typeof identity.board !== 'string' ||
      identity.board.length === 0 || identity.board.length > MAX_ID_LENGTH ||
      !((typeof identity.load === 'string' && identity.load.length > 0 &&
         identity.load.length <= MAX_ID_LENGTH) || Number.isSafeInteger(identity.load))) {
    throw new TypeError(`${name} must contain a bounded board and load identity`);
  }
}

function sameIdentity(frame, current) {
  return frame.board === current.board && frame.load === current.load;
}

function validateFrame(frame, index, previousNumber) {
  if (!isRecord(frame)) throw new TypeError(`frame ${index} must be an object`);
  validateIdentity(frame, `frame ${index}`);
  if (!Number.isSafeInteger(frame.frame) || frame.frame < 0 || frame.frame <= previousNumber) {
    throw new TypeError(`frame numbers must be non-negative and strictly increasing at index ${index}`);
  }
  if (!['hydrating', 'ready', 'failed'].includes(frame.phase)) {
    throw new TypeError(`frame ${index} has an invalid phase`);
  }
  if (!['editor', 'viewer'].includes(frame.role)) {
    throw new TypeError(`frame ${index} has an invalid role`);
  }
  if (typeof frame.focused !== 'boolean' || typeof frame.observed !== 'boolean') {
    throw new TypeError(`frame ${index} must state focus and observation status`);
  }
  if (!frame.observed) {
    if (frame.surfaces !== null && frame.surfaces !== undefined) {
      throw new TypeError(`unobserved frame ${index} cannot contain surface values`);
    }
    return;
  }
  if (!isRecord(frame.surfaces) || Object.keys(frame.surfaces).length !== SURFACES.length ||
      SURFACES.some(surface => typeof frame.surfaces[surface] !== 'boolean') ||
      Object.keys(frame.surfaces).some(surface => !SURFACES.includes(surface))) {
    throw new TypeError(`observed frame ${index} must provide all known surface booleans`);
  }
}

/** Summarize bounded synthetic UI observations; this does not test backend authorization. */
export function auditViewerTransientEdits({current, frames, initialScene, finalScene}) {
  validateIdentity(current, 'current');
  if (!Array.isArray(frames)) throw new TypeError('frames must be an array');
  if (frames.length > MAX_FRAMES) throw new RangeError(`frames must contain at most ${MAX_FRAMES} observations`);

  let previousNumber = -1;
  for (let index = 0; index < frames.length; index += 1) {
    validateFrame(frames[index], index, previousNumber);
    previousNumber = frames[index].frame;
  }

  const accepted = frames.filter(frame => sameIdentity(frame, current));
  const missingFrames = accepted.filter(frame => !frame.observed).map(frame => frame.frame);
  const observed = accepted.filter(frame => frame.observed);
  const surfaces = Object.fromEntries(SURFACES.map(surface => {
    const visible = observed.filter(frame => frame.surfaces[surface]);
    const offending = visible.filter(frame => frame.role === 'viewer' && PROHIBITED_FOR_VIEWERS.has(surface));
    return [surface, {
      totalExposureFrames: visible.length,
      prohibitedExposureFrames: offending.length,
      firstOffendingFrame: offending[0]?.frame ?? null,
    }];
  }));

  const preview = structuredClone(accepted);
  return {
    current: structuredClone(current),
    frames: preview,
    observedFrames: observed.length,
    missingFrames,
    cleanFrames: observed.filter(frame => !SURFACES.some(surface => frame.surfaces[surface] &&
      frame.role === 'viewer' && PROHIBITED_FOR_VIEWERS.has(surface))).length,
    surfaces,
    offending: Object.values(surfaces).some(surface => surface.prohibitedExposureFrames > 0),
    sceneEquivalent: initialScene === undefined || finalScene === undefined
      ? null
      : isDeepStrictEqual(initialScene, finalScene),
  };
}
