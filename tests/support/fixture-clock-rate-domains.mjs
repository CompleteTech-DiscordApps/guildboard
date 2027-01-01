import { MAX_EPOCH_MS, readPlainOptions } from "./clock.mjs";

const DOMAIN_OPTION_KEYS = new Set(["timeline", "clients"]);
const CLIENT_OPTION_KEYS = new Set(["id", "offsetMs", "rateNumerator", "rateDenominator"]);
const MAX_RATE_COMPONENT = 1_000_000_000;

function readClientConfig(input) {
  const fields = readPlainOptions(input, CLIENT_OPTION_KEYS, "Invalid clock client options");
  const id = fields.id;
  const offsetMs = fields.offsetMs === undefined ? 0 : fields.offsetMs;
  const rateNumerator = fields.rateNumerator === undefined ? 1 : fields.rateNumerator;
  const rateDenominator = fields.rateDenominator === undefined ? 1 : fields.rateDenominator;
  if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id)) {
    throw new RangeError("Invalid clock client id");
  }
  if (
    !Number.isSafeInteger(offsetMs) ||
    !Number.isSafeInteger(rateNumerator) ||
    !Number.isSafeInteger(rateDenominator) ||
    rateNumerator < 1 ||
    rateDenominator < 1 ||
    rateNumerator > MAX_RATE_COMPONENT ||
    rateDenominator > MAX_RATE_COMPONENT
  ) {
    throw new RangeError("Invalid clock client rate or offset");
  }
  return Object.freeze({ id, offsetMs, rateNumerator, rateDenominator });
}

function clientEpoch(originEpochMs, elapsedMs, config) {
  if (!Number.isSafeInteger(elapsedMs) || elapsedMs < 0) {
    throw new RangeError("Invalid clock timeline elapsed time");
  }
  // Multiply exactly and round down once from absolute elapsed time. This
  // avoids carrying truncation error from each intermediate timeline advance.
  const scaled = (BigInt(elapsedMs) * BigInt(config.rateNumerator)) /
    BigInt(config.rateDenominator);
  const epoch = BigInt(originEpochMs) + BigInt(config.offsetMs) + scaled;
  if (epoch < 0n || epoch > BigInt(MAX_EPOCH_MS)) {
    throw new RangeError("Clock client time is out of range");
  }
  return Number(epoch);
}

/** Create rational-rate client clocks over one deterministic test timeline. */
export function createTestClockRateDomains(options = undefined) {
  const fields = readPlainOptions(options, DOMAIN_OPTION_KEYS, "Invalid clock rate domain options");
  const timeline = fields.timeline;
  if (
    typeof timeline !== "object" || timeline === null ||
    typeof timeline.nowMs !== "function" ||
    typeof timeline.monotonicMs !== "function" ||
    typeof timeline.isAvailable !== "function"
  ) {
    throw new TypeError("A createTestClock timeline is required");
  }
  if (!timeline.isAvailable()) throw new RangeError("Server time is unavailable");
  const originEpochMs = timeline.nowMs();
  const originMonotonicMs = timeline.monotonicMs();
  if (
    !Number.isSafeInteger(originEpochMs) || originEpochMs < 0 || originEpochMs > MAX_EPOCH_MS ||
    !Number.isSafeInteger(originMonotonicMs) || originMonotonicMs < 0
  ) {
    throw new RangeError("Invalid clock timeline origin");
  }

  const configs = new Map();
  function attach(input) {
    const config = readClientConfig(input);
    if (configs.has(config.id)) throw new RangeError("Duplicate clock client id");
    if (!timeline.isAvailable()) throw new RangeError("Server time is unavailable");
    const attachedEpochMs = timeline.nowMs();
    const attachedMonotonicMs = timeline.monotonicMs();
    if (
      !Number.isSafeInteger(attachedEpochMs) || attachedEpochMs < 0 || attachedEpochMs > MAX_EPOCH_MS ||
      !Number.isSafeInteger(attachedMonotonicMs) || attachedMonotonicMs < originMonotonicMs
    ) {
      throw new RangeError("Invalid clock timeline attachment");
    }
    const attached = Object.freeze({ ...config, attachedEpochMs, attachedMonotonicMs });
    clientEpoch(attachedEpochMs, 0, config);
    configs.set(config.id, attached);
    return client(config.id);
  }
  function getConfig(id) {
    if (typeof id !== "string") throw new RangeError("Invalid clock client id");
    const config = configs.get(id);
    if (!config) throw new RangeError("Unknown clock client id");
    return config;
  }
  function nowMs(id) {
    const config = getConfig(id);
    if (!timeline.isAvailable()) throw new RangeError("Server time is unavailable");
    const elapsedMs = timeline.monotonicMs() - config.attachedMonotonicMs;
    return clientEpoch(config.attachedEpochMs, elapsedMs, config);
  }
  function client(id) {
    const config = getConfig(id);
    return Object.freeze({
      id: config.id,
      offsetMs: config.offsetMs,
      rateNumerator: config.rateNumerator,
      rateDenominator: config.rateDenominator,
      isAvailable() { return timeline.isAvailable(); },
      nowMs() { return nowMs(config.id); },
      nowDate() { return new Date(nowMs(config.id)); },
      nowIso() { return new Date(nowMs(config.id)).toISOString(); },
    });
  }

  if (fields.clients !== undefined) {
    if (!Array.isArray(fields.clients)) throw new TypeError("Clock clients must be an array");
    for (const input of fields.clients) attach(input);
  }
  return Object.freeze({
    timeline,
    attach,
    client,
    ids() { return Object.freeze([...configs.keys()]); },
    nowMs,
    nowDate(id) { return new Date(nowMs(id)); },
    nowIso(id) { return new Date(nowMs(id)).toISOString(); },
  });
}
