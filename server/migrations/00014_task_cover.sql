-- +goose Up
-- Task covers (ADR 0020, spec task cover §6.2): the TaskCover message as protojson with the proto
-- field names, re-encoded by the server after validation; NULL = no cover. Numbered 00014 because
-- 00012 is M5c's reminders and 00013 the title_case setting (spec B2). Expand only.
ALTER TABLE task
    ADD COLUMN cover jsonb,
    ADD CONSTRAINT task_cover_shape CHECK (
        cover IS NULL OR (jsonb_typeof(cover) = 'object' AND octet_length(cover::text) <= 2048));

-- +goose Down
ALTER TABLE task
    DROP CONSTRAINT task_cover_shape,
    DROP COLUMN cover;
