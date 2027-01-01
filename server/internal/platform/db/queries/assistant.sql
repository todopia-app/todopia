-- AI assistants' OAuth grant store (identity/grant, migration 00050, ADR 0071).

-- name: GetAssistantClient :one
SELECT * FROM assistant_client WHERE client_id = $1;

-- name: CreateAssistantDCRClient :exec
-- A dynamically registered client (RFC 7591, kind 2): no expiry; prune deletes it once unused for 30 days.
INSERT INTO assistant_client (id, client_id, kind, name, redirect_uris, logo_uri, created_at)
VALUES (sqlc.arg(id), sqlc.arg(client_id), 2, sqlc.arg(name), sqlc.arg(redirect_uris), sqlc.arg(logo_uri), sqlc.arg(created_at));

-- name: UpsertAssistantCIMDClient :exec
-- A fetched Client ID Metadata Document (kind 1), cached until expires_at (prune deletes it after). Never overwrites
-- a registered client's row.
INSERT INTO assistant_client (id, client_id, kind, name, redirect_uris, logo_uri, fetched_at, expires_at, created_at)
VALUES (sqlc.arg(id), sqlc.arg(client_id), 1, sqlc.arg(name), sqlc.arg(redirect_uris), sqlc.arg(logo_uri),
        sqlc.arg(fetched_at), sqlc.arg(expires_at), sqlc.arg(fetched_at))
ON CONFLICT (client_id) DO UPDATE
SET name = EXCLUDED.name, redirect_uris = EXCLUDED.redirect_uris, logo_uri = EXCLUDED.logo_uri,
    fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at
WHERE assistant_client.kind = 1;

-- name: CreateAssistantRequest :exec
INSERT INTO assistant_request (id, client_id, redirect_uri, state, resource, challenge, scopes, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8);

-- name: GetAssistantRequest :one
SELECT * FROM assistant_request WHERE id = $1;

-- name: TakeAssistantRequest :one
DELETE FROM assistant_request WHERE id = $1 RETURNING *;

-- name: CreateAssistantCode :exec
INSERT INTO assistant_code (id, hash, user_id, workspace_id, client_id, client_name, hosted, known, scopes, zone, redirect_uri, challenge, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13);

-- name: TakeAssistantCode :one
DELETE FROM assistant_code WHERE hash = $1 RETURNING *;

-- name: DeleteUserAssistantCodes :exec
DELETE FROM assistant_code WHERE user_id = $1;

-- name: CreateAssistantGrant :one
INSERT INTO assistant_grant (id, user_id, workspace_id, client_id, client_name, hosted, known, scopes, zone, created_at, last_used_at, expires_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, sqlc.arg(now), sqlc.arg(now), $10)
RETURNING *;

-- name: TouchAssistantGrant :exec
UPDATE assistant_grant SET last_used_at = $2, expires_at = $3 WHERE id = $1;

-- name: ListAssistantGrants :many
SELECT * FROM assistant_grant WHERE user_id = $1 AND expires_at > $2 ORDER BY created_at DESC, id;

-- name: DeleteAssistantGrant :exec
DELETE FROM assistant_grant WHERE id = $1;

-- name: DeleteUserAssistantGrant :execrows
DELETE FROM assistant_grant WHERE id = $1 AND user_id = $2;

-- name: DeleteHostedAssistantGrant :exec
-- A hosted grant's exchange: the account's earlier hosted grant of the same client, or of the same known assistant (a
-- non-empty key: a hosted vendor that registers a client per connection, ruling R51), goes with its tokens.
DELETE FROM assistant_grant
WHERE user_id = @user_id AND hosted AND (client_id = @client_id OR (@known::text <> '' AND known = @known::text));

-- name: DeleteUserAssistantGrants :exec
DELETE FROM assistant_grant WHERE user_id = $1;

-- name: CreateAssistantToken :exec
INSERT INTO assistant_token (id, hash, grant_id, kind, parent_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6);

-- name: GetAssistantAccess :one
SELECT t.expires_at AS token_expires_at, sqlc.embed(g)
FROM assistant_token t JOIN assistant_grant g ON g.id = t.grant_id
WHERE t.hash = $1 AND t.kind = 1;

-- name: LockAssistantGrantOfRefresh :one
-- The grant of a refresh token, locked: every change to a grant's tokens holds its grant's row first (a revocation
-- deletes the grant, then its tokens cascade), so a refresh never deadlocks a revocation and concurrent refreshes of
-- one grant run one at a time.
SELECT * FROM assistant_grant
WHERE id = (SELECT grant_id FROM assistant_token WHERE hash = $1 AND kind = 2)
FOR UPDATE;

