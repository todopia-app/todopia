-- +goose Up
-- External calendars (spec 2026-11-27 §6.1, ADR 0045). Three synced kinds the server writes
-- (calendar_account, external_calendar, external_event) and the calendars block's server-only tables.
-- The synced rows have no trash fields; their parents are RESTRICT so every row's PURGE is logged
-- (the server purges events, then calendars, then the account). The block's server-only columns live
-- in side tables it owns (calendar_account_secret, external_calendar_source) and cascade. The CHECKs
-- mirror planner/calendar's bounds.

CREATE TABLE calendar_account (
    id             uuid        PRIMARY KEY,
    workspace_id   uuid        NOT NULL REFERENCES workspace (id),
    -- The todopia user who connected it.
    user_id        uuid        NOT NULL REFERENCES app_user (id),
    provider       text        NOT NULL CHECK (provider IN ('google')),
    email          text        NOT NULL CHECK (char_length(email) <= 320),
    display_name   text        NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 200),
    state          text        NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'reconnect', 'unreachable')),
    last_synced_at timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_account_workspace_idx ON calendar_account (workspace_id);

-- Server-only, owned by the calendars block (the sync codec never reads it): the provider's account
-- id, the refresh token sealed by platform/secretbox and the key that sealed it, the granted scopes,
-- the calendar list's sync token and push channel, the last fetch attempt (the 6-hour rule).
CREATE TABLE calendar_account_secret (
    account_id         uuid        PRIMARY KEY REFERENCES calendar_account (id) ON DELETE CASCADE,
    user_id            uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    provider           text        NOT NULL,
    subject            text        NOT NULL CHECK (char_length(subject) BETWEEN 1 AND 255),
    refresh_token      bytea       NOT NULL,
    token_key_id       text        NOT NULL,
    scopes             text        NOT NULL DEFAULT '',
    list_sync_token    text,
    channel_id         uuid,
    channel_resource   text,
    channel_token      text,
    channel_expires_at timestamptz,
    last_attempt_at    timestamptz,
    CONSTRAINT calendar_account_secret_subject UNIQUE (user_id, provider, subject)
);
CREATE UNIQUE INDEX calendar_account_secret_channel_idx ON calendar_account_secret (channel_id) WHERE channel_id IS NOT NULL;

