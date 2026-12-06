-- +goose Up
-- Repeating tasks (M5b, ADR 0017): the canonical rule, how the next occurrence is found and the
-- skipped or detached occurrence dates. No schedule => no repeat, and no repeat on a subtask
-- (planner/task normalizes and validates; the constraint is the backstop). Expand only.
ALTER TABLE task
    ADD COLUMN rrule text NOT NULL DEFAULT '',
    ADD COLUMN repeat_mode text NOT NULL DEFAULT 'due' CHECK (repeat_mode IN ('due', 'completion')),
    ADD COLUMN exdates date[] NOT NULL DEFAULT '{}',
    ADD CONSTRAINT task_repeat_invariants CHECK (
        (rrule = '' AND cardinality(exdates) = 0)
        OR (rrule <> '' AND schedule_kind <> 'none' AND parent_task_id IS NULL));

-- +goose Down
ALTER TABLE task
    DROP CONSTRAINT task_repeat_invariants,
    DROP COLUMN exdates,
    DROP COLUMN repeat_mode,
    DROP COLUMN rrule;