-- name: GetAssistantRefresh :one
SELECT id, expires_at, rotated_at, superseded_at FROM assistant_token WHERE hash = $1 AND kind = 2;

-- name: RotateAssistantToken :exec
UPDATE assistant_token SET rotated_at = $2 WHERE id = $1;

-- name: SupersedeAssistantRefreshChildren :many
-- A retry of the refresh token parent within the grace: the refresh token its rotation minted (not yet superseded)
-- becomes a revoked marker. Returns each one's rotated_at: a rotated one was used by another holder.
UPDATE assistant_token SET superseded_at = $2
WHERE parent_id = $1 AND kind = 2 AND superseded_at IS NULL
RETURNING rotated_at;

-- name: DeleteAssistantAccessChildren :exec
DELETE FROM assistant_token WHERE parent_id = $1 AND kind = 1;

-- name: PruneAssistantRequests :execrows
DELETE FROM assistant_request WHERE expires_at < $1;

-- name: PruneAssistantCodes :execrows
DELETE FROM assistant_code WHERE expires_at < $1;

-- A token row past its own expires_at, rotated and superseded refresh markers included (they are kept until then).
-- name: PruneAssistantTokens :execrows
DELETE FROM assistant_token WHERE expires_at < $1;

-- name: PruneAssistantGrants :execrows
DELETE FROM assistant_grant WHERE expires_at < $1;

-- A dynamically registered client no grant uses and registered over 30 days before now, and a CIMD cache row past its expiry.
-- name: PruneAssistantClients :execrows
DELETE FROM assistant_client c
WHERE (c.kind = 2 AND c.created_at < sqlc.arg(registered_before)
       AND NOT EXISTS (SELECT 1 FROM assistant_grant g WHERE g.client_id = c.client_id))
   OR (c.kind = 1 AND c.expires_at < sqlc.arg(now));

-- name: CreateAssistantAction :exec
-- The assistants' action log (assistants/actions, migration 00051, ADR 0072): one row per assistant push that changed
-- something, written in the push's transaction.
INSERT INTO assistant_action (id, user_id, workspace_id, grant_id, client_id, client_name, known, tool, summary, titles, steps, created_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);

-- name: GetAssistantAction :one
SELECT * FROM assistant_action WHERE id = $1 AND user_id = $2;

-- name: ListAssistantActionsPage :many
-- Settings' page of an account's actions (ruling R40): newest first, no older than `since`, the page after the keyset
-- (before_at, before_id) when given — the cursor holds the last item's values, so a pruned action never breaks paging.
-- The steps are not read: a list shows none.
SELECT id, client_id, client_name, known, tool, summary, titles, created_at, undone_at
FROM assistant_action a
WHERE a.user_id = sqlc.arg(user_id)
  AND a.created_at >= sqlc.arg(since)
  AND (sqlc.narg(before_at)::timestamptz IS NULL OR (a.created_at, a.id) < (sqlc.narg(before_at)::timestamptz, sqlc.narg(before_id)::uuid))
ORDER BY a.created_at DESC, a.id DESC
LIMIT sqlc.arg(lim);

-- name: PruneAssistantActions :execrows
-- worker prune: the actions older than their 30 days.
DELETE FROM assistant_action WHERE created_at < $1;

