-- +goose Up
-- Repeating subtasks (ADR 0068): a subtask repeats as a top-level task does, so the repeat backstop of
-- migration 00011 keeps only "no rule without a schedule, no exdates without a rule".
ALTER TABLE task DROP CONSTRAINT task_repeat_invariants;
ALTER TABLE task ADD CONSTRAINT task_repeat_invariants CHECK (
    (rrule = '' AND cardinality(exdates) = 0)
    OR (rrule <> '' AND schedule_kind <> 'none'));

-- +goose Down
-- A repeating subtask stops repeating (its current occurrence stays its schedule).
UPDATE task SET rrule = '', repeat_mode = 'due', exdates = '{}' WHERE rrule <> '' AND parent_task_id IS NOT NULL;
ALTER TABLE task DROP CONSTRAINT task_repeat_invariants;
ALTER TABLE task ADD CONSTRAINT task_repeat_invariants CHECK (
    (rrule = '' AND cardinality(exdates) = 0)
    OR (rrule <> '' AND schedule_kind <> 'none' AND parent_task_id IS NULL));
