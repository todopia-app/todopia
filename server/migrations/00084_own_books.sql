-- +goose Up
-- A person's own books (ADR 0114). Their files stand beside the life pages' pictures: the same table, key, quota and
-- cleaning; mime says what a row holds. A picture is at most 5 MB, a book 200 MB.
ALTER TABLE life_photo DROP CONSTRAINT life_photo_mime_check;
ALTER TABLE life_photo DROP CONSTRAINT life_photo_size_bytes_check;
ALTER TABLE life_photo ADD CONSTRAINT life_photo_mime_check CHECK (mime IN (
    'image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif',
    'application/pdf', 'application/epub+zip', 'application/x-fictionbook+xml', 'text/plain'));
ALTER TABLE life_photo ADD CONSTRAINT life_photo_size_bytes_check
    CHECK (size_bytes BETWEEN 1 AND CASE WHEN mime LIKE 'image/%' THEN 5242880 ELSE 209715200 END);
-- Bookmarks and quotes, one record each. The list is planner/liferecord's.
ALTER TABLE life_record DROP CONSTRAINT life_record_collection_check;
ALTER TABLE life_record ADD CONSTRAINT life_record_collection_check
    CHECK (collection IN ('habits', 'tx', 'books', 'goals', 'budgets', 'notes', 'board', 'doc', 'heat', 'moods', 'accounts', 'moves', 'marks'));

-- +goose Down
DELETE FROM life_record WHERE collection = 'marks';
ALTER TABLE life_record DROP CONSTRAINT life_record_collection_check;
ALTER TABLE life_record ADD CONSTRAINT life_record_collection_check
    CHECK (collection IN ('habits', 'tx', 'books', 'goals', 'budgets', 'notes', 'board', 'doc', 'heat', 'moods', 'accounts', 'moves'));
INSERT INTO blob_deletion (prefix, not_before)
    SELECT 'ws/' || workspace_id || '/life/' || id || '/', now() FROM life_photo WHERE mime NOT LIKE 'image/%';
DELETE FROM life_photo WHERE mime NOT LIKE 'image/%';
ALTER TABLE life_photo DROP CONSTRAINT life_photo_mime_check;
ALTER TABLE life_photo DROP CONSTRAINT life_photo_size_bytes_check;
ALTER TABLE life_photo ADD CONSTRAINT life_photo_mime_check CHECK (mime IN ('image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif'));
ALTER TABLE life_photo ADD CONSTRAINT life_photo_size_bytes_check CHECK (size_bytes BETWEEN 1 AND 5242880);