-- name: MarkAssistantActionUndone :execrows
-- The undo (assistants/actions): marks the account's action undone unless it is already — 0 rows when it was, so two
-- undos of one action never both apply (run in the undo push's own transaction).
UPDATE assistant_action SET undone_at = @undone_at
WHERE id = @id AND user_id = @user_id AND undone_at IS NULL;

-- name: AssistantUndoLists :many
-- The undo: the workspace's lists among @ids and their ancestors, in Trash or not (the rows as they are now): the chain
-- a list the undo moves back returns into (planner.CheckAncestry). Depth-bounded (64) against corrupt cycles.
WITH RECURSIVE chain AS (
    SELECT l.id, l.parent_id, 1 AS depth FROM list l WHERE l.workspace_id = @workspace_id AND l.id = ANY(@ids::uuid[])
    UNION
    SELECT p.id, p.parent_id, c.depth + 1 FROM list p JOIN chain c ON p.id = c.parent_id
    WHERE p.workspace_id = @workspace_id AND c.depth < 64
)
SELECT * FROM list l WHERE l.workspace_id = @workspace_id AND l.id IN (SELECT c.id FROM chain c);

-- name: AssistantUndoHeights :many
-- The undo: the height of the live subtree of each of the tasks @tasks (by parent task) and the lists @lists (by
-- parent list), 1 for a leaf: how deep a row the undo moves back takes what is below it (planner.CheckAncestry, the
-- engine's liveSubtree). Depth-bounded (64) against corrupt cycles.
WITH RECURSIVE tt AS (
    SELECT r.id AS root, r.id, 1 AS depth FROM task r WHERE r.workspace_id = @workspace_id AND r.id = ANY(@tasks::uuid[])
    UNION ALL
    SELECT tt.root, c.id, tt.depth + 1 FROM tt JOIN task c ON c.parent_task_id = tt.id
    WHERE c.workspace_id = @workspace_id AND c.deleted_at IS NULL AND tt.depth < 64
),
lt AS (
    SELECT r.id AS root, r.id, 1 AS depth FROM list r WHERE r.workspace_id = @workspace_id AND r.id = ANY(@lists::uuid[])
    UNION ALL
    SELECT lt.root, c.id, lt.depth + 1 FROM lt JOIN list c ON c.parent_id = lt.id
    WHERE c.workspace_id = @workspace_id AND c.deleted_at IS NULL AND lt.depth < 64
)
SELECT tt.root::uuid AS id, max(tt.depth)::int AS height FROM tt GROUP BY tt.root
UNION ALL
SELECT lt.root::uuid, max(lt.depth)::int FROM lt GROUP BY lt.root;

-- name: AssistantUndoTags :many
-- The undo: the workspace's tags among @ids, in Trash or not.
SELECT * FROM tag WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);

-- name: AssistantUndoLinks :many
-- The undo: the workspace's task_tag links among @ids (a link absent was unlinked).
SELECT * FROM task_tag WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);

-- name: AssistantUndoGoals :many
-- The undo: the workspace's goals among @ids, in Trash or not (the rows as they are now).
SELECT * FROM goal g WHERE g.workspace_id = @workspace_id AND g.id = ANY(@ids::uuid[]);

-- name: AssistantUndoGoalHolding :many
-- The undo (ruling R50): of the goals @ids an action created or restored, those with a live check-in now that is not the
-- action's own (@excluded): the numbers logged since, which would go to Trash with the goal. A goal's tasks stay where they are.
SELECT DISTINCT c.goal_id FROM goal_checkin c
WHERE c.workspace_id = @workspace_id AND c.goal_id = ANY(@ids::uuid[]) AND c.deleted_at IS NULL AND NOT (c.id = ANY(@excluded::uuid[]));

-- name: AssistantUndoSettings :many
-- The undo: the workspace's settings rows among @ids.
SELECT * FROM user_settings WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);

-- name: AssistantUndoCalendars :many
-- The undo: the workspace's connected calendars among @ids (one disconnected since has no row).
SELECT * FROM external_calendar WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);

-- name: AssistantUndoCheckins :many
-- The undo: the workspace's goal check-ins among @ids, in Trash with their goal or not.
SELECT * FROM goal_checkin WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);

