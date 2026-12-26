import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MigrationFencedError } from "./errors.js";

export const MYSQL_ENGINE_VERSION = "8.4.11";
export const MARIADB_ENGINE_VERSION = "11.4.13-MariaDB-ubu2404";

export type EngineFamily = "mysql" | "mariadb";

export const SUPPORTED_ENGINE_VERSIONS: Readonly<Record<string, EngineFamily>> = Object.freeze({
  [MYSQL_ENGINE_VERSION]: "mysql",
  [MARIADB_ENGINE_VERSION]: "mariadb",
});

export const MIGRATION_0001_FILENAME = "0001_initial_innodb.sql";
export const MIGRATION_0001_DIGEST =
  "045A76201BD00C399905A7E19B4F50C74DD141D00CA06EDED8F3225C91987F8D";
export const MIGRATION_0001_BINARY_SET = "schema-v1";

export const MIGRATION_0002_FILENAME = "0002_storage_and_migration_journal.sql";
export const MIGRATION_0002_DIGEST =
  "4117EB988ED80F899CF840484BC7BE1542D80649B63CD250A01961666D4EDC03";
export const MIGRATION_0002_BINARY_SET = "schema-v2";

/**
 * Exact SHOW CREATE TABLE SHA-256 catalog manifest for migration 0001, matching
 * database/verify_initial_schema.py byte-for-byte.
 */
export const MIGRATION_0001_CATALOG_MANIFEST: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    [MYSQL_ENGINE_VERSION]: Object.freeze([
      "4FCD0CF0827DA59D16B1DF27990E3D9EC5EA5A09830F80970993CB5F95E57469",
      "34DA97FFF732FFD97B74C0CEB14D332845E81CAD2173464E0DC890830C208A15",
      "A50B72F3F01FE90A320F32A55D5C12856DD4B54DF612E3B044EF812B5B3C6766",
      "6F7ED92439316013FCE92BC3D01A570F9C3C68CFBBB87CBA0F1E5555F8717373",
      "C74C78F517027A5C329A85B603AA73509A103425AE8D760262AE508C4D4B249D",
      "642DEED641043EFED0809CA5C6A3CC4A2284F1F8D47DD37B138BBD5CDCFF1273",
      "EA7F1DFDF1FFD319B29A2F2A19F095E8756DEDEAEC77D86E4D20AE62F855B31D",
      "47691CB705CC72CBEEE2B7E3C4A6D73676D654AFE3B502EDC395BA20A52AE60B",
      "58880E91626BEA9774D79072310E41A135A4BE673CF9F518F2F1978585F99575",
      "EC2607AD8FB1A8581082D506F25C80BFCD73A4391C1701AF36D3512D4B22F67A",
      "91F2CD387DF8069F183E4794EF6EF6926FF32A317751F7A41C97A9C4C6A91E1F",
      "92989952F9436136AA81C956E2D48AB9117FE3F227E22C39BB7F8698940A7837",
      "863F24EF6F6980B74CF8BAA7C61F6AFB7BE11722CD5177DCAEE5B8FD5D06F26F",
      "29AC9BBD5856D85E6CCB4E4CC9935E9A355B47BD07FF48A9D02ACD8B446380FD",
      "533EA193F89B63A96C1C1D945FE294AE948FB352DCCF93EE5F24A99F61716801",
      "471BF96F4698422B6486DF18FC3780F08EC52C41E0D8F6686946ACE22B39096D",
      "36DBDF236CA622860110545E7892BEBE5F6AB0DD0707F6F3C342798C50B0B16A",
      "930FB1DB753F191B6C612557B39F535F549D74989F9AB06B6C5D1217FBF08F9D",
      "4A56CC1006768E19A25221AB914D8724694EDD98112E6044990FA2182E44A389",
      "1B13CB35315269884C79BC48A4CCDDD31117A0C8D22CEC750B433D1B79AD73B0",
    ]),
    [MARIADB_ENGINE_VERSION]: Object.freeze([
      "0049BB06E457F176C2831C052A507A76F6FFE852D1D989F31094C2DBB85D1A21",
      "6ADA6BE60E3F4D55A2748265B2ADA54805C4F258897FB64091759A7B00736B28",
      "CF90EDDB1753443999193EEF98A31D8FC6201C8CC53B2F63A6B681907C90B437",
      "6F7ED92439316013FCE92BC3D01A570F9C3C68CFBBB87CBA0F1E5555F8717373",
      "297B6E8C61D9781B7B86559654F01601D74D46A9EDB17D5E81CF6D1570D8EB98",
      "2F44178BA498D3C15ED141FD8F40C4D41E1818BA90FD9AB98D04AFDFFAF5FD01",
      "DB8DAC28331F2B7803B2900A94629E07D843629A54C94CAB81932E9EA172DD13",
      "FE89D93A3BCC7980DE04E65418865E69009BDB0FBD28B909302923DA63C3D1A1",
      "24A705584E4F63D738C2AB41F943B85B02FD46D274601DDD6DCD2A1694302333",
      "3F02274BAB616216319CF4D1EC8CAC0DD04F44F36FEB8D0B52A84996E8CE01FA",
      "0EF4594340E345BBEB657358769799B6B893E9145BAA56BE3442000D4927CE42",
      "B3F95D2EA9BCB1E18A967F9236771EE00DDEE74ED848DA9BA56BBCE885A58DC5",
      "EBF3AA98317809DDD6A57CC623C0CA9C8EBC58B4BFA26F0CD78718CDCCE7909B",
      "66966CDE5F7A449B9DF16EB7EF98B984732D8D957935560A71CD3E646F5CC8A6",
      "FC343B0C3C05179A36FD19FC92A3E8B0384BE16D39625AA56A52C77DCE5F20C3",
      "F209F6A25919090109C5AD121F88AA851CA1EBD64272734F15627770697A2A5A",
      "36DBDF236CA622860110545E7892BEBE5F6AB0DD0707F6F3C342798C50B0B16A",
      "B6D265C0D0B30944A9AD1C22B3F0D00AF80C23FF35DA2C90ED823B27AB6711E4",
      "3FE0B5B47545515565427E593486EEF6B4E995F3D3BF20B9D016ED27DC612B41",
      "C4A91D033E1109D3D46D3B361B2FD2F6C0938E370F66E5F0ED58A677030C35C7",
    ]),
  });

