import { isIP } from "node:net";
import path from "node:path";
import type { ConnectionOptions } from "mysql2/promise";
import { DatabaseTransportError } from "./errors.js";

const RESERVED_DATABASES = new Set(["mysql", "sys", "performance_schema", "information_schema"]);
const DATABASE_NAME_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
const DNS_LABEL_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;
const NUMERIC_OR_HEX_LABEL = /^(?:[0-9]+|0[xX][0-9a-fA-F]+)$/;
const ASCII_DECIMAL_PORT = /^[0-9]{1,5}$/;
const MAX_UNIX_SOCKET_BYTES = 104;
const DEFAULT_MYSQL_PORT = 3306;
const DEFAULT_CONNECT_TIMEOUT_MS = 5000;

export interface TcpTlsOptions {
  readonly ca: string | Buffer | readonly (string | Buffer)[];
  readonly rejectUnauthorized?: true;
  readonly verifyIdentity?: true;
  readonly minVersion?: "TLSv1.2" | "TLSv1.3";
}

export interface TcpUrlTransportInput {
  readonly mode: "tcp";
  readonly url: string;
  readonly ssl: TcpTlsOptions;
  readonly connectTimeoutMs?: number;
}

export interface TcpExplicitTransportInput {
  readonly mode: "tcp";
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password?: string;
  readonly ssl: TcpTlsOptions;
  readonly connectTimeoutMs?: number;
}

export interface SocketTransportInput {
  readonly mode: "socket";
  readonly socketPath: string;
  readonly database: string;
  readonly user: string;
  readonly password?: string;
  readonly connectTimeoutMs?: number;
}

export type DatabaseTransportInput =
  TcpUrlTransportInput | TcpExplicitTransportInput | SocketTransportInput;

export interface ValidatedSslOptions {
  readonly ca: string | Buffer | Buffer[];
  readonly rejectUnauthorized: true;
  readonly verifyIdentity: true;
  readonly minVersion: "TLSv1.2" | "TLSv1.3";
}

export type ValidatedConnectionOptions = ConnectionOptions & {
  readonly database: string;
  readonly user: string;
  readonly multipleStatements: false;
  readonly supportBigNumbers: true;
  readonly bigNumberStrings: true;
  readonly namedPlaceholders: false;
  readonly timezone: "Z";
  readonly connectTimeout: number;
  readonly ssl?: ValidatedSslOptions;
};

export function validateDatabaseName(database: string): string {
  if (
    typeof database !== "string" ||
    !DATABASE_NAME_PATTERN.test(database) ||
    RESERVED_DATABASES.has(database)
  ) {
    throw new DatabaseTransportError("INVALID_DATABASE", "database name is invalid or reserved");
  }
  return database;
}

export function validatePort(port: number): number {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DatabaseTransportError(
      "INVALID_PORT",
      "TCP port must be an integer between 1 and 65535",
    );
  }
  return port;
}

export function validateConnectTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) {
    return DEFAULT_CONNECT_TIMEOUT_MS;
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) {
    throw new DatabaseTransportError(
      "INVALID_TIMEOUT",
      "connectTimeoutMs must be an integer between 100 and 60000",
    );
  }
  return timeoutMs;
}

/**
 * Require an explicit DNS hostname for TCP connections.
 * Rejects IPv4 literals, IPv6 literals, short-form IPv4, and decimal/octal/hex numeric aliases
 * before any socket or TLS handshake is attempted.
 */