-- name: AssistantUndoHolding :many
-- The undo (ruling R50): of the tasks @tasks, the lists @lists and the tags @tags an action created or restored, those
-- that hold, now, a live row other than @excluded (the rows of the action's steps and those its restores brought back):
-- a live list or task below one of @lists (its lists by parent, its tasks from its top-level ones down), a live task
-- below one of @tasks (by parent), through live rows, any depth; a link of one of @tags on a live task the action did
-- not create (@created). The descent stops at @moved, the rows the action moved in that the undo moves back out: what
-- is below one leaves with it (a list's lists and tasks, a task's subtasks — in the container's list since, the engine
-- moving them with it), so it fills no container (ledger I1).
WITH RECURSIVE ex AS (SELECT unnest(@excluded::uuid[]) AS id),
list_tree AS (
    SELECT r.id AS root, r.id FROM list r WHERE r.workspace_id = @workspace_id AND r.id = ANY(@lists::uuid[])
    UNION
    SELECT lt.root, c.id FROM list_tree lt JOIN list c ON c.parent_id = lt.id
    WHERE c.workspace_id = @workspace_id AND c.deleted_at IS NULL AND NOT (c.id = ANY(@moved::uuid[]))
),
task_tree AS (
    SELECT r.id AS root, r.id FROM task r WHERE r.workspace_id = @workspace_id AND r.id = ANY(@tasks::uuid[])
    UNION
    SELECT lt.root, t.id FROM list_tree lt JOIN task t ON t.list_id = lt.id
    WHERE t.workspace_id = @workspace_id AND t.parent_task_id IS NULL AND t.deleted_at IS NULL AND NOT (t.id = ANY(@moved::uuid[]))
    UNION
    SELECT tt.root, c.id FROM task_tree tt JOIN task c ON c.parent_task_id = tt.id
    WHERE c.workspace_id = @workspace_id AND c.deleted_at IS NULL AND NOT (c.id = ANY(@moved::uuid[]))
)
SELECT tt.root AS id FROM task_tree tt
WHERE tt.id <> tt.root AND NOT EXISTS (SELECT 1 FROM ex WHERE ex.id = tt.id)
UNION
SELECT lt.root FROM list_tree lt
WHERE lt.id <> lt.root AND NOT EXISTS (SELECT 1 FROM ex WHERE ex.id = lt.id)
UNION
SELECT l.tag_id FROM task_tag l JOIN task t ON t.id = l.task_id
WHERE l.workspace_id = @workspace_id AND l.tag_id = ANY(@tags::uuid[]) AND t.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM ex WHERE ex.id = l.id) AND NOT (t.id = ANY(@created::uuid[]));

-- name: AssistantLists :many
-- get_lists (assistants/tools): the workspace's live lists in sort order, each with its open tasks (to do, not in
-- Trash, subtasks included).
SELECT l.id, l.parent_id, l.name, l.color, l.kind, g.id AS goal_id, coalesce(o.n, 0)::bigint AS open_tasks
FROM list l
LEFT JOIN goal g ON g.id = l.goal_id AND g.deleted_at IS NULL
LEFT JOIN (SELECT t.list_id, count(*) AS n FROM task t
           WHERE t.workspace_id = $1 AND t.status = 'todo' AND t.deleted_at IS NULL
           GROUP BY t.list_id) o ON o.list_id = l.id
WHERE l.workspace_id = $1 AND l.deleted_at IS NULL
ORDER BY l.sort_key, l.id;

-- name: AssistantGoals :many
-- get_goals (assistants/tools): the workspace's live goals in the person's order, each with the number it is at (its
-- check-in of the latest date, the last written of that day, goals spec §4.2; its start without one) and its steps: the
-- live tasks linked to it, open (to do, backlog) and done, and the open ones that repeat (they never end, so a goal measured
-- by its steps does not count them, ADR 0100).
SELECT sqlc.embed(g),
       coalesce((SELECT c.value FROM goal_checkin c WHERE c.goal_id = g.id AND c.deleted_at IS NULL
                 ORDER BY c.date DESC, c.created_at DESC, c.id DESC LIMIT 1), g.start_value)::double precision AS current_value,
       (SELECT count(*) FROM task t WHERE t.goal_id = g.id AND t.workspace_id = g.workspace_id AND t.deleted_at IS NULL
          AND t.status IN ('todo', 'backlog'))::bigint AS open_steps,
       (SELECT count(*) FROM task t WHERE t.goal_id = g.id AND t.workspace_id = g.workspace_id AND t.deleted_at IS NULL
          AND t.status IN ('todo', 'backlog') AND t.rrule <> '')::bigint AS repeating_steps,
       (SELECT count(*) FROM task t WHERE t.goal_id = g.id AND t.workspace_id = g.workspace_id AND t.deleted_at IS NULL
          AND t.status = 'done')::bigint AS done_steps
FROM goal g WHERE g.workspace_id = $1 AND g.deleted_at IS NULL
ORDER BY g.sort_key, g.id;

-- name: AssistantTags :many
-- get_lists (assistants/tools): the workspace's live tags in sort order.
SELECT id, name, color FROM tag WHERE workspace_id = $1 AND deleted_at IS NULL ORDER BY sort_key, id;

-- name: AssistantSettingsZone :one
-- The read and write tools' zone (assistants/tools, spec §2 "Time zone"): the person's user_settings.timezone, empty
-- when they have none.
SELECT coalesce((SELECT s.timezone FROM user_settings s WHERE s.workspace_id = $1 AND s.user_id = $2), '')::text;

