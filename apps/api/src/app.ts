import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";

export interface SessionContext {
  readonly userId: string;
  readonly guildId: string;
}
export interface FoundationOptions {
  readonly origin: string;
  readonly host: string;
  readonly authenticate?: (token: string) => Promise<SessionContext | null>;
  readonly authorize?: (session: SessionContext, request: FastifyRequest) => Promise<boolean>;
  // Routes are supplied only by trusted server code, never by a client.
  readonly routes?: (api: FastifyInstance) => Promise<void>;
}
type Code =
  | "INVALID_MESSAGE"
  | "UNSUPPORTED_VERSION"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "PAYLOAD_TOO_LARGE"
  | "DEPENDENCY_UNAVAILABLE";
class Rejection extends Error {
  constructor(
    readonly status: number,
    readonly code: Code,
  ) {
    super(code);
  }
}
const invalid = () => new Rejection(400, "INVALID_MESSAGE");

const unavailable = () => new Rejection(503, "DEPENDENCY_UNAVAILABLE");
const notFound = () => new Rejection(404, "NOT_FOUND");

function reject(reply: FastifyReply, error: Rejection) {
  return reply.code(error.status).send({
    version: 1,
    requestId: reply.request.id,
    error: { code: error.code, retryable: error.status === 503 },
  });
}

async function callProvider<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch {
    throw unavailable();
  }
}

// JSON.parse supplies the original numeric token on Node 24. Compare the
// decimal point with the digits without expanding even overflowing exponents.
function isExactInteger(source: string): boolean {
  const [mantissa = "", exponent = "0"] = source.split(/[eE]/u);
  const [whole = "", fraction = ""] = mantissa.split(".");
  const digits = whole + fraction;
  const point = whole.length + Number(exponent);
  return !/[1-9]/u.test(digits.slice(Math.max(0, point)));
}

// Check member names before JSON.parse collapses them. Bounds here are local
// defensive ceilings, not a substitute for an approved resource profile.
function parseJson(bytes: Buffer): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const scopes: (Set<string> | null)[] = [];
  let fields = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{" || c === "[") {
      if (scopes.length >= 64) throw invalid();
      scopes.push(c === "{" ? new Set<string>() : null);
    } else if (c === "}" || c === "]") {
      const scope = scopes.pop();
      if (scope === undefined || (scope === null) !== (c === "]")) throw invalid();
    } else if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        i++;
      }
      if (i >= text.length) throw invalid();
      let next = i + 1;
      while (/[ \t\r\n]/u.test(text.charAt(next)) && next < text.length) next++;
      if (text[next] === ":") {
        const scope = scopes.at(-1);
        if (!scope || ++fields > 4096) throw invalid();
        const name: unknown = JSON.parse(text.slice(start, i + 1));
        if (typeof name !== "string" || scope.has(name)) throw invalid();
        scope.add(name);
      }
    }
  }
  if (scopes.length) throw invalid();
  // The reviver visits children first. Remember the holder so only the root
  // version takes precedence over payload limits, regardless of member order.
  const unsupported = new WeakSet<object>();
  let invalidNumber = false;
  const body: unknown = JSON.parse(
    text,
    function (this: object, key: string, value: unknown, context?: { source?: string }) {
      if (typeof value !== "number") return value;
      if (Number.isInteger(value) || !Number.isFinite(value)) {
        const integer = context?.source && isExactInteger(context.source);
        if (key === "version" && integer && value !== 1) unsupported.add(this);
        if (!integer || !Number.isSafeInteger(value)) invalidNumber = true;
      }
      return value;
    },
  );
  if (typeof body === "object" && body !== null && unsupported.has(body))
    throw new Rejection(400, "UNSUPPORTED_VERSION");
  if (invalidNumber) throw invalid();
  return body;
}

