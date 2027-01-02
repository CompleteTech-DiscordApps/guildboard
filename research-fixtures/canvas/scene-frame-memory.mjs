const MAX_SAFE = Number.MAX_SAFE_INTEGER;

function safeAdd(left, right, label) {
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || right > MAX_SAFE - left) {
    throw new RangeError(`${label} exceeds safe integer precision`);
  }
  return left + right;
}

function allocationBytes(event, frameNumber) {
  const { handle, width, height, bytesPerPixel = 4 } = event;
  if (event.kind !== undefined && (typeof event.kind !== 'string' || event.kind.length === 0)) {
    throw new TypeError(`frame ${frameNumber} allocation kind must be a nonempty string`);
  }
  if (typeof handle !== 'string' || handle.length === 0) {
    throw new TypeError(`frame ${frameNumber} allocation requires a handle`);
  }
  if (!Number.isSafeInteger(width) || width <= 0 ||
      !Number.isSafeInteger(height) || height <= 0 ||
      !Number.isSafeInteger(bytesPerPixel) || bytesPerPixel <= 0) {
    throw new TypeError(`frame ${frameNumber} allocation has invalid dimensions or pixel size`);
  }
  if (height > Math.floor(MAX_SAFE / width)) {
    throw new RangeError(`frame ${frameNumber} pixel count exceeds safe integer precision`);
  }
  const pixels = width * height;
  if (bytesPerPixel > Math.floor(MAX_SAFE / pixels)) {
    throw new RangeError(`frame ${frameNumber} allocation exceeds safe integer precision`);
  }
  return pixels * bytesPerPixel;
}

function eventHandle(event, frameNumber) {
  if (typeof event.handle !== 'string' || event.handle.length === 0) {
    throw new TypeError(`frame ${frameNumber} ${event.type} requires a handle`);
  }
  return event.handle;
}

/**
 * Measures synthetic bitmap allocations in an ordered viewer render trace.
 * Frames contain events: allocate {handle,width,height,bytesPerPixel?,kind?},
 * retain {handle}, release {handle}, and draw {handle}. A draw observes an
 * existing allocation but does not create another copy or reference. Explicit
 * retain/release events model shared ownership; storage is live until the final
 * reference is released. An interrupted frame keeps its recorded live state.
 * This is a fixture accounting model, not browser, GPU or production telemetry.
 */
export function measureSceneFrameMemory(frames) {
  if (!Array.isArray(frames)) throw new TypeError('frames must be an array');

  const live = new Map();
  const usedFrameNumbers = new Set();
  let currentBytes = 0;
  let cumulativeAllocationBytes = 0;
  let peakBytes = 0;
  let peakFrame = null;
  let peakAllocations = [];
  const interruptedFrames = [];

  function snapshot() {
    return [...live.entries()]
      .map(([handle, entry]) => ({handle, kind: entry.kind, bytes: entry.bytes, references: entry.references}))
      .sort((left, right) => left.handle.localeCompare(right.handle));
  }

  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index];
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) {
      throw new TypeError(`frame ${index} must be an object`);
    }
    const frameNumber = frame.number ?? index;
    if (!Number.isSafeInteger(frameNumber) || frameNumber < 0 || usedFrameNumbers.has(frameNumber)) {
      throw new TypeError(`frame ${index} has an invalid or reused frame number`);
    }
    usedFrameNumbers.add(frameNumber);
    if (!Array.isArray(frame.events)) throw new TypeError(`frame ${frameNumber} events must be an array`);
    if (frame.interrupted !== undefined && typeof frame.interrupted !== 'boolean') {
      throw new TypeError(`frame ${frameNumber} interrupted must be boolean`);
    }

    for (const event of frame.events) {
      if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.type !== 'string') {
        throw new TypeError(`frame ${frameNumber} has an invalid event`);
      }

      if (event.type === 'allocate') {
        const handle = eventHandle(event, frameNumber);
        if (live.has(handle)) throw new Error(`frame ${frameNumber} reuses live handle ${handle}`);
        const bytes = allocationBytes(event, frameNumber);
        currentBytes = safeAdd(currentBytes, bytes, `frame ${frameNumber} live bytes`);
        cumulativeAllocationBytes = safeAdd(
          cumulativeAllocationBytes, bytes, 'cumulative allocation traffic',
        );
        live.set(handle, {kind: event.kind ?? 'surface', bytes, references: 1});
      } else if (event.type === 'retain' || event.type === 'release' || event.type === 'draw') {
        const handle = eventHandle(event, frameNumber);
        const allocation = live.get(handle);
        if (!allocation) throw new Error(`frame ${frameNumber} ${event.type} uses non-live handle ${handle}`);
        if (event.type === 'retain') {
          allocation.references = safeAdd(allocation.references, 1, 'allocation reference count');
        } else if (event.type === 'release') {
          allocation.references--;
          if (allocation.references === 0) {
            live.delete(handle);
            currentBytes -= allocation.bytes;
          }
        }
      } else {
        throw new TypeError(`frame ${frameNumber} has unknown event type ${event.type}`);
      }

      if (currentBytes > peakBytes) {
        peakBytes = currentBytes;
        peakFrame = frameNumber;
        peakAllocations = snapshot();
      }
    }
    if (frame.interrupted) interruptedFrames.push(frameNumber);
  }

  const outstandingAllocations = snapshot();
  return {
    peakBytes,
    peakFrame,
    peakAllocations,
    outstandingBytes: currentBytes,
    outstandingAllocations,
    cumulativeAllocationBytes,
    interruptedFrames,
  };
}
