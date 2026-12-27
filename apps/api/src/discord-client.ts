/** An isolated Discord REST transport. This does not authorize callers or interpret evidence. */
export type DiscordClientErrorCode =
  | "INVALID_REQUEST"
  | "CANCELLED"
  | "REDIRECT"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND";
export class DiscordClientError extends Error {
  constructor(readonly code: DiscordClientErrorCode) {
    super(code);
    this.name = "DiscordClientError";
  }
}
type Clock = { now(): number; sleep(ms: number, signal: AbortSignal): Promise<void> };
type Options = {
  fetch: typeof fetch;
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
  now: () => Date.now(),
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
export class DiscordClient {
  private readonly clock: Clock;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly random: () => number;
  private tail: Promise<void> = Promise.resolve();
  private globalUntil = 0;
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
    // This transport intentionally excludes token-bearing webhook paths and query strings.
    if (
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
    // Serializing calls conservatively honors shared buckets even before bucket IDs are known.
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      await previous;
      if (request.signal?.aborted) throw error("CANCELLED");
      return await this.execute(request);
    } finally {
      release();
    }
  }
  private async execute(request: Request): Promise<Response> {
    const signal = request.signal ?? new AbortController().signal;
    const attempts = request.method === "POST" ? 1 : this.maxAttempts;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (signal.aborted) throw error("CANCELLED");
      const wait = Math.max(0, this.globalUntil - this.clock.now());
      if (wait > 60000) throw error("RATE_LIMITED");
      if (wait > 0) {
        try {
          await this.clock.sleep(wait, signal);
        } catch {
          throw error("CANCELLED");
        }
      }
      if (signal.aborted) throw error("CANCELLED");
      let result: Response;
      try {
        result = await this.fetchWithTimeout(request, signal);
      } catch {
        if (signal.aborted) throw error("CANCELLED");
        if (attempt + 1 === attempts) throw error("UNAVAILABLE");
        await this.backoff(attempt, signal);
        continue;
      }
      if (result.status >= 300 && result.status < 400) throw error("REDIRECT");
      if (result.status === 429) {
        let delay = seconds(result.headers.get("retry-after"));
        if (delay === undefined) {
          try {
            const text = await this.readLimitBody(result, signal);
            delay = seconds((JSON.parse(text) as { retry_after?: unknown }).retry_after);
          } catch {
            /* No reliable delay: fail closed. */
          }
        }
        if (delay === undefined) {
          this.globalUntil = Infinity;
          throw error(signal.aborted ? "CANCELLED" : "RATE_LIMITED");
        }
        const until = this.clock.now() + delay;
        this.globalUntil = Math.max(this.globalUntil, until);
        if (attempt + 1 === attempts) throw error("RATE_LIMITED");
        continue;
      }
      if (result.headers.get("x-ratelimit-remaining") === "0") {
        const delay = seconds(result.headers.get("x-ratelimit-reset-after"));
        if (delay === undefined) {
          this.globalUntil = Infinity;
          throw error("RATE_LIMITED");
        }
        this.globalUntil = Math.max(this.globalUntil, this.clock.now() + delay);
      }
      if (result.ok) return result;
      if (result.status === 401) throw error("UNAUTHORIZED");
      if (result.status === 403) throw error("FORBIDDEN");
      if (result.status === 404) throw error("NOT_FOUND");
      if (result.status >= 500 && attempt + 1 < attempts) {
        await this.backoff(attempt, signal);
        continue;
      }
      throw error("UNAVAILABLE");
    }
    throw error("UNAVAILABLE");
  }
  private async readLimitBody(response: Response, signal: AbortSignal): Promise<string> {
    if (!response.body) throw error("RATE_LIMITED");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: () => void;
    const interruption = new Promise<never>((_, reject) => {
      cancel = () => reject(error("CANCELLED"));
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => reject(error("RATE_LIMITED")), this.timeoutMs);
    });
    try {
      while (true) {
        const part = await Promise.race([reader.read(), interruption]);
        if (part.done) break;
        size += part.value.length;
        if (size > 16384) throw error("RATE_LIMITED");
        chunks.push(part.value);
      }
      return Buffer.concat(chunks).toString("utf8");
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
  private async fetchWithTimeout(request: Request, signal: AbortSignal): Promise<Response> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancel!: () => void;
    const interruption = new Promise<never>((_, reject) => {
      cancel = () => {
        controller.abort();
        reject(error("CANCELLED"));
      };
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => {
        controller.abort();
        reject(error("UNAVAILABLE"));
      }, this.timeoutMs);
    });
    try {
      const headers: Record<string, string> = {};
      if (request.authorization) headers.authorization = request.authorization;
      if (request.body !== undefined) headers["content-type"] = "application/x-www-form-urlencoded";
      return await Promise.race([
        this.options.fetch(`https://discord.com/api/v10${request.path}`, {
          method: request.method ?? "GET",
          headers,
          ...(request.body === undefined ? {} : { body: request.body }),
          redirect: "manual",
          signal: controller.signal,
        }),
        interruption,
      ]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
    }
  }
}
