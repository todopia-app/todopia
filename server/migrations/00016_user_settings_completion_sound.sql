-- +goose Up
-- Completion sound: the sound a completed task plays (client-side). 1 bubble (default), 2 glass, 3 off.
-- Numbered 00016 because 00012 (reminders), 00014 (task covers) and 00015 (hide completed) belong to unmerged branches.
ALTER TABLE user_settings ADD COLUMN completion_sound smallint NOT NULL DEFAULT 1
    CHECK (completion_sound BETWEEN 1 AND 3);

-- +goose Down
ALTER TABLE user_settings DROP COLUMN completion_sound;
