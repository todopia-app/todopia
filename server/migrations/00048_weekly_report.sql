-- +goose Up
-- The weekly report e-mail's send ledger (retention e-mail spec 2026-12-11): one row per user and report week
-- (week_start is the Monday the week began, a local date). A claimed send holds its row until claimed_until (a
-- lease, as lifecycle_mail's); quiet is whether the sent report had no done task.
CREATE TABLE weekly_report (
    user_id       uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    week_start    date        NOT NULL,
    status        text        NOT NULL CHECK (status IN ('pending', 'sent', 'dropped', 'skipped')),
    quiet         boolean     NOT NULL DEFAULT false,
    attempts      int         NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    claimed_until timestamptz,
    sent_at       timestamptz,
    PRIMARY KEY (user_id, week_start)
);
-- The daily cap counts the reports sent since the UTC midnight (CountWeeklySentSince).
CREATE INDEX weekly_report_sent_at_idx ON weekly_report (sent_at);

-- +goose Down
DROP TABLE weekly_report;
