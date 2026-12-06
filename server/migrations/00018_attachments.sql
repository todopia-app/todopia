-- +goose Up
-- Attachments (M5d spec §4, ADR 0022). A client only creates a row; every server field
-- (preview_*, width/height, upload_state, referenced, re-homing task_id) is written by the server.
-- Never trashed (no deleted_at / trash_batch_id). The CHECKs mirror planner/attachment's bounds.
CREATE TABLE attachment (
    id                 uuid        PRIMARY KEY,
    workspace_id       uuid        NOT NULL REFERENCES workspace (id),
    -- The owner task. RESTRICT: a purge must purge or re-home its attachments first (A2, A8).
    task_id            uuid        NOT NULL REFERENCES task (id) ON DELETE RESTRICT,
    kind               text        NOT NULL CHECK (kind IN ('image', 'audio', 'file')),
    name               text        NOT NULL CHECK (char_length(name) <= 255),
    mime               text        NOT NULL CHECK (char_length(mime) BETWEEN 3 AND 127),
    size_bytes         bigint      NOT NULL CHECK (size_bytes BETWEEN 1 AND 5368709120),
    duration_ms        integer     NOT NULL DEFAULT 0 CHECK (duration_ms BETWEEN 0 AND 86400000),
    waveform           bytea       NOT NULL DEFAULT '\x' CHECK (length(waveform) IN (0, 48)),
    preview_mime       text        NOT NULL DEFAULT ''
        CHECK (preview_mime IN ('', 'image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif')),
    preview_bytes      bigint      NOT NULL DEFAULT 0 CHECK (preview_bytes BETWEEN 0 AND 33554432),
    width              integer     NOT NULL DEFAULT 0 CHECK (width BETWEEN 0 AND 100000),
    height             integer     NOT NULL DEFAULT 0 CHECK (height BETWEEN 0 AND 100000),
    upload_state       text        NOT NULL DEFAULT 'pending' CHECK (upload_state IN ('pending', 'ready')),
    referenced         boolean     NOT NULL DEFAULT false,
    -- Server-only: when the row lost its last reference (= created_at when it never had one).
    unreferenced_since timestamptz,
    -- Server-only: when the upload completed.
    ready_at           timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT attachment_referenced CHECK (referenced = (unreferenced_since IS NULL)),
    CONSTRAINT attachment_ready CHECK ((upload_state = 'ready') = (ready_at IS NOT NULL))
);
CREATE INDEX attachment_workspace_idx ON attachment (workspace_id);
CREATE INDEX attachment_task_idx ON attachment (task_id);
CREATE INDEX attachment_unreferenced_idx ON attachment (unreferenced_since) WHERE unreferenced_since IS NOT NULL;
CREATE INDEX attachment_pending_idx ON attachment (created_at) WHERE upload_state = 'pending';

-- References from task descriptions (A3), kept by the task codec. No FK on attachment_id: a
-- reference may name an attachment whose CREATE has not arrived yet.
CREATE TABLE attachment_ref (
    workspace_id  uuid NOT NULL REFERENCES workspace (id),
    task_id       uuid NOT NULL REFERENCES task (id) ON DELETE CASCADE,
    attachment_id uuid NOT NULL,
    PRIMARY KEY (task_id, attachment_id)
);
CREATE INDEX attachment_ref_attachment_idx ON attachment_ref (workspace_id, attachment_id);

-- The object deletion outbox (A10): written in a purge's transaction, drained by cmd/server.
-- No FK: the rows outlive what they name.
CREATE TABLE blob_deletion (
    id         bigserial   PRIMARY KEY,
    prefix     text        NOT NULL,
    not_before timestamptz NOT NULL,
    attempts   integer     NOT NULL DEFAULT 0,
    last_error text        NOT NULL DEFAULT ''
);
CREATE INDEX blob_deletion_not_before_idx ON blob_deletion (not_before);

-- A per-user quota override (worker storage-quota); NULL = TP_STORAGE_QUOTA_BYTES.
ALTER TABLE app_user ADD COLUMN storage_quota_bytes bigint CHECK (storage_quota_bytes > 0);

-- +goose Down
ALTER TABLE app_user DROP COLUMN storage_quota_bytes;
DROP TABLE blob_deletion;
DROP TABLE attachment_ref;
DROP TABLE attachment;