-- name: AssistantLatestTaskZone :one
-- The zone of the workspace's most recently updated live timed task, empty when it has none: the tools' last choice of
-- zone, read only when no other is known.
SELECT coalesce((SELECT t.tz FROM task t WHERE t.workspace_id = $1 AND t.schedule_kind = 'timed' AND t.deleted_at IS NULL
                 ORDER BY t.updated_at DESC, t.id DESC LIMIT 1), '')::text;

-- name: AssistantAgendaTasks :many
-- get_agenda: the workspace's live tasks whose schedule overlaps a range (all-day dates overlapping from..to; timed
-- instants overlapping [start_at, end_at), a zero-length one at its start), and its open repeating tasks that start
-- before the range ends (assistants/tools expands their occurrences), each with its list's name and live subtasks.
SELECT sqlc.embed(t), l.name AS list_name,
       (SELECT count(*) FROM task c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)::bigint AS subtasks
FROM task t JOIN list l ON l.id = t.list_id
WHERE t.workspace_id = @workspace_id AND t.deleted_at IS NULL
  AND ((t.schedule_kind = 'all_day' AND t.start_date <= @to_date::date
        AND (t.end_date >= @from_date::date OR (t.rrule <> '' AND t.status NOT IN ('done', 'wont_do'))))
    OR (t.schedule_kind = 'timed' AND t.start_at < @end_at::timestamptz
        AND (t.end_at > @start_at::timestamptz OR (t.rrule <> '' AND t.status NOT IN ('done', 'wont_do')))))
ORDER BY t.id;

-- name: AssistantFindTasks :many
-- find_tasks: one page of the workspace's live tasks, newest first, each filter applied when given: text in the title
-- or the description (an ILIKE pattern), lists, tags, a status, a priority, with or without a schedule, a schedule
-- overlapping a range (as AssistantAgendaTasks, without the repeating rule's occurrences).
SELECT sqlc.embed(t), l.name AS list_name,
       (SELECT count(*) FROM task c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)::bigint AS subtasks
FROM task t JOIN list l ON l.id = t.list_id
WHERE t.workspace_id = @workspace_id AND t.deleted_at IS NULL
  AND (sqlc.narg(pattern)::text IS NULL OR t.title ILIKE sqlc.narg(pattern) OR t.description_md ILIKE sqlc.narg(pattern))
  AND (cardinality(@list_ids::uuid[]) = 0 OR t.list_id = ANY(@list_ids::uuid[]))
  AND (cardinality(@tag_ids::uuid[]) = 0
       OR EXISTS (SELECT 1 FROM task_tag tt WHERE tt.task_id = t.id AND tt.tag_id = ANY(@tag_ids::uuid[])))
  AND (sqlc.narg(status)::text IS NULL OR t.status = sqlc.narg(status))
  AND (sqlc.narg(priority)::smallint IS NULL OR t.priority = sqlc.narg(priority))
  AND (sqlc.narg(scheduled)::boolean IS NULL OR (t.schedule_kind <> 'none') = sqlc.narg(scheduled))
  AND (NOT @in_range::boolean
       OR (t.schedule_kind = 'all_day' AND t.start_date <= @to_date::date AND t.end_date >= @from_date::date)
       OR (t.schedule_kind = 'timed' AND t.start_at < @end_at::timestamptz
           AND (t.end_at > @start_at::timestamptz OR t.start_at >= @start_at::timestamptz)))
ORDER BY t.created_at DESC, t.id DESC
LIMIT @row_limit OFFSET @row_offset;

-- name: AssistantTask :one
-- get_task: a task of the workspace (in Trash or not), with its list's name and live subtasks.
SELECT sqlc.embed(t), l.name AS list_name,
       (SELECT count(*) FROM task c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)::bigint AS subtasks
FROM task t JOIN list l ON l.id = t.list_id
WHERE t.id = @id AND t.workspace_id = @workspace_id;

-- name: AssistantSubtasks :many
-- get_task: a task's live subtasks in the person's order, each with its list's name and own live subtasks.
SELECT sqlc.embed(t), l.name AS list_name,
       (SELECT count(*) FROM task c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)::bigint AS subtasks
FROM task t JOIN list l ON l.id = t.list_id
WHERE t.parent_task_id = @parent_id AND t.workspace_id = @workspace_id AND t.deleted_at IS NULL
ORDER BY t.sort_key, t.id;

-- name: AssistantTaskTags :many
-- The live tags of the tasks, in the person's tag order.
SELECT tt.task_id, g.name FROM task_tag tt JOIN tag g ON g.id = tt.tag_id
WHERE tt.workspace_id = @workspace_id AND tt.task_id = ANY(@task_ids::uuid[]) AND g.deleted_at IS NULL
ORDER BY g.sort_key, g.id;

-- name: AssistantListNames :many
-- find_tasks, create_tasks and update_tasks: the workspace's live lists, to match a list argument by id or name
-- (create_tasks puts a task without one in the Inbox, kind 'inbox'), with each list's parent and its goal when that
-- goal is live (the default goal of the tasks put there, ADR 0076).
SELECT l.id, l.name, l.kind, l.parent_id, g.id AS live_goal_id
FROM list l LEFT JOIN goal g ON g.id = l.goal_id AND g.deleted_at IS NULL
WHERE l.workspace_id = $1 AND l.deleted_at IS NULL ORDER BY l.sort_key, l.id;

-- name: AssistantLiveGoals :many
-- update_tasks: the workspace's live goals (a task linked to none of them takes its new list's goal, ADR 0076), and
-- whether each is measured by its steps (the completed occurrence of a repeating one is no step, ADR 0100).
SELECT id, (measure = 'steps')::boolean AS by_steps FROM goal WHERE workspace_id = $1 AND deleted_at IS NULL;

