-- +goose Up
CREATE TABLE changes (
    workspace_id  uuid        NOT NULL REFERENCES workspace (id),
    sync_id       bigint      NOT NULL,
    entity        smallint    NOT NULL,
    entity_id     uuid        NOT NULL,
    op            smallint    NOT NULL,
    row           bytea,      -- pb-encoded full post-image (NULL for PURGE)
    client_mut_id uuid,
    created_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, sync_id)
);
CREATE INDEX changes_created_at_idx ON changes (created_at);

CREATE TABLE applied_mutation (
    workspace_id   uuid        NOT NULL REFERENCES workspace (id),
    client_mut_id  uuid        NOT NULL,
    sync_id        bigint,
    reject_code    smallint,
    reject_message text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, client_mut_id)
);
CREATE INDEX applied_mutation_created_at_idx ON applied_mutation (created_at);

-- +goose Down
DROP TABLE applied_mutation;
DROP TABLE changes;
