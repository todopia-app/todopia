-- Initial migration. It creates no tables: M1 adds the first ones.
-- It exists so the pipeline (goose version table, embedding, sqlc) is exercised end to end.

-- +goose Up
SELECT 1;

-- +goose Down
SELECT 1;
