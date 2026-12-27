import type { Duplex } from "node:stream";
import mysql from "mysql2/promise";
import type { Connection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { formatUint64 } from "./counters.js";
import { DatabaseTransportError, PreparedStatementError } from "./errors.js";
import { buildConnectionOptions, type DatabaseTransportInput } from "./transport.js";

export type SqlParameter = string | number | bigint | Buffer | Uint8Array | null;
export type SqlRow = Readonly<Record<string, unknown>>;

export interface ExecuteResult {
  readonly rows: readonly SqlRow[];
  readonly affectedRows: number;
  /** Protocol flags from an OK packet. Row sets do not expose these flags. */
  readonly serverStatus?: number;
}

/**
 * Narrow SQL session contract enforcing ADR 0300 D1:
 * - execute() runs prepared statements for all statements that take values.
 * - executeStatic() runs only vetted, parameterless DDL/protocol statements without placeholders.
 */
export interface SqlExecutor {
  execute(sql: string, params?: readonly SqlParameter[]): Promise<ExecuteResult>;
  executeStatic(sql: string): Promise<ExecuteResult>;
  close(): Promise<void>;
}

interface Mysql2ExecutableConnection {
  execute(
    sql: string,
    values?: readonly (string | number | Buffer | null)[],
  ): Promise<[RowDataPacket[] | RowDataPacket[][] | ResultSetHeader, unknown]>;
  query(sql: string): Promise<[RowDataPacket[] | RowDataPacket[][] | ResultSetHeader, unknown]>;
  end(): Promise<void>;
}

function normalizeSqlParameters(
  params: readonly SqlParameter[],
): (string | number | Buffer | null)[] {
  return params.map((param) => {
    if (typeof param === "bigint") {
      return formatUint64(param, "sqlParameter");
    }
    if (param instanceof Uint8Array && !Buffer.isBuffer(param)) {
      return Buffer.from(param.buffer, param.byteOffset, param.byteLength);
    }
    return param;
  });
}

function normalizeDriverResult(
  result: RowDataPacket[] | RowDataPacket[][] | ResultSetHeader,
): ExecuteResult {
  if (Array.isArray(result)) {
    const rows = result.filter(
      (entry): entry is RowDataPacket =>
        typeof entry === "object" && entry !== null && !Array.isArray(entry),
    );
    return { rows, affectedRows: 0 };
  }
  const affectedRows =
    typeof result === "object" && result !== null && typeof result.affectedRows === "number"
      ? result.affectedRows
      : 0;
  return { rows: [], affectedRows, serverStatus: result.serverStatus };
}

function assertSingleStatement(sql: string): string {
  if (typeof sql !== "string") {
    throw new PreparedStatementError("INVALID_SQL", "SQL statement must be a string");
  }
  const trimmed = sql.trim();
  if (trimmed.length === 0) {
    throw new PreparedStatementError("EMPTY_SQL", "SQL statement must not be empty");
  }
  if (trimmed.includes(";")) {
    throw new PreparedStatementError(
      "MULTIPLE_STATEMENTS_FORBIDDEN",
      "SQL statement must not contain semicolons or multiple statements",
    );
  }
  return trimmed;
}

/**
 * Session wrapper over a mysql2/promise connection.
 * All value-bearing queries run via binary prepared statements (connection.execute()).
 */
export class Mysql2DatabaseSession implements SqlExecutor {
  readonly #connection: Mysql2ExecutableConnection;

  constructor(connection: Mysql2ExecutableConnection) {
    this.#connection = connection;
  }

  async execute(sql: string, params: readonly SqlParameter[] = []): Promise<ExecuteResult> {
    const single = assertSingleStatement(sql);
    const bound = normalizeSqlParameters(params);
    const [result] = await this.#connection.execute(single, bound);
    return normalizeDriverResult(result);
  }

  async executeStatic(sql: string): Promise<ExecuteResult> {
    const single = assertSingleStatement(sql);
    if (single.includes("?")) {
      throw new PreparedStatementError(
        "PLACEHOLDERS_REQUIRE_EXECUTE",
        "statements with placeholders must use execute(), not executeStatic()",
      );
    }
    const [result] = await this.#connection.query(single);
    return normalizeDriverResult(result);
  }

  async close(): Promise<void> {
    await this.#connection.end();
  }
}

export interface OpenConnectionOverrides {
  /** TCP-only stream factory for local TLS verification tests; host/SSL checks still apply. */
  readonly streamFactory?: () => Duplex;
}

/**
 * Open a validated mysql2 connection.
 * Refuses to connect on invalid transport/TLS settings and never logs or echoes credentials.
 */
export async function openDatabaseConnection(
  input: DatabaseTransportInput,
  overrides?: OpenConnectionOverrides,
): Promise<Mysql2DatabaseSession> {
  const options = buildConnectionOptions(input);
  try {
    const streamFactory = overrides?.streamFactory;
    if (options.socketPath !== undefined && streamFactory !== undefined) {
      throw new DatabaseTransportError(
        "SOCKET_STREAM_FORBIDDEN",
        "socket connections cannot override the validated socket path",
      );
    }
    const connectionOptions =
      streamFactory === undefined ? options : { ...options, stream: streamFactory };
    const connection: Connection = await mysql.createConnection(connectionOptions);
    return new Mysql2DatabaseSession(connection as unknown as Mysql2ExecutableConnection);
  } catch (error) {
    if (error instanceof DatabaseTransportError) {
      throw error;
    }
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof (error as { code?: unknown }).code === "string"
        ? (error as { code: string }).code
        : "CONNECTION_FAILED";
    throw new DatabaseTransportError(
      code,
      `database connection failed (${code}); credentials and endpoint details redacted`,
    );
  }
}
