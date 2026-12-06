-- +goose Up
-- List covers (spec list covers §4.1): the TaskCover message as protojson with the proto field names,
-- re-encoded by the server after validation, as task covers (00014); NULL = no cover. The sidebar covers
-- preference: 1 = the photo, 2 = a thumbnail (client-side, display only).
ALTER TABLE list
    ADD COLUMN cover jsonb,
    ADD CONSTRAINT list_cover_shape CHECK (
        cover IS NULL OR (jsonb_typeof(cover) = 'object' AND octet_length(cover::text) <= 2048));
ALTER TABLE user_settings
    ADD COLUMN sidebar_covers smallint NOT NULL DEFAULT 1
    CONSTRAINT user_settings_sidebar_covers_range CHECK (sidebar_covers BETWEEN 1 AND 2);

-- +goose Down
ALTER TABLE user_settings
    DROP COLUMN sidebar_covers;
ALTER TABLE list
    DROP CONSTRAINT list_cover_shape,
    DROP COLUMN cover;
