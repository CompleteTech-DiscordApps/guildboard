import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";

/** An isolated Discord REST transport. This does not authorize callers or interpret evidence. */
export type DiscordClientErrorCode =
  | "INVALID_REQUEST"
  | "INVALID_GRANT"
  | "CANCELLED"
  | "REDIRECT"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "MISSING_ACCESS"
  | "NOT_FOUND";
export class DiscordClientError extends Error {
  constructor(readonly code: DiscordClientErrorCode) {
    super(code);
    this.name = "DiscordClientError";
  }
}
type Clock = { now(): number; sleep(ms: number, signal: AbortSignal): Promise<void> };
// Each invocation must expose the first final response, including redirects and 421.
// Node fetch can silently replay a misdirected request before returning headers.
type Send = (attempt: {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body: string | undefined;
  signal: AbortSignal;
}) => Promise<Response>;

export function nodeTransport(open = httpsRequest): Send {
  return ({ url, method, headers, body, signal }) =>
    new Promise((resolve, reject) => {
      const outgoing = open(url, { method, headers, signal }, (incoming) => {
        try {
          const status = incoming.statusCode ?? 0;
          const headers = new Headers();
          for (const [name, values] of Object.entries(incoming.headersDistinct)) {
            for (const value of values ?? []) headers.append(name, value);
          }
          const empty = status === 204 || status === 205 || status === 304;
          if (empty) incoming.destroy();
          resolve(new Response(empty ? null : Readable.toWeb(incoming), { status, headers }));
        } catch {
          incoming.destroy();
          reject(error("UNAVAILABLE"));
        }
      });
      // Keep Node's byte limit, but never silently truncate rate-limit fields.
      outgoing.maxHeadersCount = 0;
      outgoing.on("error", reject);
      outgoing.end(body);
    });
}

type Options = {
  send: Send;
  clock?: Clock;
  timeoutMs?: number;
  maxAttempts?: number;
  random?: () => number;
};
type Request = {
  path: string;
  method?: "GET" | "POST";
  authorization?: string;
  body?: string;
  signal?: AbortSignal;
};
const error = (code: DiscordClientErrorCode) => new DiscordClientError(code);
const defaultClock: Clock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(error("CANCELLED"));
        return;
      }
      const timer = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      const cancel = () => {
        clearTimeout(timer);
        reject(error("CANCELLED"));
      };
      signal.addEventListener("abort", cancel, { once: true });
    }),
};
function seconds(value: unknown): number | undefined {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^(?:\d+)(?:\.\d+)?$/.test(String(value))
  )
    return;
  const n = Number(value) * 1000;
  return Number.isFinite(n) && n <= 60_000 ? Math.ceil(n) : undefined;
}

// JSON.parse keeps only the last value for a repeated name. Scan the bounded
// source first, consuming whole strings so quoted punctuation cannot change scope.
function hasDuplicateKeys(text: string): boolean {
  const objects: Set<string>[] = [];
  const tokens = /[{}]|("(?:[^"\\]|\\.)*")\s*(:)?/gs;
  for (const [token, quoted, colon] of text.matchAll(tokens)) {
    if (token === "{") objects.push(new Set());
    else if (token === "}") objects.pop();
    else if (quoted && colon) {
      const keys = objects.at(-1);
      const key: string = JSON.parse(quoted);
      if (!keys || keys.has(key)) return true;
      keys.add(key);
    }
  }
  return false;
}

// Keep queue cleanup independent of subsequent changes to caller-owned methods.
function snapshotSignal(signal: AbortSignal): AbortSignal {
  try {
    if (
      signal instanceof AbortSignal &&
      signal.addEventListener === AbortSignal.prototype.addEventListener &&
      signal.removeEventListener === AbortSignal.prototype.removeEventListener
    )
      return AbortSignal.any([signal]);
  } catch {
    // A value with the expected prototype may still lack the native signal state.
  }
  throw error("INVALID_REQUEST");
}