CREATE TABLE external_calendar (
    id                uuid        PRIMARY KEY,
    workspace_id      uuid        NOT NULL REFERENCES workspace (id),
    account_id        uuid        NOT NULL REFERENCES calendar_account (id) ON DELETE RESTRICT,
    name              text        NOT NULL CHECK (char_length(name) <= 500),
    color             text        NOT NULL
        CHECK (color IN ('blue', 'green', 'red', 'orange', 'purple', 'pink', 'amber', 'neutral')),
    hidden            boolean     NOT NULL DEFAULT false,
    is_primary        boolean     NOT NULL DEFAULT false,
    access            text        NOT NULL CHECK (access IN ('owner', 'writer', 'reader', 'free_busy')),
    load_state        text        NOT NULL CHECK (load_state IN ('off', 'loading', 'loaded', 'too_large')),
    sort_key          text        COLLATE "C" NOT NULL,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    -- Kept by the sync codec (never on the wire): since when it is hidden (the 30-day drop) and
    -- whether the person chose its colour (the provider's colour no longer overrides it).
    hidden_since      timestamptz,
    color_set_by_user boolean     NOT NULL DEFAULT false,
    CONSTRAINT external_calendar_hidden CHECK (hidden = (hidden_since IS NOT NULL))
);
CREATE INDEX external_calendar_account_idx ON external_calendar (account_id);
CREATE INDEX external_calendar_workspace_idx ON external_calendar (workspace_id);
CREATE INDEX external_calendar_hidden_idx ON external_calendar (hidden_since) WHERE hidden_since IS NOT NULL;

-- Server-only, owned by the calendars block: the provider's calendar id and zone, the events' sync
-- token and push channel.
CREATE TABLE external_calendar_source (
    calendar_id        uuid        PRIMARY KEY REFERENCES external_calendar (id) ON DELETE CASCADE,
    account_id         uuid        NOT NULL REFERENCES calendar_account (id) ON DELETE CASCADE,
    provider_id        text        NOT NULL CHECK (char_length(provider_id) BETWEEN 1 AND 1024),
    tz                 text        NOT NULL DEFAULT '',
    events_sync_token  text,
    channel_id         uuid,
    channel_resource   text,
    channel_token      text,
    channel_expires_at timestamptz,
    CONSTRAINT external_calendar_source_provider UNIQUE (account_id, provider_id)
);
CREATE UNIQUE INDEX external_calendar_source_channel_idx ON external_calendar_source (channel_id) WHERE channel_id IS NOT NULL;

CREATE TABLE external_event (
    id             uuid        PRIMARY KEY,
    workspace_id   uuid        NOT NULL REFERENCES workspace (id),
    calendar_id    uuid        NOT NULL REFERENCES external_calendar (id) ON DELETE RESTRICT,
    title          text        NOT NULL CHECK (char_length(title) <= 500),
    schedule_kind  text        NOT NULL CHECK (schedule_kind IN ('all_day', 'timed')),
    start_date     date,
    end_date       date,
    start_at       timestamptz,
    end_at         timestamptz,
    tz             text        NOT NULL DEFAULT '',
    location       text        NOT NULL DEFAULT '' CHECK (char_length(location) <= 1000),
    description    text        NOT NULL DEFAULT '' CHECK (octet_length(description) <= 8192),
    conference_url text        NOT NULL DEFAULT '' CHECK (char_length(conference_url) <= 2048),
    html_link      text        NOT NULL DEFAULT '' CHECK (char_length(html_link) <= 2048),
    response       text        NOT NULL CHECK (response IN ('none', 'accepted', 'tentative', 'needs_action')),
    busy_only      boolean     NOT NULL DEFAULT false,
    kind           text        NOT NULL CHECK (kind IN ('default', 'out_of_office', 'focus_time', 'birthday')),
    color          text        NOT NULL DEFAULT ''
        CHECK (color IN ('', 'blue', 'green', 'red', 'orange', 'purple', 'pink', 'amber', 'neutral')),
    recurring      boolean     NOT NULL DEFAULT false,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT external_event_schedule CHECK (
        (schedule_kind = 'all_day' AND start_date IS NOT NULL AND end_date IS NOT NULL AND end_date >= start_date
            AND start_at IS NULL AND end_at IS NULL)
        OR (schedule_kind = 'timed' AND start_at IS NOT NULL AND end_at IS NOT NULL AND end_at >= start_at
            AND start_date IS NULL AND end_date IS NULL))
);
CREATE INDEX external_event_calendar_idx ON external_event (calendar_id);
CREATE INDEX external_event_workspace_idx ON external_event (workspace_id);

-- Server-only: a calendar's events as fetched from the provider (masters, exceptions, cancellations),
-- normalized (calendars/model.SourceEvent as JSON), so the daily roll re-expands without a fetch.
CREATE TABLE calendar_source_event (
    calendar_id    uuid        NOT NULL REFERENCES external_calendar (id) ON DELETE CASCADE,
    provider_id    text        NOT NULL,
    recurring_id   text        NOT NULL DEFAULT '',
    original_start text        NOT NULL DEFAULT '',
    status         text        NOT NULL DEFAULT 'confirmed',
    etag           text        NOT NULL DEFAULT '',
    data           jsonb       NOT NULL,
    updated_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (calendar_id, provider_id)
);

-- Server-only: the calendars block's scheduler (one row per account and kind, or per calendar and
-- kind), claimed under a lease as the reminder queue is.
CREATE TABLE calendar_job (
    target_id     uuid        NOT NULL,
    kind          text        NOT NULL CHECK (kind IN ('list', 'events', 'roll')),
    workspace_id  uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    account_id    uuid        NOT NULL REFERENCES calendar_account (id) ON DELETE CASCADE,
    due_at        timestamptz NOT NULL,
    attempts      integer     NOT NULL DEFAULT 0,
    claimed_until timestamptz,
    lease_token   uuid,
    -- Made due again while claimed (a webhook during the run): the finish runs it again at once.
    again         boolean     NOT NULL DEFAULT false,
    PRIMARY KEY (target_id, kind)
);
CREATE INDEX calendar_job_due_idx ON calendar_job (due_at);
CREATE INDEX calendar_job_account_idx ON calendar_job (account_id);

-- Server-only: an OAuth connect in flight (state, PKCE verifier), 10 minutes, single use.
CREATE TABLE calendar_connect (
    state        text        PRIMARY KEY,
    user_id      uuid        NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
    workspace_id uuid        NOT NULL REFERENCES workspace (id) ON DELETE CASCADE,
    verifier     text        NOT NULL,
    expires_at   timestamptz NOT NULL
);
CREATE INDEX calendar_connect_expires_idx ON calendar_connect (expires_at);

-- The outbox of refresh tokens to revoke at the provider (a disconnect, an account deletion),
-- drained by the calendars loop. No FK: the rows outlive the account they came from.
CREATE TABLE calendar_revocation (
    id            bigserial   PRIMARY KEY,
    -- The account the token was sealed for (its associated data); the account itself may be gone.
    account_id    uuid        NOT NULL,
    provider      text        NOT NULL,
    refresh_token bytea       NOT NULL,
    token_key_id  text        NOT NULL,
    attempts      integer     NOT NULL DEFAULT 0,
    not_before    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_revocation_not_before_idx ON calendar_revocation (not_before);

-- +goose Down
DROP TABLE calendar_revocation;
DROP TABLE calendar_connect;
DROP TABLE calendar_job;
DROP TABLE calendar_source_event;
DROP TABLE external_event;
DROP TABLE external_calendar_source;
DROP TABLE external_calendar;
DROP TABLE calendar_account_secret;
DROP TABLE calendar_account;