export function validateDnsHostname(rawHost: string): string {
  if (typeof rawHost !== "string" || rawHost.length === 0 || rawHost.length > 253) {
    throw new DatabaseTransportError(
      "INVALID_HOSTNAME",
      "TCP host must be a non-empty DNS hostname",
    );
  }
  if (/[\s\u0000-\u001f\u007f[\]:/%\\]/.test(rawHost)) {
    throw new DatabaseTransportError(
      "IP_OR_INVALID_HOSTNAME",
      "TCP host must be a plain DNS hostname without brackets, IPv6 colons, or whitespace",
    );
  }
  if (rawHost.startsWith(".") || rawHost.endsWith(".")) {
    throw new DatabaseTransportError(
      "INVALID_HOSTNAME",
      "TCP host must not start or end with a dot",
    );
  }
  if (isIP(rawHost) !== 0) {
    throw new DatabaseTransportError(
      "IP_LITERAL_FORBIDDEN",
      "TCP host must be an explicit DNS hostname; IP address literals are forbidden",
    );
  }
  const labels = rawHost.split(".");
  if (labels.some((label) => !DNS_LABEL_PATTERN.test(label))) {
    throw new DatabaseTransportError("INVALID_HOSTNAME", "TCP host contains an invalid DNS label");
  }
  // Reject all-numeric / hex / octal IPv4 aliases (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1).
  if (labels.every((label) => NUMERIC_OR_HEX_LABEL.test(label))) {
    throw new DatabaseTransportError(
      "NUMERIC_HOST_ALIAS_FORBIDDEN",
      "TCP host must be an explicit DNS hostname; numeric IP aliases are forbidden",
    );
  }
  const lastLabel = labels[labels.length - 1];
  if (lastLabel === undefined || NUMERIC_OR_HEX_LABEL.test(lastLabel)) {
    throw new DatabaseTransportError(
      "NUMERIC_TLD_FORBIDDEN",
      "TCP host must end with a non-numeric DNS label",
    );
  }
  return rawHost.toLowerCase();
}

function validateCaMaterial(ca: unknown): string | Buffer | Buffer[] {
  const isPemCert = (entry: unknown): entry is string | Buffer => {
    if (typeof entry === "string") {
      return (
        entry.includes("-----BEGIN CERTIFICATE-----") && entry.includes("-----END CERTIFICATE-----")
      );
    }
    if (Buffer.isBuffer(entry)) {
      const text = entry.toString("ascii");
      return (
        text.includes("-----BEGIN CERTIFICATE-----") && text.includes("-----END CERTIFICATE-----")
      );
    }
    return false;
  };

  if (Array.isArray(ca)) {
    if (ca.length === 0 || !ca.every(isPemCert)) {
      throw new DatabaseTransportError(
        "TLS_CA_REQUIRED",
        "TCP TLS requires at least one non-empty PEM CA certificate",
      );
    }
    return ca.map((entry) => (Buffer.isBuffer(entry) ? entry : Buffer.from(entry, "utf8")));
  }
  if (!isPemCert(ca)) {
    throw new DatabaseTransportError(
      "TLS_CA_REQUIRED",
      "TCP TLS requires a non-empty PEM CA certificate",
    );
  }
  return ca;
}

export function validateTcpTls(ssl: unknown): ValidatedSslOptions {
  if (typeof ssl !== "object" || ssl === null) {
    throw new DatabaseTransportError(
      "TLS_REQUIRED",
      "TCP connections require explicit TLS configuration; plaintext fallback is forbidden",
    );
  }
  const record = ssl as Record<string, unknown>;
  if (
    "rejectUnauthorized" in record &&
    record.rejectUnauthorized !== undefined &&
    record.rejectUnauthorized !== true
  ) {
    throw new DatabaseTransportError(
      "TLS_VERIFICATION_REQUIRED",
      "TCP TLS requires rejectUnauthorized: true",
    );
  }
  if (
    "verifyIdentity" in record &&
    record.verifyIdentity !== undefined &&
    record.verifyIdentity !== true
  ) {
    throw new DatabaseTransportError(
      "TLS_IDENTITY_REQUIRED",
      "TCP TLS requires verifyIdentity: true",
    );
  }
  const minVersion = record.minVersion === undefined ? "TLSv1.2" : record.minVersion;
  if (minVersion !== "TLSv1.2" && minVersion !== "TLSv1.3") {
    throw new DatabaseTransportError(
      "TLS_VERSION_INVALID",
      "TCP TLS minVersion must be TLSv1.2 or TLSv1.3",
    );
  }
  const ca = validateCaMaterial(record.ca);
  return {
    ca,
    rejectUnauthorized: true,
    verifyIdentity: true,
    minVersion,
  };
}

