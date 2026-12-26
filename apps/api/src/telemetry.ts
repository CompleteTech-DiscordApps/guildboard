import { createServer, type Server } from "node:http";
import { performance } from "node:perf_hooks";
import { createOperationalLogReporter } from "./operational-log-reporter.js";
import { createOperationalMetricRecorderV1 } from "./operational-metric-recorder.js";
import {
  createGracefulShutdownCoordinator,
  type GracefulShutdownOptions,
} from "./graceful-shutdown.js";

type Recorder = NonNullable<ReturnType<typeof createOperationalMetricRecorderV1>>;
type Window = Readonly<{
  snapshot: ReturnType<Recorder["snapshot"]>;
  status: ReturnType<Recorder["status"]>;
}>;
type VerifiedReader = Readonly<{ readerId: string; scope: string }>;
type AccessEvent =
  | (Readonly<{ outcome: "allowed" }> & VerifiedReader)
  | Readonly<{ outcome: "denied"; readerId: null; scope: null }>;

const denied: AccessEvent = Object.freeze({ outcome: "denied", readerId: null, scope: null });

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value);
}

function accessEvent(reader: VerifiedReader | null): AccessEvent {
  if (!reader || typeof reader !== "object" || Array.isArray(reader)) return denied;
  // Copy only verified identifiers before deferring the evidence callback.
  const readerId = Object.getOwnPropertyDescriptor(reader, "readerId")?.value;
  const scope = Object.getOwnPropertyDescriptor(reader, "scope")?.value;
  if (!validIdentifier(readerId) || !validIdentifier(scope)) return denied;
  return Object.freeze({ outcome: "allowed", readerId, scope });
}

type Options = Readonly<{
  startUtc: string;
  endUtc: string;
  approvedBuckets?: unknown;
  boundary: Parameters<typeof createOperationalLogReporter>[0]["boundary"];
  capacity: number;
  counterLimit: number;
  port: number;
  /** Trusted dedicated restricted journal transport, never stdout or stderr. */
  journal: (line: string, signal: AbortSignal) => PromiseLike<void> | void;
  /** Return approved identifiers for this snapshot, or null on denial. */
  authenticate: (authorization: string) => VerifiedReader | null;
  /** Restricted accountable access evidence; a failure prevents a successful scrape. */
  access: (event: AccessEvent, signal: AbortSignal) => PromiseLike<void> | void;
  /** Seal coverage evidence and confirm authenticated exact-window receipt or encrypted durable spool. */
  finalWindow: (window: Window, signal: AbortSignal) => PromiseLike<boolean> | boolean;
  drainMs: number;
  reconnectMs: number;
  flushMs: number;
  closeSocketsWithReconnectGuidance: GracefulShutdownOptions["closeSocketsWithReconnectGuidance"];
}>;