export function createApp(options: FoundationOptions): FastifyInstance {
  const app = Fastify({
    logger: false,
    bodyLimit: 65536,
    trustProxy: false,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    frameworkErrors(error, _request, reply) {
      const badInput =
        error.code === "FST_ERR_BAD_URL" || error.code === "FST_ERR_MAX_PARAM_LENGTH";
      void reject(reply, badInput ? invalid() : unavailable());
    },
    schemaErrorFormatter: invalid,
    ajv: {
      customOptions: {
        coerceTypes: false,
        removeAdditional: false,
        useDefaults: false,
        strict: true,
      },
    },
  });
  // A downstream service can throw the same Fastify errors as the body parser.
  const parsing = new WeakSet<FastifyRequest>();
  app.addHook("preParsing", (request, _reply, payload, done) => {
    parsing.add(request);
    done(null, payload);
  });
  app.addHook("preValidation", (request, _reply, done) => {
    parsing.delete(request);
    done();
  });
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof Rejection) return reject(reply, error);
    if (!parsing.has(request)) return reject(reply, unavailable());
    const { errorCodes } = Fastify;
    if (error instanceof errorCodes.FST_ERR_CTP_BODY_TOO_LARGE)
      return reject(reply, new Rejection(413, "PAYLOAD_TOO_LARGE"));
    if (
      error instanceof errorCodes.FST_ERR_CTP_INVALID_MEDIA_TYPE ||
      error instanceof errorCodes.FST_ERR_CTP_INVALID_CONTENT_LENGTH ||
      error instanceof errorCodes.FST_ERR_CTP_EMPTY_JSON_BODY ||
      error instanceof errorCodes.FST_ERR_CTP_INVALID_JSON_BODY
    )
      return reject(reply, invalid());
    return reject(reply, unavailable());
  });
  app.addHook("onRequest", async (request, reply) => {
    if (request.is404) return reject(reply, notFound());
  });
  app.setNotFoundHandler((_request, reply) => reject(reply, notFound()));
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer", bodyLimit: 65536 },
    (_request, body, done) => {
      try {
        done(null, parseJson(body as Buffer));
      } catch (error) {
        done(error instanceof Rejection ? error : invalid(), undefined);
      }
    },
  );
  void app.register(
    async (api) => {
      const sessions = new WeakMap<FastifyRequest, SessionContext>();
      api.addHook("onRequest", async (request) => {
        if (request.headers.host !== options.host) throw new Rejection(403, "FORBIDDEN");
        const origin = request.headers.origin;
        if (
          (origin !== undefined && origin !== options.origin) ||
          (!["GET", "HEAD", "OPTIONS"].includes(request.method) && origin !== options.origin)
        )
          throw new Rejection(403, "FORBIDDEN");
        if (
          request.headers["content-encoding"] &&
          request.headers["content-encoding"] !== "identity"
        )
          throw invalid();
        const length = request.headers["content-length"];
        if (length && /^\d+$/u.test(length) && BigInt(length) > 65536n)
          throw new Rejection(413, "PAYLOAD_TOO_LARGE");
        const authorization = request.headers.authorization;
        const { authenticate } = options;
        if (!authorization?.startsWith("Bearer ") || !authenticate)
          throw new Rejection(401, "UNAUTHENTICATED");
        const session = await callProvider(() => authenticate(authorization.slice(7)));
        if (!session) throw new Rejection(401, "UNAUTHENTICATED");
        sessions.set(request, Object.freeze({ userId: session.userId, guildId: session.guildId }));
      });
      api.addHook("preValidation", async (request) => {
        if (request.body !== undefined) {
          const body = request.body;
          if (
            typeof body !== "object" ||
            body === null ||
            Array.isArray(body) ||
            !Number.isInteger((body as Record<string, unknown>).version)
          )
            throw invalid();
          if ((body as Record<string, unknown>).version !== 1)
            throw new Rejection(400, "UNSUPPORTED_VERSION");
        }
      });
      api.addHook("preHandler", async (request) => {
        const session = sessions.get(request);
        const { authorize } = options;
        if (!session || !authorize) throw unavailable();
        if (!(await callProvider(() => authorize(session, request)))) throw notFound();
      });
      if (options.routes) await options.routes(api);
    },
    { prefix: "/v1" },
  );
  return app;
}