export function validateSocketPath(socketPath: string): string {
  if (typeof socketPath !== "string" || socketPath.length === 0 || socketPath.includes("\0")) {
    throw new DatabaseTransportError("INVALID_SOCKET_PATH", "Unix socket path must be non-empty");
  }
  if (!path.posix.isAbsolute(socketPath)) {
    throw new DatabaseTransportError(
      "INVALID_SOCKET_PATH",
      "Unix socket path must be an absolute path",
    );
  }
  const segments = socketPath.split("/");
  if (segments.includes("..") || segments.includes(".")) {
    throw new DatabaseTransportError(
      "INVALID_SOCKET_PATH",
      "Unix socket path must not contain relative segments",
    );
  }
  if (path.posix.normalize(socketPath) !== socketPath || socketPath.endsWith("/")) {
    throw new DatabaseTransportError("INVALID_SOCKET_PATH", "Unix socket path must be canonical");
  }
  if (Buffer.byteLength(socketPath, "utf8") >= MAX_UNIX_SOCKET_BYTES) {
    throw new DatabaseTransportError(
      "SOCKET_PATH_TOO_LONG",
      `Unix socket path must be shorter than ${MAX_UNIX_SOCKET_BYTES} UTF-8 bytes`,
    );
  }
  return socketPath;
}

/**
 * Extract the raw authority host before WHATWG URL normalization so numeric IPv4 aliases
 * (e.g. 2130706433, 0x7f000001, 0177.0.0.1) and bracketed IPv6 literals are always rejected.
 */
function extractRawAuthorityHost(rawUrl: string): string {
  if (!rawUrl.startsWith("mysql://")) {
    throw new DatabaseTransportError(
      "INVALID_URL_SCHEME",
      "DATABASE_URL must use the mysql: scheme",
    );
  }
  const rest = rawUrl.slice("mysql://".length);
  const authorityEnd = rest.search(/[/?#]/);
  const authority = authorityEnd === -1 ? rest : rest.slice(0, authorityEnd);
  const atIndex = authority.lastIndexOf("@");
  const hostPort = atIndex === -1 ? authority : authority.slice(atIndex + 1);
  if (hostPort.length === 0) {
    throw new DatabaseTransportError("INVALID_URL_HOST", "DATABASE_URL must specify a DNS host");
  }
  if (hostPort.startsWith("[")) {
    throw new DatabaseTransportError(
      "IP_LITERAL_FORBIDDEN",
      "TCP host must be an explicit DNS hostname; IPv6 address literals are forbidden",
    );
  }
  const colonIndex = hostPort.indexOf(":");
  if (colonIndex === -1) {
    return hostPort;
  }
  const portText = hostPort.slice(colonIndex + 1);
  if (!ASCII_DECIMAL_PORT.test(portText)) {
    throw new DatabaseTransportError(
      "INVALID_PORT",
      "DATABASE_URL port must be a valid decimal port",
    );
  }
  return hostPort.slice(0, colonIndex);
}

function parseValidatedTcpUrl(rawUrl: string): {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password?: string;
} {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) {
    throw new DatabaseTransportError("INVALID_URL", "DATABASE_URL must be a non-empty string");
  }
  // Never include rawUrl or credentials in thrown error messages.
  const rawHost = extractRawAuthorityHost(rawUrl);
  const validatedRawHost = validateDnsHostname(rawHost);

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new DatabaseTransportError("INVALID_URL", "DATABASE_URL could not be parsed");
  }
  if (parsed.protocol !== "mysql:") {
    throw new DatabaseTransportError(
      "INVALID_URL_SCHEME",
      "DATABASE_URL must use the mysql: scheme",
    );
  }
  if (parsed.search.length > 0 || rawUrl.includes("?")) {
    throw new DatabaseTransportError(
      "URL_QUERY_FORBIDDEN",
      "DATABASE_URL query options are forbidden and cannot override transport or TLS settings",
    );
  }
  if (parsed.hash.length > 0 || rawUrl.includes("#")) {
    throw new DatabaseTransportError(
      "URL_FRAGMENT_FORBIDDEN",
      "DATABASE_URL must not contain a fragment",
    );
  }
  const validatedParsedHost = validateDnsHostname(parsed.hostname);
  if (validatedParsedHost !== validatedRawHost) {
    throw new DatabaseTransportError(
      "HOSTNAME_MISMATCH",
      "DATABASE_URL host did not normalize identically to a valid DNS hostname",
    );
  }
  const port = parsed.port.length > 0 ? validatePort(Number(parsed.port)) : DEFAULT_MYSQL_PORT;
  if (
    !parsed.pathname.startsWith("/") ||
    parsed.pathname.length <= 1 ||
    parsed.pathname.indexOf("/", 1) !== -1
  ) {
    throw new DatabaseTransportError(
      "INVALID_DATABASE",
      "DATABASE_URL path must name a single database",
    );
  }
  let database: string;
  let user: string;
  let password: string;
  try {
    database = validateDatabaseName(decodeURIComponent(parsed.pathname.slice(1)));
    user = decodeURIComponent(parsed.username);
    password = decodeURIComponent(parsed.password);
  } catch (error) {
    if (error instanceof DatabaseTransportError) {
      throw error;
    }
    throw new DatabaseTransportError(
      "INVALID_URL_ENCODING",
      "DATABASE_URL contains invalid percent-encoding",
    );
  }
  if (user.length === 0) {
    throw new DatabaseTransportError("INVALID_USER", "DATABASE_URL must specify a database user");
  }
  return password.length > 0
    ? { host: validatedParsedHost, port, database, user, password }
    : { host: validatedParsedHost, port, database, user };
}