export class DiscordClient {
  private readonly clock: Clock;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly random: () => number;
  private active = false;
  private readonly queue: Array<() => void> = [];
  private globalUntil = 0;
  private readonly lateLimits = new Set<Promise<void>>();
  constructor(private readonly options: Options) {
    this.clock = options.clock ?? defaultClock;
    this.timeoutMs = options.timeoutMs ?? 5000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.random = options.random ?? Math.random;
    if (
      !Number.isInteger(this.timeoutMs) ||
      this.timeoutMs < 1 ||
      this.timeoutMs > 30000 ||
      !Number.isInteger(this.maxAttempts) ||
      this.maxAttempts < 1 ||
      this.maxAttempts > 3
    )
      throw error("INVALID_REQUEST");
  }
  async request(request: Request): Promise<Response> {
    if (!request) throw error("INVALID_REQUEST");
    const { path, method, authorization, body, signal } = request;
    request = {
      path,
      ...(method === undefined ? {} : { method }),
      ...(authorization === undefined ? {} : { authorization }),
      ...(body === undefined ? {} : { body }),
      ...(signal === undefined ? {} : { signal: snapshotSignal(signal) }),
    };
    // This transport intentionally excludes token-bearing webhook paths and query strings.
    if (
      typeof path !== "string" ||
      (authorization !== undefined && typeof authorization !== "string") ||
      (body !== undefined && typeof body !== "string") ||
      !/^\/(?:[A-Za-z0-9_@-]+)(?:\/[A-Za-z0-9_@-]+)*$/.test(request.path) ||
      request.path.length > 512 ||
      /^(?:\/webhooks|\/interactions)(?:\/|$)/.test(request.path) ||
      (request.method !== undefined && request.method !== "GET" && request.method !== "POST") ||
      (request.method !== "POST" && request.body !== undefined) ||
      (request.authorization !== undefined &&
        (!/^(?:Bot|Bearer) [\x21-\x7e]+$/.test(request.authorization) ||
          request.authorization.length > 4096)) ||
      (request.body !== undefined && request.body.length > 16384)
    )
      throw error("INVALID_REQUEST");
    if (request.signal?.aborted) throw error("CANCELLED");
    await this.acquire(request.signal);
    try {
      return await this.execute(request);
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active = false;
    }
  }
  private acquire(signal?: AbortSignal): Promise<void> {
    if (!this.active) {
      this.active = true;
      return Promise.resolve();
    }
    if (this.queue.length >= 32) return Promise.reject(error("UNAVAILABLE"));
    return new Promise((resolve, reject) => {
      const start = () => {
        signal?.removeEventListener("abort", cancel);
        resolve();
      };
      const cancel = () => {
        const index = this.queue.indexOf(start);
        if (index !== -1) this.queue.splice(index, 1);
        reject(error("CANCELLED"));
      };
      try {
        signal?.addEventListener("abort", cancel, { once: true });
      } catch {
        reject(error("INVALID_REQUEST"));
        return;
      }
      this.queue.push(start);
      if (signal?.aborted) cancel();
    });
  }
  private async waitForLimit(
    signal: AbortSignal,
    limitError: "RATE_LIMITED" | "UNAVAILABLE",
  ): Promise<void> {
    // A late response from an interrupted attempt can extend the deadline during sleep.
    while (true) {
      if (signal.aborted) throw error("CANCELLED");
      if (this.lateLimits.size) {
        await new Promise<void>((resolve, reject) => {
          const cancel = () => reject(error("CANCELLED"));
          signal.addEventListener("abort", cancel, { once: true });
          void Promise.all(this.lateLimits).then(() => {
            signal.removeEventListener("abort", cancel);
            resolve();
          });
        });
        continue;
      }
      const wait = this.globalUntil - this.clock.now();
      if (wait <= 0) return;
      if (wait > 60000) throw error(limitError);
      try {
        await this.clock.sleep(wait, signal);
      } catch {
        throw error("CANCELLED");
      }
    }
  }
  private async execute(request: Request): Promise<Response> {
    const signal = request.signal ?? new AbortController().signal;
    const attempts = request.method === "POST" ? 1 : this.maxAttempts;
    let lastFailure: "RATE_LIMITED" | "UNAVAILABLE" = "RATE_LIMITED";
    for (let attempt = 0; attempt < attempts; attempt++) {
      // A late response or abort can run between waitForLimit returning and
      // this continuation. Keep the final checks synchronous with dispatch.
      while (this.lateLimits.size || this.globalUntil > this.clock.now()) {
        await this.waitForLimit(signal, lastFailure);
      }
      if (signal.aborted) throw error("CANCELLED");
      let result: Response;
      try {
        result = await this.sendWithTimeout(request, signal);
      } catch {
        if (signal.aborted) throw error("CANCELLED");
        lastFailure = "UNAVAILABLE";
        if (attempt + 1 === attempts || this.globalUntil === Infinity) throw error(lastFailure);
        if (this.lateLimits.size || this.globalUntil > this.clock.now()) {
          await this.waitForLimit(signal, lastFailure);
        }
        await this.backoff(attempt, signal);
        continue;
      }
      if (signal.aborted) {
        this.discardInterrupted(result);
        throw error("CANCELLED");
      }
      if (result.status >= 300 && result.status < 400) {
        this.discard(result);
        throw error("REDIRECT");
      }
      if (result.status === 429 || result.status >= 500) {
        lastFailure = result.status === 429 ? "RATE_LIMITED" : "UNAVAILABLE";
        if (result.status === 429) await this.recordBodyDelay(result, signal);
        this.discard(result);
        if (signal.aborted) throw error("CANCELLED");
        if (attempt + 1 === attempts || this.globalUntil === Infinity) throw error(lastFailure);
        if (this.lateLimits.size || this.globalUntil > this.clock.now()) {
          await this.waitForLimit(signal, lastFailure);
        }
        await this.backoff(attempt, signal);
        continue;
      }
      if (result.ok) return result;
      if (result.status === 400 && request.method === "POST" && request.path === "/oauth2/token") {
        const refusal = await this.readErrorField(result, signal, "error");
        this.discard(result);
        if (signal.aborted) throw error("CANCELLED");
        throw error(refusal === "invalid_grant" ? "INVALID_GRANT" : "UNAVAILABLE");
      }
      if (result.status === 403) {
        const code = await this.readErrorField(result, signal, "code");
        this.discard(result);
        if (signal.aborted) throw error("CANCELLED");
        throw error(code === 50001 ? "MISSING_ACCESS" : "FORBIDDEN");
      }
      this.discard(result);
      if (result.status === 401) throw error("UNAUTHORIZED");
      if (result.status === 404) throw error("NOT_FOUND");
      throw error("UNAVAILABLE");
    }
    throw error("UNAVAILABLE");
  }
  private recordDelay(delay: number | undefined): void {
    this.globalUntil =
      delay === undefined ? Infinity : Math.max(this.globalUntil, this.clock.now() + delay);
  }
  private recordHeaders(response: Response): void {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining !== null && !/^\d+$/.test(remaining)) {
      this.globalUntil = Infinity;
    } else if (remaining !== null && /^0+$/.test(remaining)) {
      this.recordDelay(seconds(response.headers.get("x-ratelimit-reset-after")));
    }
    const retry = response.headers.get("retry-after");
    if (retry !== null && (response.status === 429 || response.status >= 500)) {
      this.recordDelay(seconds(retry));
    }
  }
  private async recordBodyDelay(response: Response, signal: AbortSignal): Promise<void> {
    const retry = await this.readErrorField(response, signal, "retry_after");
    if (retry !== undefined || !response.headers.has("retry-after") || signal.aborted)
      this.recordDelay(seconds(retry));
  }
  private discardInterrupted(response: Response): void {
    if (response.status === 429) {
      if (!response.headers.has("retry-after")) {
        this.globalUntil = Infinity;
      } else if (response.body) {
        // Release the cancelled caller immediately, but finish checking the
        // bounded body before another attempt can use the header deadline.
        const pending = this.recordBodyDelay(response, new AbortController().signal)
          .catch(() => this.recordDelay(undefined))
          .finally(() => this.lateLimits.delete(pending));
        this.lateLimits.add(pending);
        return;
      }
    }
    this.discard(response);
  }
  private discard(response: Response): void {
    if (response.body && !response.body.locked) {
      void response.body.cancel().catch(() => {});
    }
  }
  private async readErrorField(
    response: Response,
    signal: AbortSignal,
    field: "retry_after" | "error" | "code",
  ): Promise<unknown> {
    if (signal.aborted || response.bodyUsed || response.body?.locked) return null;
    if (!response.body) return;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: () => void;
    const interruption = new Promise<never>((_, reject) => {
      cancel = () => reject(error("CANCELLED"));
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => reject(error("UNAVAILABLE")), this.timeoutMs);
    });
    try {
      while (true) {
        const part = await Promise.race([reader.read(), interruption]);
        if (part.done) break;
        size += part.value.length;
        if (size > 16384 || !part.value.length) return null;
        chunks.push(part.value);
      }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
      // Undefined means no field. Null marks an unsafe value even with a header.
      if (!text.trim()) return;
      if (hasDuplicateKeys(text)) return null;
      const body: unknown = JSON.parse(text);
      if (body && typeof body === "object" && Object.hasOwn(body, field))
        return (body as Record<string, unknown>)[field];
    } catch {
      // An incomplete or malformed response provides no reliable evidence.
      return null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      void reader.cancel().catch(() => {});
    }
  }
  private async backoff(attempt: number, signal: AbortSignal): Promise<void> {
    try {
      await this.clock.sleep(
        Math.floor(Math.max(0, Math.min(1, this.random())) * (100 * 2 ** attempt)),
        signal,
      );
    } catch {
      throw error("CANCELLED");
    }
  }
  private async sendWithTimeout(request: Request, signal: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: () => void;
    let interrupted = false;
    const interruption = new Promise<never>((_, reject) => {
      cancel = () => {
        interrupted = true;
        controller.abort();
        reject(error("CANCELLED"));
      };
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        interrupted = true;
        controller.abort();
        reject(error("UNAVAILABLE"));
      }, this.timeoutMs);
    });
    try {
      const headers: Record<string, string> = {
        "user-agent": "DiscordBot (https://github.com/CompleteTech-DiscordApps/guildboard, 0.0.0)",
      };
      if (request.authorization) headers.authorization = request.authorization;
      if (request.body !== undefined) headers["content-type"] = "application/x-www-form-urlencoded";
      return await Promise.race([
        this.options
          .send({
            url: `https://discord.com/api/v10${request.path}`,
            method: request.method ?? "GET",
            headers,
            body: request.body,
            signal: controller.signal,
          })
          .then((response) => {
            this.recordHeaders(response);
            if (interrupted) this.discardInterrupted(response);
            return response;
          }),
        interruption,
      ]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
}
