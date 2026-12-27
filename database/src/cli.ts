#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabaseConnection } from "./client.js";
import { DatabaseError, DatabaseTransportError } from "./errors.js";
import { runMigrations, type MigrationMode } from "./runner.js";
import {
  buildConnectionOptions,
  validateDatabaseName,
  validateSocketPath,
  type DatabaseTransportInput,
} from "./transport.js";

const GENERATION_HEX = /^[0-9a-f]{32}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,63}$/;

export interface ParsedCliConfig {
  readonly transport: DatabaseTransportInput;
  readonly database: string;
  readonly generation: string;
  readonly mode: MigrationMode;
  readonly targetVersion: 1 | 2;
  readonly requireEngineCatalogManifest: boolean;
  readonly dumpCatalogManifest: boolean;
}

export function parseCliArgs(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  readFile: (filePath: string) => Buffer = (filePath) => fs.readFileSync(filePath),
): ParsedCliConfig {
  if (env.MYSQL_PWD !== undefined) {
    throw new DatabaseTransportError(
      "MYSQL_PWD_FORBIDDEN",
      "MYSQL_PWD environment variable must not be set",
    );
  }

  let mode: MigrationMode | undefined;
  let transportKind: "socket" | "tcp" | undefined;
  let socketPath: string | undefined;
  let urlEnv: string | undefined;
  let caFile: string | undefined;
  let user: string | undefined;
  let database: string | undefined;
  let generation: string | undefined;
  let targetVersion: 1 | 2 = 2;
  let requireEngineCatalogManifest = false;
  let dumpCatalogManifest = false;

  const takeValue = (index: number, flag: string): string => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new DatabaseTransportError("INVALID_CLI_ARGS", `flag ${flag} requires a value`);
    }
    return next;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case "--mode": {
        const val = takeValue(i, arg);
        i++;
        if (val !== "verify" && val !== "apply") {
          throw new DatabaseTransportError(
            "INVALID_CLI_ARGS",
            '--mode must be "verify" or "apply"',
          );
        }
        mode = val;
        break;
      }
      case "--transport": {
        const val = takeValue(i, arg);
        i++;
        if (val !== "socket" && val !== "tcp") {
          throw new DatabaseTransportError(
            "INVALID_CLI_ARGS",
            '--transport must be "socket" or "tcp"',
          );
        }
        transportKind = val;
        break;
      }
      case "--socket":
        socketPath = takeValue(i, arg);
        i++;
        break;
      case "--url-env":
        urlEnv = takeValue(i, arg);
        i++;
        break;
      case "--ca-file":
        caFile = takeValue(i, arg);
        i++;
        break;
      case "--user":
        user = takeValue(i, arg);
        i++;
        break;
      case "--database":
        database = takeValue(i, arg);
        i++;
        break;
      case "--generation":
        generation = takeValue(i, arg);
        i++;
        break;
      case "--target-version": {
        const val = takeValue(i, arg);
        i++;
        if (val !== "1" && val !== "2") {
          throw new DatabaseTransportError("INVALID_CLI_ARGS", "--target-version must be 1 or 2");
        }
        targetVersion = val === "1" ? 1 : 2;
        break;
      }
      case "--require-engine-manifest":
        requireEngineCatalogManifest = true;
        break;
      case "--dump-catalog-manifest":
        dumpCatalogManifest = true;
        break;
      default:
        throw new DatabaseTransportError("INVALID_CLI_ARGS", "unrecognized CLI argument");
    }
  }

  if (!mode) {
    throw new DatabaseTransportError("INVALID_CLI_ARGS", "--mode is required");
  }
  if (!transportKind) {
    throw new DatabaseTransportError("INVALID_CLI_ARGS", "--transport is required");
  }
  if (!generation || !GENERATION_HEX.test(generation)) {
    throw new DatabaseTransportError(
      "INVALID_CLI_ARGS",
      "--generation must be 32 lowercase hexadecimal characters",
    );
  }

  if (transportKind === "socket") {
    if (urlEnv !== undefined || caFile !== undefined) {
      throw new DatabaseTransportError(
        "INVALID_CLI_ARGS",
        "--url-env and --ca-file are not valid with --transport socket",
      );
    }
    if (!socketPath || !database || !user) {
      throw new DatabaseTransportError(
        "INVALID_CLI_ARGS",
        "--transport socket requires --socket, --database, and --user",
      );
    }
    const validatedSocket = validateSocketPath(socketPath);
    const validatedDb = validateDatabaseName(database);
    const transport: DatabaseTransportInput = {
      mode: "socket",
      socketPath: validatedSocket,
      database: validatedDb,
      user,
    };
    buildConnectionOptions(transport);
    return {
      transport,
      database: validatedDb,
      generation,
      mode,
      targetVersion,
      requireEngineCatalogManifest,
      dumpCatalogManifest,
    };
  }

  if (socketPath !== undefined) {
    throw new DatabaseTransportError(
      "INVALID_CLI_ARGS",
      "--socket is not valid with --transport tcp",
    );
  }
  if (!urlEnv || !ENV_NAME_PATTERN.test(urlEnv)) {
    throw new DatabaseTransportError(
      "INVALID_CLI_ARGS",
      "--transport tcp requires --url-env naming an environment variable holding DATABASE_URL",
    );
  }
  const url = env[urlEnv];
  if (!url) {
    throw new DatabaseTransportError(
      "INVALID_CLI_ARGS",
      `environment variable ${urlEnv} is missing or empty`,
    );
  }
  if (!caFile || !path.posix.isAbsolute(caFile)) {
    throw new DatabaseTransportError(
      "INVALID_CLI_ARGS",
      "--transport tcp requires an absolute --ca-file path",
    );
  }
  let caBytes: Buffer;
  try {
    caBytes = readFile(caFile);
  } catch {
    throw new DatabaseTransportError("TLS_CA_UNREADABLE", "could not read TLS CA certificate file");
  }
  const transport: DatabaseTransportInput = {
    mode: "tcp",
    url,
    ssl: {
      ca: caBytes,
      rejectUnauthorized: true,
      verifyIdentity: true,
    },
  };
  const validatedOptions = buildConnectionOptions(transport);
  if (database !== undefined && database !== validatedOptions.database) {
    throw new DatabaseTransportError(
      "INVALID_CLI_ARGS",
      "--database does not match database in connection URL",
    );
  }
  return {
    transport,
    database: validatedOptions.database,
    generation,
    mode,
    targetVersion,
    requireEngineCatalogManifest,
    dumpCatalogManifest,
  };
}