export const MIGRATION_0001_TABLES: readonly string[] = Object.freeze([
  "accepted_events",
  "asset_pins",
  "assets",
  "audit_events",
  "board_policy_rules",
  "boards",
  "channel_defaults",
  "deletion_jobs",
  "guilds",
  "lineages",
  "outbox",
  "receipt_coverage",
  "receipt_coverage_lineages",
  "receipts",
  "schema_installation",
  "snapshot_assets",
  "snapshots",
]);

export interface ExpectedColumn {
  readonly table: string;
  readonly name: string;
  readonly dataType: string;
  readonly nullable: boolean;
  readonly columnTypeContains?: string;
}

export interface ExpectedIndex {
  readonly table: string;
  readonly name: string;
  readonly columns: readonly string[];
  readonly unique: boolean;
}

export interface ExpectedForeignKey {
  readonly table: string;
  readonly name: string;
  readonly columns: readonly string[];
  readonly referencedTable: string;
  readonly referencedColumns: readonly string[];
}

export interface ExpectedCheckConstraint {
  readonly table: string;
  readonly name: string;
}

export interface MigrationStepPostcondition {
  readonly stepNumber: number;
  readonly targetTable: string;
  readonly createsTable: boolean;
  readonly columns: readonly ExpectedColumn[];
  readonly indexes: readonly ExpectedIndex[];
  readonly foreignKeys: readonly ExpectedForeignKey[];
  readonly checkConstraints: readonly ExpectedCheckConstraint[];
}

