import { createHttpResponse } from "./http-response.mjs";

const STEP_KEYS = new Set(["method", "destination", "label", "response", "hold"]);
const RESPONSE_KEYS = new Set(["status", "headers", "chunks", "clock", "delayMs", "interruptAfter"]);

export class RequestDispatchError extends Error {
  constructor(message) {
    super(message);
    this.name = "RequestDispatchError";
  }
}

function readRecord(value, keys, message) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError(message);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(message);
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !keys.has(key)) throw new TypeError(message);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) throw new TypeError(message);
    result[key] = descriptor.value;
  }
  return result;
}

function makeAbortError() {
  return new DOMException("The scripted request was aborted", "AbortError");
}

function makeResponse(step) {
  return createHttpResponse({ ...step.response, label: step.label }).response;
}

export function createRequestDispatch(options) {
  const fields = readRecord(options, new Set(["steps"]), "Invalid request dispatch options");
  if (!Array.isArray(fields.steps)) throw new TypeError("Request dispatch steps must be an array");
  const configuredLabels = new Set();
  const steps = fields.steps.map((rawStep) => {
    const step = readRecord(rawStep, STEP_KEYS, "Invalid request dispatch step");
    if (
      typeof step.method !== "string" || !/^[A-Z]+$/.test(step.method) ||
      typeof step.destination !== "string" || step.destination.length === 0 ||
      typeof step.label !== "string" || step.label.length === 0 || step.label.length > 80 ||
      configuredLabels.has(step.label) ||
      typeof step.hold !== "undefined" && typeof step.hold !== "boolean"
    ) {
      throw new TypeError("Invalid request dispatch step");
    }
    configuredLabels.add(step.label);
    const response = readRecord(step.response, RESPONSE_KEYS, "Invalid scripted response options");
    const built = { ...step, response };
    // Validate response settings before any request can consume a step.
    createHttpResponse({ ...response, label: step.label });
    return { ...built, state: "unused" };
  });

  let closed = false;
  let unexpected = 0;
  let abortedBeforeDispatch = 0;
  let cancelledWhileHeld = 0;
  let released = 0;
  const labels = [];
  const waits = new Set();

  function observe() {
    let pending = 0;
    let unused = 0;
    for (const step of steps) {
      if (step.state === "held") pending += 1;
      if (step.state === "unused") unused += 1;
    }
    return Object.freeze({
      dispatched: labels.length,
      unexpected,
      abortedBeforeDispatch,
      cancelledWhileHeld,
      released,
      pending,
      unused,
      labels: Object.freeze([...labels]),
    });
  }

  function settleWait(wait, error, response) {
    if (!waits.delete(wait)) return false;
    wait.step.state = error ? "cancelled" : "completed";
    if (wait.signal) wait.signal.removeEventListener("abort", wait.onAbort);
    if (error) wait.reject(error);
    else wait.resolve(response);
    return true;
  }

  function fetch(input, init = undefined) {
    if (closed) return Promise.reject(new RequestDispatchError("Request dispatch is closed"));
    let request;
    try {
      request = new Request(input, init);
    } catch (error) {
      return Promise.reject(error);
    }
    if (request.signal.aborted) {
      abortedBeforeDispatch += 1;
      return Promise.reject(makeAbortError());
    }
    const step = steps.find(
      (candidate) =>
        candidate.state === "unused" &&
        candidate.method === request.method &&
        candidate.destination === request.url,
    );
    if (!step) {
      unexpected += 1;
      return Promise.reject(new RequestDispatchError("Unexpected scripted request"));
    }
    step.state = "dispatched";
    labels.push(step.label);
    let response;
    try {
      response = makeResponse(step);
    } catch (error) {
      step.state = "failed";
      return Promise.reject(error);
    }
    if (!step.hold) {
      step.state = "completed";
      return Promise.resolve(response);
    }
    step.state = "held";
    return new Promise((resolve, reject) => {
      const wait = { step, signal: request.signal, resolve, reject, onAbort: undefined };
      wait.onAbort = () => {
        if (settleWait(wait, makeAbortError())) cancelledWhileHeld += 1;
      };
      waits.add(wait);
      request.signal.addEventListener("abort", wait.onAbort, { once: true });
      if (request.signal.aborted) wait.onAbort();
    });
  }

  function release(label) {
    if (typeof label !== "string") throw new TypeError("Release needs a synthetic label");
    const wait = [...waits].find((candidate) => candidate.step.label === label);
    if (!wait) return false;
    if (!settleWait(wait, undefined, makeResponse(wait.step))) return false;
    released += 1;
    return true;
  }

  function close() {
    if (closed) return;
    closed = true;
    for (const wait of [...waits]) {
      settleWait(wait, new RequestDispatchError("Request dispatch closed with a reply held"));
    }
  }

  function assertComplete() {
    const state = observe();
    if (state.unexpected > 0) throw new RequestDispatchError("Unexpected scripted requests remain");
    if (state.unused > 0) throw new RequestDispatchError("Unused scripted replies remain");
    if (state.pending > 0) throw new RequestDispatchError("Scripted replies remain held");
  }

  return Object.freeze({ fetch, release, close, observe, assertComplete });
}