-- name: AssistantTrashRoots :many
-- get_trash: the root of each of the workspace's trash batches (ADR 0016, as the web's model/trash batchInfo: a list
-- whose parent, a task whose container — its parent task, else its list — is not in its batch; a tag; a goal), newest first,
-- with how many rows its batch holds and its container when that is in Trash itself (restored first). A batch with
-- several roots is corrupt; the tool leaves it out.
WITH counts AS (
    SELECT b.batch, count(*)::bigint AS items FROM (
        SELECT x.trash_batch_id AS batch FROM list x WHERE x.workspace_id = @workspace_id AND x.trash_batch_id IS NOT NULL
        UNION ALL
        SELECT y.trash_batch_id FROM task y WHERE y.workspace_id = @workspace_id AND y.trash_batch_id IS NOT NULL
        UNION ALL
        SELECT z.trash_batch_id FROM tag z WHERE z.workspace_id = @workspace_id AND z.trash_batch_id IS NOT NULL
        UNION ALL
        SELECT v.trash_batch_id FROM goal v WHERE v.workspace_id = @workspace_id AND v.trash_batch_id IS NOT NULL
    ) b GROUP BY b.batch
), roots AS (
    SELECT 'list'::text AS kind, l.id, l.trash_batch_id AS batch, l.name AS title, l.deleted_at,
           (p.deleted_at IS NOT NULL)::boolean AS container_trashed, coalesce(p.name, '')::text AS container
    FROM list l LEFT JOIN list p ON p.id = l.parent_id
    WHERE l.workspace_id = @workspace_id AND l.trash_batch_id IS NOT NULL
      AND p.trash_batch_id IS DISTINCT FROM l.trash_batch_id
    UNION ALL
    SELECT 'task'::text, t.id, t.trash_batch_id, t.title, t.deleted_at,
           CASE WHEN t.parent_task_id IS NULL THEN pl.deleted_at IS NOT NULL ELSE pt.deleted_at IS NOT NULL END,
           CASE WHEN t.parent_task_id IS NULL THEN pl.name ELSE coalesce(pt.title, '') END
    FROM task t JOIN list pl ON pl.id = t.list_id LEFT JOIN task pt ON pt.id = t.parent_task_id
    WHERE t.workspace_id = @workspace_id AND t.trash_batch_id IS NOT NULL
      AND CASE WHEN t.parent_task_id IS NULL THEN pl.trash_batch_id IS DISTINCT FROM t.trash_batch_id
               ELSE pt.trash_batch_id IS DISTINCT FROM t.trash_batch_id END
    UNION ALL
    SELECT 'tag'::text, g.id, g.trash_batch_id, g.name, g.deleted_at, false, ''::text
    FROM tag g WHERE g.workspace_id = @workspace_id AND g.trash_batch_id IS NOT NULL
    UNION ALL
    SELECT 'goal'::text, w.id, w.trash_batch_id, w.title, w.deleted_at, false, ''::text
    FROM goal w WHERE w.workspace_id = @workspace_id AND w.trash_batch_id IS NOT NULL
)
SELECT r.kind, r.id, r.batch, r.title, r.deleted_at, r.container_trashed, r.container, c.items
FROM roots r JOIN counts c ON c.batch = r.batch
ORDER BY r.deleted_at DESC, r.batch DESC, r.id;