export interface MigrationDefinition {
  readonly id: number;
  readonly sourceVersion: number;
  readonly targetVersion: number;
  readonly filename: string;
  readonly digest: string;
  readonly compatibleBinarySet: string;
  readonly totalSteps: number;
  /**
   * Exact per-engine SHOW CREATE TABLE SHA-256 digests when captured from live supported engines.
   */
  readonly engineCatalogManifests: Readonly<Record<string, readonly string[]>>;
  readonly stepPostconditions: readonly MigrationStepPostcondition[];
}

export const MIGRATION_0002_STEP_POSTCONDITIONS: readonly MigrationStepPostcondition[] =
  Object.freeze([
    {
      stepNumber: 1,
      targetTable: "schema_migrations",
      createsTable: true,
      columns: [
        { table: "schema_migrations", name: "migration_id", dataType: "smallint", nullable: false },
        {
          table: "schema_migrations",
          name: "source_version",
          dataType: "smallint",
          nullable: false,
        },
        {
          table: "schema_migrations",
          name: "target_version",
          dataType: "smallint",
          nullable: false,
        },
        {
          table: "schema_migrations",
          name: "migration_digest",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "schema_migrations",
          name: "storage_generation",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "schema_migrations",
          name: "compatible_binary_set",
          dataType: "varbinary",
          nullable: false,
        },
        { table: "schema_migrations", name: "owner_epoch", dataType: "bigint", nullable: false },
        {
          table: "schema_migrations",
          name: "completed_steps",
          dataType: "smallint",
          nullable: false,
        },
        { table: "schema_migrations", name: "total_steps", dataType: "smallint", nullable: false },
        {
          table: "schema_migrations",
          name: "phase",
          dataType: "enum",
          nullable: false,
          columnTypeContains:
            "'planned','expanded','backfilled','verified','activated','contracted'",
        },
        {
          table: "schema_migrations",
          name: "updated_at_utc",
          dataType: "datetime",
          nullable: false,
        },
      ],
      indexes: [
        { table: "schema_migrations", name: "PRIMARY", columns: ["migration_id"], unique: true },
      ],
      foreignKeys: [],
      checkConstraints: [
        { table: "schema_migrations", name: "ck_migration_id" },
        { table: "schema_migrations", name: "ck_migration_versions" },
        { table: "schema_migrations", name: "ck_migration_steps" },
        { table: "schema_migrations", name: "ck_migration_activated" },
      ],
    },
    {
      stepNumber: 2,
      targetTable: "accepted_events",
      createsTable: false,
      columns: [
        {
          table: "accepted_events",
          name: "committed_at_utc",
          dataType: "datetime",
          nullable: true,
        },
      ],
      indexes: [
        {
          table: "accepted_events",
          name: "ix_event_committed_at",
          columns: ["guild_id", "board_id", "lineage_id", "committed_at_utc", "revision"],
          unique: false,
        },
      ],
      foreignKeys: [],
      checkConstraints: [],
    },
    {
      stepNumber: 3,
      targetTable: "snapshots",
      createsTable: false,
      columns: [
        { table: "snapshots", name: "created_at_utc", dataType: "datetime", nullable: true },
        { table: "snapshots", name: "deletion_proof_digest", dataType: "binary", nullable: true },
      ],
      indexes: [
        {
          table: "snapshots",
          name: "ix_snapshot_created_at",
          columns: ["guild_id", "board_id", "lineage_id", "created_at_utc", "snapshot_id"],
          unique: false,
        },
      ],
      foreignKeys: [],
      checkConstraints: [{ table: "snapshots", name: "ck_snapshot_proof_digest" }],
    },
    {
      stepNumber: 4,
      targetTable: "snapshot_cut_pins",
      createsTable: true,
      columns: [
        { table: "snapshot_cut_pins", name: "guild_id", dataType: "varbinary", nullable: false },
        { table: "snapshot_cut_pins", name: "board_id", dataType: "binary", nullable: false },
        { table: "snapshot_cut_pins", name: "lineage_id", dataType: "binary", nullable: false },
        { table: "snapshot_cut_pins", name: "pin_id", dataType: "binary", nullable: false },
        {
          table: "snapshot_cut_pins",
          name: "snapshot_kind",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'automatic','checkpoint'",
        },
        { table: "snapshot_cut_pins", name: "cut_revision", dataType: "bigint", nullable: false },
        { table: "snapshot_cut_pins", name: "owner_ref", dataType: "binary", nullable: false },
        {
          table: "snapshot_cut_pins",
          name: "applied_deletion_cut",
          dataType: "bigint",
          nullable: false,
        },
        {
          table: "snapshot_cut_pins",
          name: "deletion_proof_ref",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "snapshot_cut_pins",
          name: "deletion_proof_digest",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "snapshot_cut_pins",
          name: "created_at_utc",
          dataType: "datetime",
          nullable: false,
        },
        {
          table: "snapshot_cut_pins",
          name: "expires_at_utc",
          dataType: "datetime",
          nullable: false,
        },
      ],
      indexes: [
        {
          table: "snapshot_cut_pins",
          name: "PRIMARY",
          columns: ["guild_id", "board_id", "lineage_id", "pin_id"],
          unique: true,
        },
        {
          table: "snapshot_cut_pins",
          name: "ix_cut_pin_expiry",
          columns: ["expires_at_utc", "guild_id", "board_id", "lineage_id", "pin_id"],
          unique: false,
        },
        {
          table: "snapshot_cut_pins",
          name: "ix_cut_pin_revision",
          columns: ["guild_id", "board_id", "lineage_id", "cut_revision", "pin_id"],
          unique: false,
        },
      ],
      foreignKeys: [
        {
          table: "snapshot_cut_pins",
          name: "fk_cut_pin_lineage",
          columns: ["guild_id", "board_id", "lineage_id"],
          referencedTable: "lineages",
          referencedColumns: ["guild_id", "board_id", "lineage_id"],
        },
      ],
      checkConstraints: [{ table: "snapshot_cut_pins", name: "ck_cut_pin_window" }],
    },
    {
      stepNumber: 5,
      targetTable: "guild_capacity",
      createsTable: true,
      columns: [
        { table: "guild_capacity", name: "guild_id", dataType: "varbinary", nullable: false },
        { table: "guild_capacity", name: "used_asset_bytes", dataType: "bigint", nullable: false },
        {
          table: "guild_capacity",
          name: "reserved_asset_bytes",
          dataType: "bigint",
          nullable: false,
        },
        { table: "guild_capacity", name: "quota_limit_bytes", dataType: "bigint", nullable: false },
        { table: "guild_capacity", name: "updated_at_utc", dataType: "datetime", nullable: false },
      ],
      indexes: [{ table: "guild_capacity", name: "PRIMARY", columns: ["guild_id"], unique: true }],
      foreignKeys: [
        {
          table: "guild_capacity",
          name: "fk_capacity_guild",
          columns: ["guild_id"],
          referencedTable: "guilds",
          referencedColumns: ["guild_id"],
        },
      ],
      checkConstraints: [{ table: "guild_capacity", name: "ck_capacity_budget" }],
    },
    {
      stepNumber: 6,
      targetTable: "upload_reservations",
      createsTable: true,
      columns: [
        { table: "upload_reservations", name: "guild_id", dataType: "varbinary", nullable: false },
        { table: "upload_reservations", name: "board_id", dataType: "binary", nullable: false },
        {
          table: "upload_reservations",
          name: "reservation_id",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "upload_reservations",
          name: "actor_user_id",
          dataType: "varbinary",
          nullable: false,
        },
        {
          table: "upload_reservations",
          name: "reserved_bytes",
          dataType: "bigint",
          nullable: false,
        },
        {
          table: "upload_reservations",
          name: "state",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'active','finalized','released','expired'",
        },
        {
          table: "upload_reservations",
          name: "created_at_utc",
          dataType: "datetime",
          nullable: false,
        },
        {
          table: "upload_reservations",
          name: "expires_at_utc",
          dataType: "datetime",
          nullable: false,
        },
      ],
      indexes: [
        {
          table: "upload_reservations",
          name: "PRIMARY",
          columns: ["guild_id", "board_id", "reservation_id"],
          unique: true,
        },
        {
          table: "upload_reservations",
          name: "ix_reservation_expiry",
          columns: ["state", "expires_at_utc", "guild_id", "board_id", "reservation_id"],
          unique: false,
        },
      ],
      foreignKeys: [
        {
          table: "upload_reservations",
          name: "fk_reservation_capacity",
          columns: ["guild_id"],
          referencedTable: "guild_capacity",
          referencedColumns: ["guild_id"],
        },
        {
          table: "upload_reservations",
          name: "fk_reservation_board",
          columns: ["guild_id", "board_id"],
          referencedTable: "boards",
          referencedColumns: ["guild_id", "board_id"],
        },
      ],
      checkConstraints: [
        { table: "upload_reservations", name: "ck_reservation_bytes" },
        { table: "upload_reservations", name: "ck_reservation_window" },
      ],
    },
    {
      stepNumber: 7,
      targetTable: "assets",
      createsTable: false,
      columns: [
        { table: "assets", name: "width_px", dataType: "int", nullable: true },
        { table: "assets", name: "height_px", dataType: "int", nullable: true },
        { table: "assets", name: "subject_attribution", dataType: "varbinary", nullable: true },
      ],
      indexes: [
        {
          table: "assets",
          name: "ix_asset_attribution",
          columns: ["guild_id", "subject_attribution", "board_id", "asset_id"],
          unique: false,
        },
      ],
      foreignKeys: [],
      checkConstraints: [{ table: "assets", name: "ck_asset_dimensions" }],
    },
    {
      stepNumber: 8,
      targetTable: "storage_staging_budget",
      createsTable: true,
      columns: [
        {
          table: "storage_staging_budget",
          name: "singleton",
          dataType: "tinyint",
          nullable: false,
        },
        {
          table: "storage_staging_budget",
          name: "charged_bytes",
          dataType: "bigint",
          nullable: false,
        },
        {
          table: "storage_staging_budget",
          name: "budget_limit_bytes",
          dataType: "bigint",
          nullable: false,
        },
        {
          table: "storage_staging_budget",
          name: "reconciled_generation",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "storage_staging_budget",
          name: "updated_at_utc",
          dataType: "datetime",
          nullable: false,
        },
      ],
      indexes: [
        { table: "storage_staging_budget", name: "PRIMARY", columns: ["singleton"], unique: true },
      ],
      foreignKeys: [],
      checkConstraints: [
        { table: "storage_staging_budget", name: "ck_staging_singleton" },
        { table: "storage_staging_budget", name: "ck_staging_budget" },
      ],
    },
    {
      stepNumber: 9,
      targetTable: "storage_object_stages",
      createsTable: true,
      columns: [
        { table: "storage_object_stages", name: "stage_id", dataType: "binary", nullable: false },
        {
          table: "storage_object_stages",
          name: "object_kind",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'asset','snapshot'",
        },
        {
          table: "storage_object_stages",
          name: "guild_id",
          dataType: "varbinary",
          nullable: false,
        },
        { table: "storage_object_stages", name: "board_id", dataType: "binary", nullable: false },
        { table: "storage_object_stages", name: "logical_id", dataType: "binary", nullable: false },
        { table: "storage_object_stages", name: "object_ref", dataType: "binary", nullable: true },
        {
          table: "storage_object_stages",
          name: "reservation_id",
          dataType: "binary",
          nullable: true,
        },
        {
          table: "storage_object_stages",
          name: "subject_attribution",
          dataType: "varbinary",
          nullable: false,
        },
        {
          table: "storage_object_stages",
          name: "staged_bytes",
          dataType: "bigint",
          nullable: false,
        },
        {
          table: "storage_object_stages",
          name: "state",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'staging','installed','published','reclaiming','removed'",
        },
        {
          table: "storage_object_stages",
          name: "created_at_utc",
          dataType: "datetime",
          nullable: false,
        },
        {
          table: "storage_object_stages",
          name: "expires_at_utc",
          dataType: "datetime",
          nullable: false,
        },
      ],
      indexes: [
        { table: "storage_object_stages", name: "PRIMARY", columns: ["stage_id"], unique: true },
        {
          table: "storage_object_stages",
          name: "uq_stage_identity",
          columns: ["stage_id", "guild_id", "board_id", "object_kind", "logical_id"],
          unique: true,
        },
        {
          table: "storage_object_stages",
          name: "ix_stage_scope",
          columns: ["guild_id", "board_id", "state", "stage_id"],
          unique: false,
        },
        {
          table: "storage_object_stages",
          name: "ix_stage_expiry",
          columns: ["state", "expires_at_utc", "stage_id"],
          unique: false,
        },
        {
          table: "storage_object_stages",
          name: "ix_stage_object",
          columns: ["object_ref", "stage_id"],
          unique: false,
        },
        {
          table: "storage_object_stages",
          name: "ix_stage_attribution",
          columns: ["guild_id", "subject_attribution", "state", "stage_id"],
          unique: false,
        },
        {
          table: "storage_object_stages",
          name: "ix_stage_reservation",
          columns: ["guild_id", "board_id", "reservation_id"],
          unique: false,
        },
      ],
      foreignKeys: [
        {
          table: "storage_object_stages",
          name: "fk_stage_board",
          columns: ["guild_id", "board_id"],
          referencedTable: "boards",
          referencedColumns: ["guild_id", "board_id"],
        },
        {
          table: "storage_object_stages",
          name: "fk_stage_reservation",
          columns: ["guild_id", "board_id", "reservation_id"],
          referencedTable: "upload_reservations",
          referencedColumns: ["guild_id", "board_id", "reservation_id"],
        },
      ],
      checkConstraints: [
        { table: "storage_object_stages", name: "ck_stage_bytes" },
        { table: "storage_object_stages", name: "ck_stage_window" },
        { table: "storage_object_stages", name: "ck_stage_object_ref" },
      ],
    },
    {
      stepNumber: 10,
      targetTable: "shared_object_ownership",
      createsTable: true,
      columns: [
        {
          table: "shared_object_ownership",
          name: "object_ref",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "shared_object_ownership",
          name: "object_kind",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'asset','snapshot'",
        },
        {
          table: "shared_object_ownership",
          name: "guild_id",
          dataType: "varbinary",
          nullable: false,
        },
        { table: "shared_object_ownership", name: "board_id", dataType: "binary", nullable: false },
        {
          table: "shared_object_ownership",
          name: "logical_id",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "shared_object_ownership",
          name: "canonical_digest",
          dataType: "binary",
          nullable: false,
        },
        {
          table: "shared_object_ownership",
          name: "byte_length",
          dataType: "bigint",
          nullable: false,
        },
        { table: "shared_object_ownership", name: "stage_id", dataType: "binary", nullable: true },
        {
          table: "shared_object_ownership",
          name: "installation_state",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'claimed','installed','published','reclaimed'",
        },
        {
          table: "shared_object_ownership",
          name: "claimed_at_utc",
          dataType: "datetime",
          nullable: false,
        },
        {
          table: "shared_object_ownership",
          name: "installed_at_utc",
          dataType: "datetime",
          nullable: true,
        },
      ],
      indexes: [
        {
          table: "shared_object_ownership",
          name: "PRIMARY",
          columns: ["object_ref"],
          unique: true,
        },
        {
          table: "shared_object_ownership",
          name: "ix_shared_obj_scope",
          columns: ["guild_id", "board_id", "object_kind", "logical_id"],
          unique: false,
        },
        {
          table: "shared_object_ownership",
          name: "ix_shared_obj_stage",
          columns: ["stage_id", "guild_id", "board_id", "object_kind", "logical_id"],
          unique: false,
        },
      ],
      foreignKeys: [
        {
          table: "shared_object_ownership",
          name: "fk_shared_obj_board",
          columns: ["guild_id", "board_id"],
          referencedTable: "boards",
          referencedColumns: ["guild_id", "board_id"],
        },
        {
          table: "shared_object_ownership",
          name: "fk_shared_obj_stage",
          columns: ["stage_id", "guild_id", "board_id", "object_kind", "logical_id"],
          referencedTable: "storage_object_stages",
          referencedColumns: ["stage_id", "guild_id", "board_id", "object_kind", "logical_id"],
        },
      ],
      checkConstraints: [
        { table: "shared_object_ownership", name: "ck_shared_obj_bytes" },
        { table: "shared_object_ownership", name: "ck_shared_obj_installed" },
      ],
    },
    {
      stepNumber: 11,
      targetTable: "outbox",
      createsTable: false,
      columns: [
        {
          table: "outbox",
          name: "delivery_state",
          dataType: "enum",
          nullable: false,
          columnTypeContains: "'pending','delivered','suppressed'",
        },
        { table: "outbox", name: "suppression_reason", dataType: "varbinary", nullable: true },
        { table: "outbox", name: "suppression_evidence_ref", dataType: "binary", nullable: true },
        { table: "outbox", name: "suppressed_at_utc", dataType: "datetime", nullable: true },
      ],
      indexes: [],
      foreignKeys: [],
      checkConstraints: [{ table: "outbox", name: "ck_outbox_suppression" }],
    },
  ]);