/**
 * Build fail-closed mysql2 connection options enforcing ADR 0300 D1:
 * - TCP requires an explicit DNS hostname (no IPv4/IPv6 literals or numeric aliases),
 *   verified TLS (explicit CA, rejectUnauthorized: true, verifyIdentity: true), and no
 *   URL query overrides or plaintext fallback.
 * - Unix socket access is permitted only when explicitly selected via mode: "socket".
 * - multipleStatements is always false; supportBigNumbers and bigNumberStrings are always true.
 */
export function buildConnectionOptions(input: DatabaseTransportInput): ValidatedConnectionOptions {
  if (typeof input !== "object" || input === null) {
    throw new DatabaseTransportError(
      "INVALID_TRANSPORT",
      "transport configuration must be an object",
    );
  }
  const connectTimeout = validateConnectTimeout(input.connectTimeoutMs);
  const common = {
    multipleStatements: false as const,
    supportBigNumbers: true as const,
    bigNumberStrings: true as const,
    namedPlaceholders: false as const,
    timezone: "Z" as const,
    connectTimeout,
  };

  if (input.mode === "socket") {
    const socketPath = validateSocketPath(input.socketPath);
    const database = validateDatabaseName(input.database);
    if (typeof input.user !== "string" || input.user.length === 0) {
      throw new DatabaseTransportError(
        "INVALID_USER",
        "socket transport requires a non-empty user",
      );
    }
    const options: ValidatedConnectionOptions = {
      ...common,
      socketPath,
      database,
      user: input.user,
      ...(input.password !== undefined ? { password: input.password } : {}),
    };
    return options;
  }

  if (input.mode === "tcp") {
    const ssl = validateTcpTls(input.ssl);
    if ("url" in input) {
      const parsed = parseValidatedTcpUrl(input.url);
      return {
        ...common,
        host: parsed.host,
        port: parsed.port,
        database: parsed.database,
        user: parsed.user,
        ...(parsed.password !== undefined ? { password: parsed.password } : {}),
        ssl,
      };
    }
    const host = validateDnsHostname(input.host);
    const port = validatePort(input.port);
    const database = validateDatabaseName(input.database);
    if (typeof input.user !== "string" || input.user.length === 0) {
      throw new DatabaseTransportError("INVALID_USER", "TCP transport requires a non-empty user");
    }
    return {
      ...common,
      host,
      port,
      database,
      user: input.user,
      ...(input.password !== undefined ? { password: input.password } : {}),
      ssl,
    };
  }

  throw new DatabaseTransportError(
    "INVALID_TRANSPORT_MODE",
    'transport mode must be explicitly "tcp" or "socket"',
  );
}