/** The deployment owns restricted transports, credentials, window evidence and signal wiring. */
export function createTelemetry(options: Options) {
  const { port, journal, authenticate, access, finalWindow } = options;
  if (
    !Number.isInteger(port) ||
    port < 0 ||
    port > 65535 ||
    typeof journal !== "function" ||
    typeof authenticate !== "function" ||
    typeof access !== "function" ||
    typeof finalWindow !== "function"
  ) {
    throw new TypeError("Invalid telemetry configuration");
  }
  const recorder = createOperationalMetricRecorderV1(
    options.startUtc,
    options.endUtc,
    options.approvedBuckets,
  );
  if (!recorder) throw new TypeError("Invalid telemetry configuration");
  const logs = createOperationalLogReporter({
    boundary: options.boundary,
    capacity: options.capacity,
    counterLimit: options.counterLimit,
    sink: (record, signal) => journal(JSON.stringify(record) + "\n", signal),
  });
  let sealed = false;
  const metrics = Object.freeze({
    increment: (...args: Parameters<Recorder["increment"]>) =>
      !sealed && recorder.increment(...args),
    setGauge: (...args: Parameters<Recorder["setGauge"]>) => !sealed && recorder.setGauge(...args),
    observe: (...args: Parameters<Recorder["observe"]>) => !sealed && recorder.observe(...args),
    reportMissing: (...args: Parameters<Recorder["reportMissing"]>) =>
      !sealed && recorder.reportMissing(...args),
    snapshot: recorder.snapshot,
    status: recorder.status,
  });
  // Bound both sockets and evidence operations, including callbacks that ignore abort.
  const maxAccessChecks = 16;
  const accessTimeoutMs = 1000;
  let overloadDenials = 0;
  const checks = new Set<AbortController>();
  const server: Server = createServer((req, res) => {
    void (async () => {
      if (stopping || checks.size >= maxAccessChecks) {
        if (!stopping && overloadDenials < Number.MAX_SAFE_INTEGER) overloadDenials++;
        res.writeHead(503).end();
        return;
      }
      let event: AccessEvent = denied;
      try {
        const credential = req.headers.authorization;
        if (
          req.method === "GET" &&
          req.url === "/metrics" &&
          typeof credential === "string" &&
          credential.length > 0
        ) {
          event = accessEvent(authenticate(credential));
        }
      } catch {
        /* Fail closed. */
      }
      const controller = new AbortController();
      checks.add(controller);
      const deadline = performance.now() + accessTimeoutMs;
      const timer = setTimeout(() => controller.abort(), accessTimeoutMs);
      const onClose = () => controller.abort();
      res.once("close", onClose);
      const evidence = Promise.resolve()
        .then(() => {
          if (controller.signal.aborted) throw new Error("Access cancelled");
          return access(event, controller.signal);
        })
        .then(
          () => true,
          () => false,
        )
        .finally(() => checks.delete(controller));
      const aborted = new Promise<false>((resolve) => {
        controller.signal.addEventListener("abort", () => resolve(false), { once: true });
      });
      const recorded = await Promise.race([evidence, aborted]);
      clearTimeout(timer);
      if (performance.now() >= deadline) controller.abort();
      res.removeListener("close", onClose);
      if (!recorded || controller.signal.aborted || stopping) {
        if (!res.destroyed) res.writeHead(503).end();
        return;
      }
      if (event.outcome === "denied") {
        res.writeHead(403).end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify({ snapshot: recorder.snapshot(), status: recorder.status() }));
    })().catch(() => {
      if (!res.headersSent) res.writeHead(503);
      res.end();
    });
  });
  server.maxConnections = 32;
  server.headersTimeout = 5000;
  server.requestTimeout = 5000;
  server.keepAliveTimeout = 1000;
  let listening = false;
  let started = false;
  let stopping = false;
  function closeListener() {
    stopping = true;
    for (const check of checks) check.abort();
    if (listening) {
      server.close();
      server.closeAllConnections();
      listening = false;
    }
  }
  const shutdownCoordinator = createGracefulShutdownCoordinator({
    drainMs: options.drainMs,
    reconnectMs: options.reconnectMs,
    flushMs: options.flushMs,
    closeSocketsWithReconnectGuidance: options.closeSocketsWithReconnectGuidance,
    flushTelemetry: async (signal) => {
      const deadline = performance.now() + options.flushMs;
      signal.addEventListener("abort", closeListener, { once: true });
      try {
        sealed = true;
        const window = Object.freeze({ snapshot: recorder.snapshot(), status: recorder.status() });
        // Start both operations under the same deadline; a slow journal cannot consume the handoff budget.
        const remaining = Math.max(1, Math.floor(deadline - performance.now()));
        const logFlush = logs.close(remaining, signal);
        const handoff = Promise.resolve()
          .then(() => finalWindow(window, signal))
          .catch(() => false);
        const [logResult, confirmed] = await Promise.all([logFlush, handoff]);
        if (signal.aborted || logResult.outcome !== "drained" || confirmed !== true)
          throw new Error("Telemetry incomplete");
      } finally {
        closeListener();
        signal.removeEventListener("abort", closeListener);
      }
    },
  });
  let shutdownStarted = false;
  const shutdown = () => {
    const result = shutdownCoordinator.shutdown();
    if (!shutdownStarted) {
      shutdownStarted = true;
      for (const check of checks) check.abort();
    }
    return result;
  };
  return Object.freeze({
    logs: Object.freeze({
      issueCorrelation: logs.issueCorrelation,
      report: logs.report,
      reportError: logs.reportError,
      snapshot: logs.snapshot,
    }),
    metrics,
    /** Restricted local count of requests refused before authentication at capacity. */
    overloadDenials: () => overloadDenials,
    shutdownCoordinator: Object.freeze({ ...shutdownCoordinator, shutdown }),
    listen: () =>
      new Promise<{ address: string; port: number }>((resolve, reject) => {
        if (started || stopping || !shutdownCoordinator.isAcceptingWork()) {
          reject(new Error("Telemetry listener unavailable"));
          return;
        }
        started = true;
        server.once("error", reject);
        server.listen(port, "127.0.0.1", () => {
          server.removeListener("error", reject);
          listening = true;
          if (stopping) {
            closeListener();
            reject(new Error("Telemetry listener unavailable"));
            return;
          }
          const address = server.address();
          if (!address || typeof address === "string") {
            closeListener();
            reject(new Error("Telemetry listener unavailable"));
            return;
          }
          resolve({ address: address.address, port: address.port });
        });
      }),
    shutdown,
  });
}