export const MIGRATIONS: readonly MigrationDefinition[] = Object.freeze([
  Object.freeze({
    id: 1,
    sourceVersion: 0,
    targetVersion: 1,
    filename: MIGRATION_0001_FILENAME,
    digest: MIGRATION_0001_DIGEST,
    compatibleBinarySet: MIGRATION_0001_BINARY_SET,
    totalSteps: 20,
    engineCatalogManifests: MIGRATION_0001_CATALOG_MANIFEST,
    stepPostconditions: Object.freeze([]),
  }),
  Object.freeze({
    id: 2,
    sourceVersion: 1,
    targetVersion: 2,
    filename: MIGRATION_0002_FILENAME,
    digest: MIGRATION_0002_DIGEST,
    compatibleBinarySet: MIGRATION_0002_BINARY_SET,
    totalSteps: MIGRATION_0002_STEP_POSTCONDITIONS.length,
    // Post-DDL target hashes in statement order, captured on the pinned engines.
    engineCatalogManifests: Object.freeze({
      [MYSQL_ENGINE_VERSION]: Object.freeze([
        "62BFDAE841719EF9A4C383AAD464EE988FC55702373F7842EA2C05B048A85037",
        "DF72EFD4DA50B24C5C38190F757887EAA884E1233E74A6659572787341634CFB",
        "6EEA4332C4AEDB6E27DBAA8B23519128FF0664BC897E0BF9875303A9567F37BE",
        "04D61604D6676040E1AB233C294B7733D4E9D96DD5FF3A6E7038363671308F08",
        "3867728BDAB1491EC589B3ABB146923D0A64FFB7B85E75A73970BCEDBC631B1B",
        "0EAB9D438AD9C54C5AFBB6384A186362B9221EC44EF22AD142FEA70173F33625",
        "3709D4AF1C0494FA7CFD2566502B9ADBF11C6555C40089A4C3FA743A17574D91",
        "5B2733A1A7864669202C30FDC3B5C2D2C4B52DC90D90B9E25C1621A63F2395F2",
        "1C7450F458379777015D4C6DF1F117C9C2270D270C2DCEAB5B66C09017DC2D73",
        "24A56408A2AF16A270CC84F446E049E24953F28D023438319AEE7FC533B6C1B1",
        "221ED8D89843B05BBF01606F68DB4D3B843DAE43AB8B0EFF06F2C3A1277D81D7",
      ]),
      [MARIADB_ENGINE_VERSION]: Object.freeze([
        "E0C44062C79F2230B7D4BAE02E3D831F2B8ADE9268D906276F65E535829C337B",
        "191AB6C77E615700DBC4B931CF66707446D593F082E02B3FEF199EB3A86FF3C4",
        "60EB1BAA880A0EDC12E89591307237B0EC5A8B2ADB223481F6874BC0124404B3",
        "4D5B19C36CB04CF1DE39363B7500ED53CFF06999D663EB13B52317E229C09F33",
        "D6D57D85425514C4CC8249BE904DD51AF03AF36919F986F1E7D128C366854E3C",
        "4BB6B01BB6B4401E6ED422D1570A407527C5E9AA04AF91B07C76CB26048B4E1B",
        "7DF5F5326A3005664E3B81C79512D02AB04DDB237F1D88C4B0B26CD3ED7DFB64",
        "A231EF90B9FF538B966E5BA2386731D82B74AC23DAC5040BBED5210EC7B424E8",
        "549BFB6EB5E2F0CAEFBA9F891753EC3A928005BFC765AB350A3F9032AC8B4DE8",
        "1F78646480148B38D19F2CFEADA1CE97D04B69984FEAF1DB2A3F6F86A4049631",
        "4684C61A60F65557B6727B38E3ACE2F2D22E3DA633451FB1DDFF4B3E9D99A7E3",
      ]),
    }),
    stepPostconditions: MIGRATION_0002_STEP_POSTCONDITIONS,
  }),
]);

