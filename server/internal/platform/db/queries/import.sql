-- Server imports (imports/run, ADR 0037, the TickTick import spec §5.6, §5.7, §7). import_run
-- and import_entity are server-only: never synced, read by the runner and the import API.

-- name: InsertImportRun :exec
-- A run's record, written after its apply committed, in one batch with its entities and
-- FinishImportRun.
INSERT INTO import_run (id, workspace_id, user_id, source, started_at, watermark, summary)
VALUES (@id, @workspace_id, @user_id, @source, @started_at, @watermark, @summary);

-- name: FinishImportRun :exec
UPDATE import_run SET finished_at = @finished_at WHERE id = @id;

-- name: InsertImportEntities :exec
-- What a run created, over parallel arrays: one statement that pipelines in the run record's batch
-- (a :copyfrom would widen q.DBTX with CopyFrom, which db.RunBatch's recorders cannot implement).
INSERT INTO import_entity (run_id, kind, entity_id, source_key)
SELECT @run_id::uuid, unnest(@kinds::text[]), unnest(@entity_ids::uuid[]), unnest(@source_keys::text[]);

-- name: ImportRunsByWorkspace :many
-- Every run of a workspace, newest first (Settings → Import; the watermark of the next import).
SELECT * FROM import_run WHERE workspace_id = $1
ORDER BY started_at DESC, id DESC;

-- name: GetImportRun :one
SELECT * FROM import_run WHERE id = @id AND workspace_id = @workspace_id;

-- name: MarkImportRunUndone :exec
UPDATE import_run SET undone_at = @undone_at WHERE id = @id AND undone_at IS NULL;

-- name: ImportEntitiesByRun :many
-- The live lists, tags and tasks a run created, with their place (a task's list and parent, a
-- list's parent): what its undo deletes. Trashed and purged ones are left out.
SELECT 'task'::text AS kind, t.id AS entity_id, t.list_id AS list_id, t.parent_task_id AS parent_id
FROM import_entity e JOIN task t ON t.id = e.entity_id
WHERE e.run_id = @run_id AND e.kind = 'task' AND t.workspace_id = @workspace_id AND t.deleted_at IS NULL
UNION ALL
SELECT 'list'::text, l.id, NULL::uuid, l.parent_id
FROM import_entity e JOIN list l ON l.id = e.entity_id
WHERE e.run_id = @run_id AND e.kind = 'list' AND l.workspace_id = @workspace_id AND l.deleted_at IS NULL
UNION ALL
SELECT 'tag'::text, g.id, NULL::uuid, NULL::uuid
FROM import_entity e JOIN tag g ON g.id = e.entity_id
WHERE e.run_id = @run_id AND e.kind = 'tag' AND g.workspace_id = @workspace_id AND g.deleted_at IS NULL
ORDER BY 1, 2;

-- name: ImportKnownEntities :many
-- The live tasks and lists the workspace's not-undone runs of @source created, with their source
-- keys, by key then id (a key's lowest id first: occurrence copies share a key, spec §7).
SELECT e.kind, e.entity_id, e.source_key
FROM import_entity e JOIN import_run r ON r.id = e.run_id
WHERE r.workspace_id = @workspace_id AND r.source = @source AND r.undone_at IS NULL
  AND (
      (e.kind = 'task' AND EXISTS (SELECT 1 FROM task t WHERE t.id = e.entity_id AND t.workspace_id = r.workspace_id AND t.deleted_at IS NULL))
      OR (e.kind = 'list' AND EXISTS (SELECT 1 FROM list l WHERE l.id = e.entity_id AND l.workspace_id = r.workspace_id AND l.deleted_at IS NULL))
  )
ORDER BY e.kind, e.source_key, e.entity_id;

-- name: ImportedTaskKeys :many
-- The source keys of every task the workspace's not-undone runs of @source created, deleted since or
-- not: what a source without creation times has brought already (Todoist spec §6).
SELECT DISTINCT e.source_key
FROM import_entity e JOIN import_run r ON r.id = e.run_id
WHERE r.workspace_id = @workspace_id AND r.source = @source AND r.undone_at IS NULL AND e.kind = 'task';

-- name: LiveListsForImport :many
SELECT id, parent_id, name, sort_key, kind FROM list
WHERE workspace_id = $1 AND deleted_at IS NULL
ORDER BY sort_key, id;

-- name: LiveTagsForImport :many
SELECT id, name, sort_key FROM tag
WHERE workspace_id = $1 AND deleted_at IS NULL
ORDER BY sort_key, id;

-- name: NewestCustomListColor :one
-- The colour of the newest live custom list ('' for none): the next list takes the hue after it
-- (list.NextHue, the web's nextHue).
SELECT COALESCE((
    SELECT color FROM list
    WHERE workspace_id = $1 AND kind = 'custom' AND deleted_at IS NULL
    ORDER BY created_at DESC, id DESC LIMIT 1
), '')::text AS color;

-- name: NewestTagColor :one
-- The colour of the newest live tag ('' for none).
SELECT COALESCE((
    SELECT color FROM tag
    WHERE workspace_id = $1 AND deleted_at IS NULL
    ORDER BY created_at DESC, id DESC LIMIT 1
), '')::text AS color;

-- name: LastTaskSortKey :one
-- The last sort_key among the live top-level tasks of @list_id (@parent_task_id NULL), or among
-- the live children of @parent_task_id (@list_id is then ignored); '' for none.
SELECT COALESCE(max(sort_key), '')::text AS sort_key FROM task
WHERE workspace_id = @workspace_id AND deleted_at IS NULL
  AND CASE WHEN sqlc.narg(parent_task_id)::uuid IS NULL
           THEN list_id = sqlc.narg(list_id)::uuid AND parent_task_id IS NULL
           ELSE parent_task_id = sqlc.narg(parent_task_id)::uuid END;

-- name: ImportForeignChildren :many
-- The live tasks a run did not create that sit directly under one of its tasks or anywhere in
-- one of its lists: what its undo keeps (spec §5.7).
SELECT t.id, t.list_id, t.parent_task_id, t.sort_key FROM task t
WHERE t.workspace_id = @workspace_id AND t.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'task' AND e.entity_id = t.id)
  AND (
      t.parent_task_id IN (SELECT e.entity_id FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'task')
      OR t.list_id IN (SELECT e.entity_id FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'list')
  )
ORDER BY t.list_id, t.sort_key, t.id;

-- name: ImportForeignTagged :many
-- The run's tags that a live task it did not create carries: its undo keeps them (when live).
SELECT DISTINCT tt.tag_id FROM task_tag tt JOIN task t ON t.id = tt.task_id
WHERE tt.workspace_id = @workspace_id AND t.deleted_at IS NULL
  AND tt.tag_id IN (SELECT e.entity_id FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'tag')
  AND NOT EXISTS (SELECT 1 FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'task' AND e.entity_id = tt.task_id)
ORDER BY tt.tag_id;

-- name: ImportTrashedRows :many
-- The workspace's trashed tasks and lists and the run's trashed tags, each with its batch, what it
-- hangs on (a task's parent task and list, a list's parent as container_id), whether it is a root
-- of its batch (nothing it hangs on is in the batch) and whether the run created it: the undo
-- purges the batches rooted at the run's rows and counts the person's rows that go with them.
SELECT 'task'::text AS kind, t.id, t.trash_batch_id AS batch, t.parent_task_id, t.list_id AS container_id,
       (NOT EXISTS (SELECT 1 FROM task p WHERE p.id = t.parent_task_id AND p.trash_batch_id = t.trash_batch_id)
        AND NOT EXISTS (SELECT 1 FROM list p WHERE p.id = t.list_id AND p.trash_batch_id = t.trash_batch_id))::bool AS is_root,
       EXISTS (SELECT 1 FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'task' AND e.entity_id = t.id)::bool AS of_run
FROM task t WHERE t.workspace_id = @workspace_id AND t.deleted_at IS NOT NULL
UNION ALL
SELECT 'list'::text, l.id, l.trash_batch_id, NULL::uuid, l.parent_id,
       NOT EXISTS (SELECT 1 FROM list p WHERE p.id = l.parent_id AND p.trash_batch_id = l.trash_batch_id)::bool,
       EXISTS (SELECT 1 FROM import_entity e WHERE e.run_id = @run_id AND e.kind = 'list' AND e.entity_id = l.id)::bool
FROM list l WHERE l.workspace_id = @workspace_id AND l.deleted_at IS NOT NULL
UNION ALL
SELECT 'tag'::text, g.id, g.trash_batch_id, NULL::uuid, NULL::uuid, true, true
FROM import_entity e JOIN tag g ON g.id = e.entity_id
WHERE e.run_id = @run_id AND e.kind = 'tag' AND g.workspace_id = @workspace_id AND g.deleted_at IS NOT NULL
ORDER BY 1, 2;
