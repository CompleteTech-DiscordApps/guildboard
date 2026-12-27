import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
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
  return JSON.parse(text) as unknown;
}

export function createApp(options: FoundationOptions): FastifyInstance {
  const app = Fastify({
    logger: false,
    bodyLimit: 65536,
    trustProxy: false,
    requestIdHeader: false,
    genReqId: () => randomUUID(),
    ajv: {
      customOptions: {
        coerceTypes: false,
        removeAdditional: false,
        useDefaults: false,
        strict: true,
      },
    },
  });
  app.setErrorHandler((error, request, reply) => {
    const detail = error as { code?: string; validation?: unknown };
    const e =
      error instanceof Rejection
        ? error
        : detail.code === "FST_ERR_CTP_BODY_TOO_LARGE"
          ? new Rejection(413, "PAYLOAD_TOO_LARGE")
          : detail.validation ||
              (typeof detail.code === "string" && detail.code.startsWith("FST_ERR_CTP_"))
            ? invalid()
            : new Rejection(503, "DEPENDENCY_UNAVAILABLE");
    void reply.code(e.status).send({
      version: 1,
      requestId: request.id,
      error: { code: e.code, retryable: e.code === "DEPENDENCY_UNAVAILABLE" },
    });
  });
  app.setNotFoundHandler((request, reply) => {
    void reply
      .code(404)
      .send({ version: 1, requestId: request.id, error: { code: "NOT_FOUND", retryable: false } });
  });
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer", bodyLimit: 65536 },
    (_request, body, done) => {
      try {
        done(null, parseJson(body as Buffer));
      } catch {
        done(invalid(), undefined);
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
        if (!authorization?.startsWith("Bearer ") || !options.authenticate)
          throw new Rejection(401, "UNAUTHENTICATED");
        const session = await options.authenticate(authorization.slice(7));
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
        if (!session || !options.authorize) throw new Rejection(503, "DEPENDENCY_UNAVAILABLE");
        if (!(await options.authorize(session, request))) throw new Rejection(404, "NOT_FOUND");
      });
      if (options.routes) await options.routes(api);
    },
    { prefix: "/v1" },
  );
  return app;
}