export interface LoadedMigration {
  readonly definition: MigrationDefinition;
  readonly statements: readonly string[];
  readonly targets: readonly string[];
}

export function sha256HexUpper(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex").toUpperCase();
}

export function parseSqlStatements(source: Buffer): readonly string[] {
  for (const byte of source) {
    if (byte > 0x7f) {
      throw new MigrationFencedError("NON_ASCII_MIGRATION", "migration SQL must be pure ASCII");
    }
  }
  const stripped = source.toString("ascii").replace(/^--[^\n]*\n/gm, "");
  return stripped
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function defaultMigrationsDir(): string {
  const currentFile = fileURLToPath(import.meta.url);
  // Compiled file sits at database/dist/src/migrations.js; source sits at database/src/migrations.ts.
  const dir = path.dirname(currentFile);
  const candidate = path.resolve(dir, "../../migrations");
  if (fs.existsSync(candidate)) {
    return candidate;
  }
  return path.resolve(dir, "../migrations");
}

export function loadMigrations(migrationsDir = defaultMigrationsDir()): readonly LoadedMigration[] {
  const loaded: LoadedMigration[] = [];
  for (const definition of MIGRATIONS) {
    const filePath = path.join(migrationsDir, definition.filename);
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(filePath);
    } catch {
      throw new MigrationFencedError(
        "MIGRATION_FILE_MISSING",
        `migration file ${definition.filename} could not be read`,
      );
    }
    const actualDigest = sha256HexUpper(bytes);
    if (actualDigest !== definition.digest) {
      throw new MigrationFencedError(
        "MIGRATION_DIGEST_MISMATCH",
        `migration ${definition.filename} digest does not match immutable expected digest`,
      );
    }
    const statements = parseSqlStatements(bytes);
    if (statements.length !== definition.totalSteps) {
      throw new MigrationFencedError(
        "MIGRATION_STEP_COUNT_MISMATCH",
        `migration ${definition.filename} statement count does not match manifest`,
      );
    }
    const targets = statements.map((sql) => {
      const match = /^(?:CREATE|ALTER)\s+TABLE\s+([a-z_]+)\s/.exec(sql);
      if (!match || !match[1]) {
        throw new MigrationFencedError(
          "MIGRATION_STATEMENT_UNSUPPORTED",
          `migration ${definition.filename} contains an unrecognized DDL target`,
        );
      }
      return match[1];
    });
    if (definition.stepPostconditions.length > 0) {
      for (let index = 0; index < targets.length; index++) {
        const post = definition.stepPostconditions[index];
        if (!post || post.stepNumber !== index + 1 || post.targetTable !== targets[index]) {
          throw new MigrationFencedError(
            "MIGRATION_POSTCONDITION_MISMATCH",
            `migration ${definition.filename} postcondition ${index + 1} does not align with DDL`,
          );
        }
      }
    }
    loaded.push({ definition, statements, targets });
  }
  return loaded;
}
