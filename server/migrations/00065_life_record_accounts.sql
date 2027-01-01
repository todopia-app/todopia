-- +goose Up
-- Two more collections of the life pages' records (ADR 0099): the money's accounts and their moves (checks, income,
-- transfers). The list is planner/liferecord's.
ALTER TABLE life_record DROP CONSTRAINT life_record_collection_check;
ALTER TABLE life_record ADD CONSTRAINT life_record_collection_check
    CHECK (collection IN ('habits', 'tx', 'books', 'goals', 'budgets', 'notes', 'board', 'doc', 'heat', 'moods', 'accounts', 'moves'));

-- +goose Down
DELETE FROM life_record WHERE collection IN ('accounts', 'moves');
ALTER TABLE life_record DROP CONSTRAINT life_record_collection_check;
ALTER TABLE life_record ADD CONSTRAINT life_record_collection_check
    CHECK (collection IN ('habits', 'tx', 'books', 'goals', 'budgets', 'notes', 'board', 'doc', 'heat', 'moods'));
