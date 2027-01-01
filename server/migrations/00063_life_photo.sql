-- +goose Up
-- A picture of the life pages (ADR 0096 §6): a board photo, a book cover. Its object is ws/<workspace>/life/<id>/o in
-- the attachments' store. The id is the client's. unused_since is when the daily job first found no life_record that
-- mentions the id; NULL while one does (or before the first check).
CREATE TABLE life_photo (
    id           uuid        PRIMARY KEY,
    workspace_id uuid        NOT NULL REFERENCES workspace (id),
    mime         text        NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif')),
    size_bytes   bigint      NOT NULL CHECK (size_bytes BETWEEN 1 AND 5242880),
    created_at   timestamptz NOT NULL DEFAULT now(),
    unused_since timestamptz
);
-- A workspace's photos (the storage usage, account deletion, the workspace foreign key).
CREATE INDEX life_photo_workspace_idx ON life_photo (workspace_id);

-- +goose Down
DROP TABLE life_photo;
