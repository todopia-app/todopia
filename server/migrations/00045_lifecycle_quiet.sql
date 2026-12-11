-- +goose Up
-- The quiet-user nudges (retention mail): three more kinds of lifecycle mail.
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_kind_check;
ALTER TABLE lifecycle_mail ADD CONSTRAINT lifecycle_mail_kind_check CHECK (kind IN
    ('personal_hello', 'activation_day1', 'activation_day3', 'quiet_day3', 'quiet_day6', 'quiet_day9',
     'trial_ending', 'trial_ended'));
-- Their "opened the app" reads the latest client push of the owner's workspaces (LifecycleCandidates).
CREATE INDEX applied_mutation_workspace_created_idx ON applied_mutation (workspace_id, created_at);

-- +goose Down
DROP INDEX applied_mutation_workspace_created_idx;
DELETE FROM lifecycle_mail WHERE kind LIKE 'quiet\_%';
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_kind_check;
ALTER TABLE lifecycle_mail ADD CONSTRAINT lifecycle_mail_kind_check CHECK (kind IN
    ('personal_hello', 'activation_day1', 'activation_day3', 'trial_ending', 'trial_ended'));