-- name: AssistantSettings :one
-- The write tools: the person's settings row (time zone, default task length, default reminders); none until the
-- workspace's first bootstrap wrote it.
SELECT * FROM user_settings WHERE workspace_id = $1 AND user_id = $2;

-- name: AssistantTaskChains :many
-- create_tasks: each task of the workspace among @ids (a new subtask's parent) and its ancestors up to the top, in Trash
-- or not, nearest first (depth 1 = the task itself), whole rows: the new subtask's depth, list and the closed chain
-- it reopens. Depth-bounded as TaskAncestors.
WITH RECURSIVE chain AS (
    SELECT t.id AS root, t.id, t.parent_task_id, 1 AS depth
    FROM task t WHERE t.workspace_id = @workspace_id AND t.id = ANY(@ids::uuid[])
    UNION ALL
    SELECT c.root, p.id, p.parent_task_id, c.depth + 1
    FROM task p JOIN chain c ON p.id = c.parent_task_id
    WHERE p.workspace_id = @workspace_id AND c.depth < 64
)
SELECT c.root::uuid AS root, sqlc.embed(t) FROM chain c JOIN task t ON t.id = c.id ORDER BY c.root, c.depth;

-- name: AssistantEndKeys :many
-- create_tasks: the last sort key (byte order) of every task in each of @list_ids, subtasks included, and of the
-- subtasks of each of @parent_ids, closed and trashed rows included: the index the web's endSortKey reads
-- (engine.tasksIn and childrenOf), so a new task goes after all of them and never repeats a key.
SELECT 'list'::text AS kind, t.list_id AS id, max(t.sort_key)::text AS last_key
FROM task t WHERE t.workspace_id = @workspace_id AND t.list_id = ANY(@list_ids::uuid[]) GROUP BY t.list_id
UNION ALL
SELECT 'parent'::text, t.parent_task_id, max(t.sort_key)::text
FROM task t WHERE t.workspace_id = @workspace_id AND t.parent_task_id = ANY(@parent_ids::uuid[]) GROUP BY t.parent_task_id;

-- name: AssistantTagFacts :one
-- create_tasks: what a new tag's place and colour follow, as the web's tag create: the last sort key of the
-- workspace's tags (Trash included, byte order) and the colour of its newest live tag (by created_at, then id).
SELECT coalesce((SELECT max(g.sort_key) FROM tag g WHERE g.workspace_id = @workspace_id), '')::text AS last_key,
       coalesce((SELECT g.color FROM tag g WHERE g.workspace_id = @workspace_id AND g.deleted_at IS NULL
                 ORDER BY g.created_at DESC, g.id DESC LIMIT 1), '')::text AS newest_color;

-- name: AssistantTasksByIDs :many
-- The write tools' answer: the workspace's tasks among @ids (in Trash or not), each with its list's name and live
-- subtasks.
SELECT sqlc.embed(t), l.name AS list_name,
       (SELECT count(*) FROM task c WHERE c.parent_task_id = t.id AND c.deleted_at IS NULL)::bigint AS subtasks
FROM task t JOIN list l ON l.id = t.list_id
WHERE t.workspace_id = @workspace_id AND t.id = ANY(@ids::uuid[]);

-- name: AssistantContainerEnds :many
-- update_tasks: for each of @list_ids and @parent_ids, the last sort key (byte order) of its whole index — every task
-- of the list, subtasks included, or every subtask of the parent, closed and trashed rows included: where the web's
-- endSortKey puts a repeat's copy — and of its live siblings — the list's live top-level tasks, or the parent's live
-- subtasks: where the web's move puts a moved task (siblingsOf). A container without rows has no row here.
SELECT 'list'::text AS kind, t.list_id AS id, max(t.sort_key)::text AS last_key,
       coalesce(max(t.sort_key) FILTER (WHERE t.parent_task_id IS NULL AND t.deleted_at IS NULL), '')::text AS last_live_key
FROM task t WHERE t.workspace_id = @workspace_id AND t.list_id = ANY(@list_ids::uuid[]) GROUP BY t.list_id
UNION ALL
SELECT 'parent'::text, t.parent_task_id, max(t.sort_key)::text,
       coalesce(max(t.sort_key) FILTER (WHERE t.deleted_at IS NULL), '')::text
FROM task t WHERE t.workspace_id = @workspace_id AND t.parent_task_id = ANY(@parent_ids::uuid[]) GROUP BY t.parent_task_id;

-- name: AssistantLifeRecords :many
-- The life pages' records (ADR 0096) of whole collections, and those of names, a name being collection/key. Every row of
-- a name: of two the one the server took last counts (planner/life).
SELECT * FROM life_record
WHERE workspace_id = @workspace_id
  AND (collection = ANY(@collections::text[]) OR collection || '/' || key = ANY(@names::text[]));

-- name: AssistantJournalDays :many
-- The journal's days in a range, both ends included.
SELECT * FROM life_record
WHERE workspace_id = @workspace_id AND collection = 'moods' AND key BETWEEN @from_day::text AND @to_day::text;

-- name: AssistantDoors :one
-- What the person lets assistants see (ADR 0101); both false without a settings row.
SELECT COALESCE(bool_or(assistants_money), false)::boolean AS money, COALESCE(bool_or(assistants_journal), false)::boolean AS journal
FROM user_settings WHERE workspace_id = @workspace_id AND user_id = @user_id;

-- name: AssistantChanges :many
-- get_changes: what assistants changed for the account since @since, newest first, one page. Of a change that touched Money
-- or the Journal (its life records' collections, and the person's own exchange rates) it says so, for a closed page's are
-- left out. The steps themselves are not read.
SELECT a.id, a.client_name, a.tool, a.summary, a.titles, a.created_at, a.undone_at,
       EXISTS (SELECT 1 FROM jsonb_array_elements(a.steps) s,
                      LATERAL (SELECT coalesce(s->'after'->'lifeRecord', s->'before'->'lifeRecord') AS r) l
               WHERE l.r->>'collection' IN ('accounts', 'moves', 'tx', 'budgets')
                  OR (l.r->>'collection' = 'doc' AND l.r->>'key' = 'rates'))::boolean AS money,
       EXISTS (SELECT 1 FROM jsonb_array_elements(a.steps) s,
                      LATERAL (SELECT coalesce(s->'after'->'lifeRecord', s->'before'->'lifeRecord') AS r) l
               WHERE l.r->>'collection' = 'moods')::boolean AS journal
FROM assistant_action a
WHERE a.user_id = @user_id AND a.created_at >= @since
ORDER BY a.created_at DESC, a.id DESC
LIMIT @row_limit OFFSET @row_offset;

-- name: AssistantGoalCheckins :many
-- get_goals with one goal: its live check-ins, the latest first.
SELECT * FROM goal_checkin WHERE workspace_id = @workspace_id AND goal_id = @goal_id AND deleted_at IS NULL
ORDER BY date DESC, created_at DESC, id DESC LIMIT @row_limit;

-- name: AssistantCheckinsOfGoals :many
-- manage_goals: the live check-ins of the goals a call logs on.
SELECT * FROM goal_checkin WHERE workspace_id = @workspace_id AND goal_id = ANY(@goal_ids::uuid[]) AND deleted_at IS NULL
ORDER BY date DESC, created_at DESC, id DESC;

-- name: AssistantGoalSteps :many
-- manage_goals: the live open steps of the goals whose steps a call orders.
SELECT * FROM task WHERE workspace_id = @workspace_id AND goal_id = ANY(@goal_ids::uuid[]) AND deleted_at IS NULL
  AND status IN ('todo', 'backlog', 'note')
ORDER BY id;

-- name: AssistantSiblings :many
-- update_tasks: the live tasks beside which a patch places its task: those at the top level of @list_ids and the subtasks
-- of @parent_ids, in the person's order.
SELECT id, list_id, parent_task_id, sort_key FROM task
WHERE workspace_id = @workspace_id AND deleted_at IS NULL
  AND ((parent_task_id IS NULL AND list_id = ANY(@list_ids::uuid[])) OR parent_task_id = ANY(@parent_ids::uuid[]))
ORDER BY sort_key, id;

-- name: AssistantCalendars :many
-- update_calendars: the workspace's connected calendars with the service each comes from.
SELECT sqlc.embed(c), a.provider FROM external_calendar c JOIN calendar_account a ON a.id = c.account_id
WHERE c.workspace_id = $1 ORDER BY a.created_at, a.id, c.sort_key, c.id;

-- name: AssistantAttachments :many
-- get_task, read_attachment and manage_attachments: the workspace's attachments among @ids.
SELECT * FROM attachment WHERE workspace_id = @workspace_id AND id = ANY(@ids::uuid[]);
