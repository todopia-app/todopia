-- +goose Up
-- The quiet-user nudges (retention mail): three more kinds of lifecycle mail.
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_kind_check;
ALTER TABLE lifecycle_mail ADD CONSTRAINT lifecycle_mail_kind_check CHECK (kind IN
    ('personal_hello', 'activation_day1', 'activation_day3', 'quiet_day3', 'quiet_day6', 'quiet_day9',
     'trial_ending', 'trial_ended'));

-- +goose Down
DELETE FROM lifecycle_mail WHERE kind LIKE 'quiet\_%';
ALTER TABLE lifecycle_mail DROP CONSTRAINT lifecycle_mail_kind_check;
ALTER TABLE lifecycle_mail ADD CONSTRAINT lifecycle_mail_kind_check CHECK (kind IN
    ('personal_hello', 'activation_day1', 'activation_day3', 'trial_ending', 'trial_ended'));
