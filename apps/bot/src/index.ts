import { verify, type KeyObject } from "node:crypto";

/** Raw headers must be supplied in their original alternating name/value form. */
export interface IntakeRequest {
  method: string;
  headers: readonly string[];
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}
export interface IntakeConfig {
  publicKey: KeyObject;
  applicationId: string;
  /** Trusted UTC seconds, or undefined when unavailable. */
  now: () => number | undefined;
}
export type IntakeResponse = { status: number; body?: { type: 1 } };
const response = (status: number): IntakeResponse => ({ status });
const decimal = (v: unknown): v is string =>
  typeof v === "string" && /^[1-9][0-9]{0,19}$/.test(v) && BigInt(v) <= 18446744073709551615n;
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

// Inspect names before JSON.parse collapses duplicate members. The byte ceiling
// bounds the scan; depth and member limits bound work on Discord-owned fields.
function decode(raw: Buffer): unknown {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(raw);
  const scopes: (Set<string> | null)[] = [];
  let fields = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "{" || c === "[") {
      scopes.push(c === "{" ? new Set() : null);
      if (scopes.length > 64) throw new Error();
    } else if (c === "}" || c === "]") {
      const scope = scopes.pop();
      if (scope === undefined || (scope === null) !== (c === "]")) throw new Error();
    } else if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        i++;
      }
      if (i >= text.length) throw new Error();
      let next = i + 1;
      while (next < text.length && /[ \t\r\n]/.test(text.charAt(next))) next++;
      if (text[next] !== ":") continue;
      const scope = scopes.at(-1);
      if (!scope || ++fields > 4096) throw new Error();
      const name: unknown = JSON.parse(text.slice(start, i + 1));
      if (typeof name !== "string" || scope.has(name)) throw new Error();
      scope.add(name);
    }
  }
  return JSON.parse(text) as unknown;
}

/** No storage, command execution, logging, or network effects occur here. */
export async function intake(
  request: IntakeRequest,
  config: IntakeConfig,
): Promise<IntakeResponse> {
  if (request.method !== "POST") return response(405);
  if (request.headers.length % 2 !== 0) return response(401);
  const headers = new Map<string, string[]>();
  for (let i = 0; i < request.headers.length; i += 2) {
    const name = request.headers[i]?.toLowerCase();
    const value = request.headers[i + 1];
    if (name === undefined || value === undefined) return response(401);
    headers.set(name, [...(headers.get(name) ?? []), value]);
  }
  const signature = headers.get("x-signature-ed25519");
  const timestamp = headers.get("x-signature-timestamp");
  if (signature?.length !== 1 || timestamp?.length !== 1) return response(401);
  if (headers.has("content-encoding")) return response(400);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of request.body) {
      size += part.byteLength;
      if (size > 65536) return response(413);
      chunks.push(Buffer.from(part));
    }
  } catch {
    return response(503);
  }
  const sig = signature[0];
  const ts = timestamp[0];
  if (!sig || !ts || !/^[0-9a-fA-F]{128}$/.test(sig) || !/^[0-9]{1,12}$/.test(ts))
    return response(401);
  const raw = Buffer.concat(chunks);
  try {
    if (config.publicKey.type !== "public" || config.publicKey.asymmetricKeyType !== "ed25519")
      return response(503);
    if (
      !verify(
        null,
        Buffer.concat([Buffer.from(ts, "ascii"), raw]),
        config.publicKey,
        Buffer.from(sig, "hex"),
      )
    )
      return response(401);
  } catch {
    return response(503);
  }
  let now: number | undefined;
  try {
    now = config.now();
  } catch {
    return response(503);
  }
  if (now === undefined || !Number.isSafeInteger(now)) return response(503);
  const seconds = Number(ts);
  if (now - seconds > 300 || seconds - now > 30) return response(401);
  let value: unknown;
  try {
    value = decode(raw);
  } catch {
    return response(400);
  }
  if (
    !decimal(config.applicationId) ||
    !object(value) ||
    value.version !== 1 ||
    value.application_id !== config.applicationId ||
    !decimal(value.id)
  )
    return response(400);
  if (value.type === 1) return { status: 200, body: { type: 1 } };
  if (
    value.type !== 2 ||
    value.context !== 0 ||
    !decimal(value.guild_id) ||
    !decimal(value.channel_id) ||
    !object(value.member) ||
    !object(value.member.user) ||
    !decimal(value.member.user.id) ||
    value.user !== undefined ||
    !object(value.authorizing_integration_owners) ||
    value.authorizing_integration_owners["0"] !== value.guild_id ||
    value.authorizing_integration_owners["1"] !== undefined ||
    !object(value.data) ||
    value.data.type !== 1 ||
    !decimal(value.data.id) ||
    typeof value.data.name !== "string"
  )
    return response(400);
  // No command manifest, verified invocation-delay bound, continuity proof or
  // durable admission/recovery store is available. Never admit or defer work.
  return response(503);
}
