export {
  DatabaseAdmissionError,
  DatabaseError,
  DatabaseTransportError,
  MigrationFencedError,
  PreparedStatementError,
  Uint64Error,
} from "./errors.js";

export { checkedIncrementUint64, formatUint64, MAX_UINT64, parseUint64 } from "./counters.js";

export {
  buildConnectionOptions,
  validateConnectTimeout,
  validateDatabaseName,
  validateDnsHostname,
  validatePort,
  validateSocketPath,
  validateTcpTls,
  type DatabaseTransportInput,
  type SocketTransportInput,
  type TcpExplicitTransportInput,
  type TcpTlsOptions,
  type TcpUrlTransportInput,
  type ValidatedConnectionOptions,
  type ValidatedSslOptions,
} from "./transport.js";

export {
  Mysql2DatabaseSession,
  openDatabaseConnection,
  type ExecuteResult,
  type OpenConnectionOverrides,
  type SqlExecutor,
  type SqlParameter,
  type SqlRow,
} from "./client.js";

export {
  verifyStorageAdmission,
  type AdmissionIsolationReason,
  type StorageAdmissionRequest,
  type StorageAdmissionResult,
} from "./admission.js";

export {
  defaultMigrationsDir,
  loadMigrations,
  MARIADB_ENGINE_VERSION,
  MIGRATION_0001_BINARY_SET,
  MIGRATION_0001_CATALOG_MANIFEST,
  MIGRATION_0001_DIGEST,
  MIGRATION_0001_FILENAME,
  MIGRATION_0001_TABLES,
  MIGRATION_0002_BINARY_SET,
  MIGRATION_0002_DIGEST,
  MIGRATION_0002_FILENAME,
  MIGRATION_0002_STEP_POSTCONDITIONS,
  MIGRATIONS,
  MYSQL_ENGINE_VERSION,
  parseSqlStatements,
  sha256HexUpper,
  SUPPORTED_ENGINE_VERSIONS,
  type EngineFamily,
  type ExpectedCheckConstraint,
  type ExpectedColumn,
  type ExpectedForeignKey,
  type ExpectedIndex,
  type LoadedMigration,
  type MigrationDefinition,
  type MigrationStepPostcondition,
} from "./migrations.js";

export {
  fingerprintShowCreateTable,
  runMigrations,
  type MigrationMode,
  type MigrationRunOptions,
  type MigrationRunResult,
} from "./runner.js";

export { parseCliArgs, runCli, type ParsedCliConfig } from "./cli.js";