export async function runCli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  stdout: (line: string) => void = (line) => console.log(line),
  stderr: (line: string) => void = (line) => console.error(line),
): Promise<number> {
  try {
    const parsed = parseCliArgs(argv, env);
    const session = await openDatabaseConnection(parsed.transport);
    try {
      const result = await runMigrations(session, {
        database: parsed.database,
        generation: parsed.generation,
        mode: parsed.mode,
        targetVersion: parsed.targetVersion,
        requireEngineCatalogManifest: parsed.requireEngineCatalogManifest,
        captureCatalogDigests: parsed.dumpCatalogManifest,
      });
      stdout(JSON.stringify(result));
      return 0;
    } finally {
      await session.close().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof DatabaseError) {
      stderr(`migration fenced [${error.code}]: ${error.message}`);
      return 1;
    }
    stderr("migration fenced [UNEXPECTED_ERROR]: internal failure");
    return 1;
  }
}

// Node 24.0 and 24.1 predate import.meta.main. Resolve npm's bin link there too.
const isDirectEntry =
  import.meta.main ??
  (process.argv[1] !== undefined &&
    fs.existsSync(process.argv[1]) &&
    fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url));

if (isDirectEntry) {
  runCli(process.argv.slice(2), process.env).then((code) => {
    process.exitCode = code;
  });
}
