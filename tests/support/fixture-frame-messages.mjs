const DEFAULT_PARENT_ORIGIN = "https://parent.fixture.test";
const DEFAULT_CHILD_ORIGIN = "https://child.fixture.test";
const DEFAULT_MAX_QUEUE_SIZE = 128;

function assertOrigin(origin) {
  if (typeof origin !== "string" || origin.length === 0) {
    throw new TypeError("Invalid fixture origin");
  }

  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    throw new TypeError("Invalid fixture origin");
  }
  if (parsed.origin !== origin || parsed.username || parsed.password) {
    throw new TypeError("Invalid fixture origin");
  }
}

export function createFixtureFrameMessages({
  parentOrigin = DEFAULT_PARENT_ORIGIN,
  childOrigin = DEFAULT_CHILD_ORIGIN,
  maxQueueSize = DEFAULT_MAX_QUEUE_SIZE,
} = {}) {
  assertOrigin(parentOrigin);
  assertOrigin(childOrigin);
  if (!Number.isSafeInteger(maxQueueSize) || maxQueueSize < 1 || maxQueueSize > 4096) {
    throw new TypeError("Invalid fixture message queue limit");
  }

  const queue = [];
  const parentListeners = new Set();
  const childListeners = new Set();
  const parentSource = Object.freeze({ endpoint: "parent" });
  const childSource = Object.freeze({ endpoint: "child" });
  let currentParentOrigin = parentOrigin;
  let currentChildOrigin = childOrigin;
  let disposed = false;

  function assertActive() {
    if (disposed) throw new Error("Fixture frame messages are disposed");
  }

  function makeEndpoint(side) {
    const isParent = side === "parent";
    const listeners = isParent ? parentListeners : childListeners;
    const source = isParent ? parentSource : childSource;
    const targetSource = isParent ? childSource : parentSource;

    return Object.freeze({
      get origin() {
        return isParent ? currentParentOrigin : currentChildOrigin;
      },
      source,
      navigate(nextOrigin) {
        assertActive();
        assertOrigin(nextOrigin);
        if (isParent) currentParentOrigin = nextOrigin;
        else currentChildOrigin = nextOrigin;
      },
      postMessage(data, targetOrigin) {
        assertActive();
        if (typeof targetOrigin !== "string" || targetOrigin.length === 0) {
          throw new TypeError("Invalid fixture target origin");
        }
        if (queue.length >= maxQueueSize) {
          throw new RangeError("Fixture message queue is full");
        }
        const clonedData = structuredClone(data);
        queue.push({
          data: clonedData,
          senderOrigin: isParent ? currentParentOrigin : currentChildOrigin,
          senderSource: source,
          targetOrigin,
          targetListeners: isParent ? childListeners : parentListeners,
          targetSource,
        });
      },
      addEventListener(type, listener) {
        assertActive();
        if (type !== "message" || typeof listener !== "function") {
          throw new TypeError("Invalid fixture message listener");
        }
        listeners.add(listener);
      },
      removeEventListener(type, listener) {
        if (type !== "message" || typeof listener !== "function") return;
        listeners.delete(listener);
      },
    });
  }

  const parent = makeEndpoint("parent");
  const child = makeEndpoint("child");

  return Object.freeze({
    parent,
    child,
    get pendingCount() {
      return queue.length;
    },
    deliverNext() {
      if (disposed || queue.length === 0) return false;
      const message = queue.shift();
      const currentTargetOrigin = message.targetSource === childSource
        ? currentChildOrigin
        : currentParentOrigin;
      if (message.targetOrigin !== "*" && message.targetOrigin !== currentTargetOrigin) {
        return true;
      }

      const event = Object.freeze({
        data: message.data,
        origin: message.senderOrigin,
        source: message.senderSource,
      });
      for (const listener of [...message.targetListeners]) {
        if (disposed) break;
        if (message.targetListeners.has(listener)) listener(event);
      }
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      queue.length = 0;
      parentListeners.clear();
      childListeners.clear();
    },
  });
}
