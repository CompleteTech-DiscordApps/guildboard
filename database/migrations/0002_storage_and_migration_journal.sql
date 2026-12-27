-- GB-T5.S1 / ADR 0300 v2 additive forward-only migration.
-- Preserves schema_installation (0001) untouched and adds:
-- (a) server-time commit/creation timestamps on accepted_events and snapshots,
-- (b) guild_capacity and upload_reservations,
-- (c) asset width/height dimensions,
-- (d) durable scoped snapshot_cut_pins and deletion proof bindings,
-- (e) scoped stage and shared object ownership, staging budget, and T9 attribution,
-- (f) per-migration journal table schema_migrations,
-- (g) terminal suppressed outbox state and evidence reference.
-- Each statement autocommits. Run only via the forward-only migration runner.

CREATE TABLE schema_migrations (
    migration_id SMALLINT UNSIGNED NOT NULL PRIMARY KEY,
    source_version SMALLINT UNSIGNED NOT NULL,
    target_version SMALLINT UNSIGNED NOT NULL,
    migration_digest BINARY(32) NOT NULL,
    storage_generation BINARY(16) NOT NULL,
    compatible_binary_set VARBINARY(64) NOT NULL,
    owner_epoch BIGINT UNSIGNED NOT NULL,
    completed_steps SMALLINT UNSIGNED NOT NULL,
    total_steps SMALLINT UNSIGNED NOT NULL,
    phase ENUM('planned','expanded','backfilled','verified','activated','contracted') NOT NULL,
    updated_at_utc DATETIME(6) NOT NULL,
    CONSTRAINT ck_migration_id CHECK (migration_id > 0),
    CONSTRAINT ck_migration_versions CHECK (target_version = migration_id AND target_version > source_version),
    CONSTRAINT ck_migration_steps CHECK (total_steps > 0 AND completed_steps <= total_steps),
    CONSTRAINT ck_migration_activated CHECK (
        phase NOT IN ('verified','activated','contracted') OR completed_steps = total_steps
    )
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

ALTER TABLE accepted_events
    ADD COLUMN committed_at_utc DATETIME(6) NULL,
    ADD KEY ix_event_committed_at (guild_id, board_id, lineage_id, committed_at_utc, revision);

ALTER TABLE snapshots
    ADD COLUMN created_at_utc DATETIME(6) NULL,
    ADD COLUMN deletion_proof_digest BINARY(32) NULL,
    ADD KEY ix_snapshot_created_at (guild_id, board_id, lineage_id, created_at_utc, snapshot_id),
    ADD CONSTRAINT ck_snapshot_proof_digest CHECK (
        deletion_proof_digest IS NULL OR applied_deletion_cut IS NOT NULL
    );

CREATE TABLE snapshot_cut_pins (
    guild_id VARBINARY(20) NOT NULL,
    board_id BINARY(16) NOT NULL,
    lineage_id BINARY(16) NOT NULL,
    pin_id BINARY(16) NOT NULL,
    snapshot_kind ENUM('automatic','checkpoint') NOT NULL,
    cut_revision BIGINT UNSIGNED NOT NULL,
    owner_ref BINARY(16) NOT NULL,
    applied_deletion_cut BIGINT UNSIGNED NOT NULL,
    deletion_proof_ref BINARY(16) NOT NULL,
    deletion_proof_digest BINARY(32) NOT NULL,
    created_at_utc DATETIME(6) NOT NULL,
    expires_at_utc DATETIME(6) NOT NULL,
    PRIMARY KEY (guild_id, board_id, lineage_id, pin_id),
    KEY ix_cut_pin_expiry (expires_at_utc, guild_id, board_id, lineage_id, pin_id),
    KEY ix_cut_pin_revision (guild_id, board_id, lineage_id, cut_revision, pin_id),
    CONSTRAINT fk_cut_pin_lineage FOREIGN KEY (guild_id, board_id, lineage_id)
        REFERENCES lineages (guild_id, board_id, lineage_id),
    CONSTRAINT ck_cut_pin_window CHECK (expires_at_utc > created_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

CREATE TABLE guild_capacity (
    guild_id VARBINARY(20) NOT NULL PRIMARY KEY,
    used_asset_bytes BIGINT UNSIGNED NOT NULL,
    reserved_asset_bytes BIGINT UNSIGNED NOT NULL,
    quota_limit_bytes BIGINT UNSIGNED NOT NULL,
    updated_at_utc DATETIME(6) NOT NULL,
    CONSTRAINT fk_capacity_guild FOREIGN KEY (guild_id) REFERENCES guilds (guild_id),
    CONSTRAINT ck_capacity_budget CHECK (
        quota_limit_bytes > 0
        AND used_asset_bytes <= quota_limit_bytes
        AND reserved_asset_bytes <= quota_limit_bytes - used_asset_bytes
    )
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

CREATE TABLE upload_reservations (
    guild_id VARBINARY(20) NOT NULL,
    board_id BINARY(16) NOT NULL,
    reservation_id BINARY(16) NOT NULL,
    actor_user_id VARBINARY(20) NOT NULL,
    reserved_bytes BIGINT UNSIGNED NOT NULL,
    state ENUM('active','finalized','released','expired') NOT NULL,
    created_at_utc DATETIME(6) NOT NULL,
    expires_at_utc DATETIME(6) NOT NULL,
    PRIMARY KEY (guild_id, board_id, reservation_id),
    KEY ix_reservation_expiry (state, expires_at_utc, guild_id, board_id, reservation_id),
    CONSTRAINT fk_reservation_capacity FOREIGN KEY (guild_id) REFERENCES guild_capacity (guild_id),
    CONSTRAINT fk_reservation_board FOREIGN KEY (guild_id, board_id) REFERENCES boards (guild_id, board_id),
    CONSTRAINT ck_reservation_bytes CHECK (reserved_bytes > 0),
    CONSTRAINT ck_reservation_window CHECK (expires_at_utc > created_at_utc)
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

ALTER TABLE assets
    ADD COLUMN width_px INT UNSIGNED NULL,
    ADD COLUMN height_px INT UNSIGNED NULL,
    ADD COLUMN subject_attribution VARBINARY(64) NULL,
    ADD KEY ix_asset_attribution (guild_id, subject_attribution, board_id, asset_id),
    ADD CONSTRAINT ck_asset_dimensions CHECK (
        (width_px IS NULL AND height_px IS NULL)
        OR (
            width_px IS NOT NULL
            AND height_px IS NOT NULL
            AND width_px > 0
            AND height_px > 0
            AND width_px <= 40000000
            AND height_px <= 40000000
            AND CAST(width_px AS UNSIGNED) * CAST(height_px AS UNSIGNED) <= 40000000
        )
    );

CREATE TABLE storage_staging_budget (
    singleton TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    charged_bytes BIGINT UNSIGNED NOT NULL,
    budget_limit_bytes BIGINT UNSIGNED NOT NULL,
    reconciled_generation BINARY(16) NOT NULL,
    updated_at_utc DATETIME(6) NOT NULL,
    CONSTRAINT ck_staging_singleton CHECK (singleton = 1),
    CONSTRAINT ck_staging_budget CHECK (
        budget_limit_bytes > 0 AND charged_bytes <= budget_limit_bytes
    )
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

CREATE TABLE storage_object_stages (
    stage_id BINARY(16) NOT NULL PRIMARY KEY,
    object_kind ENUM('asset','snapshot') NOT NULL,
    guild_id VARBINARY(20) NOT NULL,
    board_id BINARY(16) NOT NULL,
    logical_id BINARY(16) NOT NULL,
    object_ref BINARY(16) NULL,
    reservation_id BINARY(16) NULL,
    subject_attribution VARBINARY(64) NOT NULL,
    staged_bytes BIGINT UNSIGNED NOT NULL,
    state ENUM('staging','installed','published','reclaiming','removed') NOT NULL,
    created_at_utc DATETIME(6) NOT NULL,
    expires_at_utc DATETIME(6) NOT NULL,
    UNIQUE KEY uq_stage_identity (stage_id, guild_id, board_id, object_kind, logical_id),
    KEY ix_stage_scope (guild_id, board_id, state, stage_id),
    KEY ix_stage_expiry (state, expires_at_utc, stage_id),
    KEY ix_stage_object (object_ref, stage_id),
    KEY ix_stage_attribution (guild_id, subject_attribution, state, stage_id),
    KEY ix_stage_reservation (guild_id, board_id, reservation_id),
    CONSTRAINT fk_stage_board FOREIGN KEY (guild_id, board_id) REFERENCES boards (guild_id, board_id),
    CONSTRAINT fk_stage_reservation FOREIGN KEY (guild_id, board_id, reservation_id)
        REFERENCES upload_reservations (guild_id, board_id, reservation_id),
    CONSTRAINT ck_stage_bytes CHECK (staged_bytes > 0),
    CONSTRAINT ck_stage_window CHECK (expires_at_utc > created_at_utc),
    CONSTRAINT ck_stage_object_ref CHECK (
        state NOT IN ('installed','published') OR object_ref IS NOT NULL
    )
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

CREATE TABLE shared_object_ownership (
    object_ref BINARY(16) NOT NULL PRIMARY KEY,
    object_kind ENUM('asset','snapshot') NOT NULL,
    guild_id VARBINARY(20) NOT NULL,
    board_id BINARY(16) NOT NULL,
    logical_id BINARY(16) NOT NULL,
    canonical_digest BINARY(32) NOT NULL,
    byte_length BIGINT UNSIGNED NOT NULL,
    stage_id BINARY(16) NULL,
    installation_state ENUM('claimed','installed','published','reclaimed') NOT NULL,
    claimed_at_utc DATETIME(6) NOT NULL,
    installed_at_utc DATETIME(6) NULL,
    KEY ix_shared_obj_scope (guild_id, board_id, object_kind, logical_id),
    KEY ix_shared_obj_stage (stage_id, guild_id, board_id, object_kind, logical_id),
    CONSTRAINT fk_shared_obj_board FOREIGN KEY (guild_id, board_id) REFERENCES boards (guild_id, board_id),
    CONSTRAINT fk_shared_obj_stage FOREIGN KEY (stage_id, guild_id, board_id, object_kind, logical_id) REFERENCES storage_object_stages (stage_id, guild_id, board_id, object_kind, logical_id),
    CONSTRAINT ck_shared_obj_bytes CHECK (byte_length > 0),
    CONSTRAINT ck_shared_obj_installed CHECK (
        installation_state NOT IN ('installed','published') OR installed_at_utc IS NOT NULL
    )
) ENGINE=InnoDB DEFAULT CHARSET=ascii COLLATE=ascii_bin;

ALTER TABLE outbox
    MODIFY COLUMN delivery_state ENUM('pending','delivered','suppressed') NOT NULL,
    ADD COLUMN suppression_reason VARBINARY(64) NULL,
    ADD COLUMN suppression_evidence_ref BINARY(16) NULL,
    ADD COLUMN suppressed_at_utc DATETIME(6) NULL,
    ADD CONSTRAINT ck_outbox_suppression CHECK (
        (
            delivery_state <> 'suppressed'
            AND suppression_reason IS NULL
            AND suppression_evidence_ref IS NULL
            AND suppressed_at_utc IS NULL
        )
        OR (
            delivery_state = 'suppressed'
            AND suppression_reason IS NOT NULL
            AND suppression_evidence_ref IS NOT NULL
            AND suppressed_at_utc IS NOT NULL
        )
    );
