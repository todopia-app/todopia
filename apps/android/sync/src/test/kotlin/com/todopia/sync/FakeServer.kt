// An in-process stand-in for the Go server's sync engine (server/internal/sync/engine, the idea of
// server/internal/sync/simclient_test.go and web/test/sync-harness.ts): mutations applied in arrival order with
// field-level last-writer-wins under the mask, server-owned fields, gapless sync ids, full post-images in every
// change, idempotent results by client_mut_id, the reject codes, trash cascades, batch RESTORE / PURGE (ADR 0016),
// idempotent link CREATE (ADR 0007), the payment gate (ADR 0064: an expired entitlement refuses every mutation but
// user_settings with PAYMENT_REQUIRED, recorded nowhere), bootstrap, paged pull, ResetRequired.
package com.todopia.sync

import java.time.Instant
import java.util.EnumMap
import java.util.TreeMap
import todopia.sync.v1.Ack
import todopia.sync.v1.Change
import todopia.sync.v1.Entitlement
import todopia.sync.v1.List as PbList
import todopia.sync.v1.ListKind
import todopia.sync.v1.Mutation
import todopia.sync.v1.MutationResult
import todopia.sync.v1.Op
import todopia.sync.v1.PullResponse
import todopia.sync.v1.Push
import todopia.sync.v1.PushResult
import todopia.sync.v1.Reject
import todopia.sync.v1.RejectCode
import todopia.sync.v1.Snapshot
import todopia.sync.v1.Tag
import todopia.sync.v1.Task
import todopia.sync.v1.TaskStatus
import todopia.sync.v1.TaskTag
import todopia.sync.v1.UserSettings
import todopia.sync.v1.Workspace

const val INBOX = "01900000-0000-7000-8000-0000000000a1"
const val SETTINGS = "01900000-0000-7000-8000-0000000000a2"

class FakeServer(val ws: String = WS, val userId: String = USER) {
    val rows: EnumMap<Kind, TreeMap<String, Row>> =
        EnumMap<Kind, TreeMap<String, Row>>(Kind::class.java).apply { for (k in Kind.entries) put(k, TreeMap()) }
    val log = ArrayList<Change>()
    var lastSyncId = 0L
        private set

    /** A pull or Hello with `since` below this answers ResetRequired (the change log was pruned). */
    var resetBelow = 0L
    private val results = HashMap<String, MutationResult>()
    private var clockMs = 1_800_000_000_000L
    private val listeners = ArrayList<(List<Change>) -> Unit>()

    /** Tests: force a verdict before the rules run. */
    var override: ((Mutation) -> RejectCode?)? = null

    init {
        // The workspace's own rows, as CreatePersonalWorkspaceTx writes them.
        val now = tick()
        commit(
            listOf(
                put(
                    Kind.LIST,
                    PbList(
                        id = INBOX,
                        workspace_id = ws,
                        name = "Inbox",
                        kind = ListKind.LIST_KIND_INBOX,
                        sort_key = "V",
                        created_at = now,
                        updated_at = now
                    ),
                    Op.OP_CREATE,
                    ""
                ),
                put(
                    Kind.USER_SETTINGS,
                    UserSettings(
                        id = SETTINGS,
                        workspace_id = ws,
                        user_id = userId,
                        created_at = now,
                        updated_at = now
                    ),
                    Op.OP_CREATE,
                    ""
                )
            )
        )
    }

    /** Called with every committed group of changes (the hub). */
    fun subscribe(l: (List<Change>) -> Unit): AutoCloseable {
        listeners.add(l)
        return AutoCloseable { listeners.remove(l) }
    }

    private fun tick(): Instant = Instant.ofEpochMilli(clockMs++)

    /** The server's clock (what the payment gate compares `access_until` with). */
    fun now(): Instant = Instant.ofEpochMilli(clockMs)

    /**
     * The billing block writes the account's entitlement (a system change, no client_mut_id); null removes it. The
     * gate reads it on every mutation, as the engine's apply reads it once per push.
     */
    fun setEntitlement(row: Entitlement?) {
        val id = row?.id ?: rows.getValue(Kind.ENTITLEMENT).keys.firstOrNull() ?: return // no row to purge
        val op =
            when {
                row == null -> Op.OP_PURGE
                rows.getValue(Kind.ENTITLEMENT).containsKey(id) -> Op.OP_UPDATE
                else -> Op.OP_CREATE
            }
        commit(listOf(put(Kind.ENTITLEMENT, row?.copy(workspace_id = ws, updated_at = tick()), op, "", id)))
    }

    /** The server's `hasAccess`: no row, no end, or an end after now (the plan is not read). */
    private fun hasAccess(): Boolean {
        val e = rows.getValue(Kind.ENTITLEMENT).values.firstOrNull() as Entitlement? ?: return true
        val until = e.access_until ?: return true
        return until.isAfter(now())
    }

    // ---- reads ----

    fun snapshot(): Snapshot {
        @Suppress("UNCHECKED_CAST")
        fun <T> of(k: Kind) = rows.getValue(k).values.toList() as List<T>
        return Snapshot(
            workspace = Workspace(id = ws, name = "Personal", kind = "personal"),
            lists = of(Kind.LIST),
            tasks = of(Kind.TASK),
            sync_id = lastSyncId,
            tags = of(Kind.TAG),
            task_tags = of(Kind.TASK_TAG),
            user_settings = of(Kind.USER_SETTINGS),
            attachments = of(Kind.ATTACHMENT),
            entitlements = of(Kind.ENTITLEMENT)
        )
    }

    fun needsReset(since: Long): Boolean = since > lastSyncId || since < resetBelow

    fun pull(since: Long, limit: Int = 1000): PullResponse {
        val after = log.filter { it.sync_id > since }
        val page = after.take(limit)
        return PullResponse(
            changes = page,
            to_sync_id = page.lastOrNull()?.sync_id ?: since,
            has_more = after.size > limit
        )
    }

    // ---- writes ----

    fun push(p: Push): PushResult = PushResult(results = p.mutations.map { apply(it) })

    fun apply(m: Mutation): MutationResult {
        results[m.client_mut_id]?.let { return it }
        if (Kind.of(m.entity) != Kind.USER_SETTINGS && !hasAccess()) {
            // Held, not final: no result is recorded, so the resend after payment applies.
            val code = RejectCode.REJECT_CODE_PAYMENT_REQUIRED
            return MutationResult(client_mut_id = m.client_mut_id, reject = Reject(code = code, message = code.name))
        }
        val out = ArrayList<Change>()
        val code = override?.invoke(m) ?: exec(m, out)
        val r =
            if (code != null) {
                MutationResult(client_mut_id = m.client_mut_id, reject = Reject(code = code, message = code.name))
            } else {
                commit(out)
                MutationResult(client_mut_id = m.client_mut_id, ack = Ack(sync_id = lastSyncId))
            }
        results[m.client_mut_id] = r
        return r
    }

    /** Pending (uncommitted) changes: row writes are applied to [rows] at once; [commit] numbers and publishes. */
    private fun commit(changes: List<Change>) {
        val numbered = changes.map { it.copy(sync_id = ++lastSyncId) }
        log.addAll(numbered)
        for (l in listeners.toList()) l(numbered)
    }

    private fun put(kind: Kind, row: Row?, op: Op, cmid: String, id: String = row?.let { Rows.id(it) } ?: ""): Change {
        if (row == null) rows.getValue(kind).remove(id) else rows.getValue(kind)[id] = row
        return Change(
            entity = kind.entity,
            entity_id = id,
            op = op,
            client_mut_id = cmid,
            list = row as? PbList,
            task = row as? Task,
            tag = row as? Tag,
            task_tag = row as? TaskTag,
            user_settings = row as? UserSettings,
            entitlement = row as? Entitlement
        )
    }

    private class Rejected(val code: RejectCode) : Exception()

    private fun reject(code: RejectCode): Nothing = throw Rejected(code)

    private fun exec(m: Mutation, out: MutableList<Change>): RejectCode? = try {
        if (m.client_mut_id.isEmpty() || m.id.isEmpty()) reject(RejectCode.REJECT_CODE_INVALID)
        val kind = Kind.of(m.entity) ?: reject(RejectCode.REJECT_CODE_INVALID)
        if (kind == Kind.ENTITLEMENT) reject(RejectCode.REJECT_CODE_FORBIDDEN) // the server's own rows
        when (m.op) {
            Op.OP_CREATE -> create(kind, m, out)
            Op.OP_UPDATE -> update(kind, m, out)
            Op.OP_DELETE -> delete(kind, m, out)
            Op.OP_RESTORE -> restore(kind, m, out)
            Op.OP_PURGE -> purge(kind, m, out)
            Op.OP_UNSPECIFIED -> reject(RejectCode.REJECT_CODE_INVALID)
        }
        null
    } catch (r: Rejected) {
        r.code
    }

    private val owned =
        setOf(
            "id",
            "workspace_id",
            "created_at",
            "updated_at",
            "deleted_at",
            "trash_batch_id",
            "completed_at",
            "user_id"
        )
    private val allowed =
        mapOf(
            Kind.LIST to setOf("parent_id", "name", "color", "emoji", "sort_key", "kind"),
            Kind.TASK to
                setOf(
                    "list_id", "parent_task_id", "title", "description_md", "status", "priority", "sort_key",
                    "schedule_kind", "start_date", "end_date", "start_at", "end_at", "tz", "rrule", "repeat_mode",
                    "exdates", "header_sort_key", "reminders", "cover"
                ),
            Kind.TAG to setOf("name", "color", "sort_key"),
            Kind.TASK_TAG to setOf("task_id", "tag_id"),
            Kind.USER_SETTINGS to Masks.SETTINGS_PATHS.toSet() - owned
        )

    private fun paths(kind: Kind, m: Mutation): List<String> {
        val paths = m.mask?.paths ?: reject(RejectCode.REJECT_CODE_INVALID)
        val ok = allowed[kind] ?: reject(RejectCode.REJECT_CODE_INVALID)
        if (paths.any { it !in ok }) reject(RejectCode.REJECT_CODE_INVALID)
        return paths
    }

    private fun live(kind: Kind, id: String): Row {
        val r = rows.getValue(kind)[id] ?: reject(RejectCode.REJECT_CODE_NOT_FOUND)
        if (Rows.trashed(r)) reject(RejectCode.REJECT_CODE_DELETED)
        return r
    }

    private fun stamped(kind: Kind, row: Row, now: Instant, created: Instant?): Row = when (row) {
        is PbList -> row.copy(workspace_id = ws, created_at = created ?: now, updated_at = now)

        is Tag -> row.copy(workspace_id = ws, created_at = created ?: now, updated_at = now)

        is TaskTag -> row.copy(workspace_id = ws, created_at = created ?: now, updated_at = now)

        is UserSettings -> row.copy(workspace_id = ws, created_at = created ?: now, updated_at = now)

        is Task -> {
            val closed = row.status == TaskStatus.TASK_STATUS_DONE || row.status == TaskStatus.TASK_STATUS_WONT_DO
            row.copy(
                workspace_id = ws,
                created_at = created ?: now,
                updated_at = now,
                completed_at = if (closed) row.completed_at ?: now else null
            )
        }

        else -> error("kind $kind")
    }

    private fun checkRefs(row: Row) {
        when (row) {
            is Task -> {
                live(Kind.LIST, row.list_id)
                if (row.parent_task_id.isNotEmpty()) {
                    if (row.parent_task_id == row.id ||
                        ancestors(row.parent_task_id).contains(row.id)
                    ) {
                        reject(RejectCode.REJECT_CODE_CYCLE)
                    }
                    live(Kind.TASK, row.parent_task_id)
                }
            }

            is PbList -> if (row.parent_id.isNotEmpty()) live(Kind.LIST, row.parent_id)

            is TaskTag -> {
                rows.getValue(Kind.TASK)[row.task_id] ?: reject(RejectCode.REJECT_CODE_NOT_FOUND)
                rows.getValue(Kind.TAG)[row.tag_id] ?: reject(RejectCode.REJECT_CODE_NOT_FOUND)
            }
        }
    }

    private fun ancestors(taskId: String): Set<String> {
        val out = LinkedHashSet<String>()
        var cur = (rows.getValue(Kind.TASK)[taskId] as? Task)?.parent_task_id.orEmpty()
        while (cur.isNotEmpty() &&
            out.add(cur)
        ) {
            cur = (rows.getValue(Kind.TASK)[cur] as? Task)?.parent_task_id.orEmpty()
        }
        return out
    }

    private fun create(kind: Kind, m: Mutation, out: MutableList<Change>) {
        if (kind == Kind.USER_SETTINGS || kind == Kind.ATTACHMENT) reject(RejectCode.REJECT_CODE_INVALID)
        val patch = Rows.patchOf(m) ?: reject(RejectCode.REJECT_CODE_INVALID)
        if (Rows.kindOf(patch) != kind) reject(RejectCode.REJECT_CODE_INVALID)
        val paths = paths(kind, m)
        val existing = rows.getValue(kind)[m.id]
        if (existing != null) {
            // A link CREATE of an existing id is an idempotent ack (ADR 0007, rule 1).
            if (kind != Kind.TASK_TAG) reject(RejectCode.REJECT_CODE_INVALID)
            val now = tick()
            out.add(put(kind, (existing as TaskTag).copy(updated_at = now), Op.OP_CREATE, m.client_mut_id))
            return
        }
        if (Kind.entries.any {
                it != kind && rows.getValue(it).containsKey(m.id)
            }
        ) {
            reject(RejectCode.REJECT_CODE_INVALID)
        }
        val empty: Row =
            when (kind) {
                Kind.LIST -> PbList(id = m.id)
                Kind.TASK -> Task(id = m.id)
                Kind.TAG -> Tag(id = m.id)
                else -> TaskTag(id = m.id)
            }
        val merged =
            if (kind == Kind.TASK_TAG) {
                val p = patch as TaskTag
                TaskTag(id = m.id, task_id = p.task_id, tag_id = p.tag_id)
            } else {
                Masks.apply(empty, patch, paths)
            }
        if (merged is Task && merged.list_id.isEmpty()) reject(RejectCode.REJECT_CODE_INVALID)
        if (merged is PbList && merged.kind == ListKind.LIST_KIND_INBOX) reject(RejectCode.REJECT_CODE_INBOX_IMMUTABLE)
        checkRefs(merged)
        out.add(put(kind, stamped(kind, merged, tick(), null), Op.OP_CREATE, m.client_mut_id))
    }

    private fun update(kind: Kind, m: Mutation, out: MutableList<Change>) {
        if (kind.immutable) reject(RejectCode.REJECT_CODE_INVALID)
        val patch = Rows.patchOf(m) ?: reject(RejectCode.REJECT_CODE_INVALID)
        if (Rows.kindOf(patch) != kind) reject(RejectCode.REJECT_CODE_INVALID)
        val paths = paths(kind, m)
        if (kind == Kind.LIST && "kind" in paths) reject(RejectCode.REJECT_CODE_INVALID)
        val cur = live(kind, m.id)
        if (cur is UserSettings && cur.user_id != userId) reject(RejectCode.REJECT_CODE_FORBIDDEN)
        if (cur is PbList && cur.kind == ListKind.LIST_KIND_INBOX &&
            paths.any { it != "sort_key" }
        ) {
            reject(RejectCode.REJECT_CODE_INBOX_IMMUTABLE)
        }
        val merged = Masks.apply(cur, patch, paths)
        if (merged is Task && merged.list_id.isEmpty()) reject(RejectCode.REJECT_CODE_INVALID)
        checkRefs(merged)
        val createdAt =
            when (cur) {
                is PbList -> cur.created_at
                is Task -> cur.created_at
                is Tag -> cur.created_at
                is UserSettings -> cur.created_at
                else -> null
            }
        val now = tick()
        out.add(put(kind, stamped(kind, merged, now, createdAt), Op.OP_UPDATE, m.client_mut_id))
        // A task that moves to another list takes its live subtree with it.
        if (cur is Task && merged is Task && cur.list_id != merged.list_id) {
            for (d in descendantTasks(listOf(m.id), liveOnly = true)) {
                val t = rows.getValue(Kind.TASK).getValue(d) as Task
                out.add(
                    put(Kind.TASK, t.copy(list_id = merged.list_id, updated_at = now), Op.OP_UPDATE, m.client_mut_id)
                )
            }
        }
    }

    private fun descendantLists(roots: List<String>, liveOnly: Boolean): List<String> {
        val out = ArrayList<String>()
        var frontier = roots
        while (frontier.isNotEmpty()) {
            val next =
                rows.getValue(Kind.LIST).values.map { it as PbList }
                    .filter { it.parent_id in frontier && (!liveOnly || it.deleted_at == null) && it.id !in out }
                    .map { it.id }
            out.addAll(next)
            frontier = next
        }
        return out
    }

    private fun descendantTasks(roots: List<String>, liveOnly: Boolean): List<String> {
        val out = ArrayList<String>()
        var frontier = roots
        while (frontier.isNotEmpty()) {
            val next =
                rows.getValue(Kind.TASK).values.map { it as Task }
                    .filter { it.parent_task_id in frontier && (!liveOnly || it.deleted_at == null) && it.id !in out }
                    .map { it.id }
            out.addAll(next)
            frontier = next
        }
        return out
    }

    private fun tasksIn(lists: Collection<String>, liveOnly: Boolean): List<String> =
        rows.getValue(Kind.TASK).values.map { it as Task }
            .filter { it.list_id in lists && (!liveOnly || it.deleted_at == null) }
            .map { it.id }

    private fun delete(kind: Kind, m: Mutation, out: MutableList<Change>) {
        if (!kind.trashable || m.trash_batch_id.isEmpty()) reject(RejectCode.REJECT_CODE_INVALID)
        if (rows.values.any { map ->
                map.values.any { Rows.batchOf(it) == m.trash_batch_id }
            }
        ) {
            reject(RejectCode.REJECT_CODE_INVALID)
        }
        val cur = live(kind, m.id)
        if (cur is PbList && cur.kind == ListKind.LIST_KIND_INBOX) reject(RejectCode.REJECT_CODE_INBOX_IMMUTABLE)
        val now = tick()
        val members = ArrayList<Pair<Kind, String>>()
        members.add(kind to m.id)
        when (kind) {
            Kind.LIST -> {
                val lists = listOf(m.id) + descendantLists(listOf(m.id), liveOnly = true)
                lists.drop(1).forEach { members.add(Kind.LIST to it) }
                tasksIn(lists, liveOnly = true).forEach { members.add(Kind.TASK to it) }
            }

            Kind.TASK -> descendantTasks(listOf(m.id), liveOnly = true).forEach { members.add(Kind.TASK to it) }

            else -> Unit
        }
        for ((k, id) in members) {
            val r = rows.getValue(k).getValue(id)
            out.add(put(k, Rows.trash(withUpdated(r, now), now, m.trash_batch_id), Op.OP_DELETE, m.client_mut_id))
        }
    }

    private fun withUpdated(r: Row, now: Instant): Row = when (r) {
        is PbList -> r.copy(updated_at = now)
        is Task -> r.copy(updated_at = now)
        is Tag -> r.copy(updated_at = now)
        else -> r
    }

    private fun batchRows(batch: String): List<Pair<Kind, String>> =
        listOf(Kind.LIST, Kind.TASK, Kind.TAG).flatMap { k ->
            rows.getValue(k).values.filter { Rows.batchOf(it) == batch }.map { k to Rows.id(it) }
        }

    private fun restore(kind: Kind, m: Mutation, out: MutableList<Change>) {
        if (!kind.trashable || m.trash_batch_id.isEmpty()) reject(RejectCode.REJECT_CODE_INVALID)
        val cur = rows.getValue(kind)[m.id] ?: reject(RejectCode.REJECT_CODE_NOT_FOUND)
        if (Rows.batchOf(cur) != m.trash_batch_id) reject(RejectCode.REJECT_CODE_NOT_FOUND)
        // The root: its container is not in the batch, and must be live.
        when (cur) {
            is PbList ->
                if (cur.parent_id.isNotEmpty()) {
                    val p = rows.getValue(Kind.LIST)[cur.parent_id] ?: reject(RejectCode.REJECT_CODE_DELETED)
                    if (Rows.batchOf(p) == m.trash_batch_id) reject(RejectCode.REJECT_CODE_INVALID)
                    if (Rows.trashed(p)) reject(RejectCode.REJECT_CODE_DELETED)
                }

            is Task -> {
                val l = rows.getValue(Kind.LIST)[cur.list_id] ?: reject(RejectCode.REJECT_CODE_DELETED)
                if (cur.parent_task_id.isNotEmpty()) {
                    val p = rows.getValue(Kind.TASK)[cur.parent_task_id] ?: reject(RejectCode.REJECT_CODE_DELETED)
                    if (Rows.batchOf(p) == m.trash_batch_id) reject(RejectCode.REJECT_CODE_INVALID)
                    if (Rows.trashed(p)) reject(RejectCode.REJECT_CODE_DELETED)
                }
                if (Rows.batchOf(l) == m.trash_batch_id) reject(RejectCode.REJECT_CODE_INVALID)
                if (Rows.trashed(l)) reject(RejectCode.REJECT_CODE_DELETED)
            }

            else -> Unit
        }
        val now = tick()
        for ((k, id) in batchRows(m.trash_batch_id)) {
            out.add(
                put(k, Rows.restore(withUpdated(rows.getValue(k).getValue(id), now)), Op.OP_RESTORE, m.client_mut_id)
            )
        }
    }

    private fun purge(kind: Kind, m: Mutation, out: MutableList<Change>) {
        if (kind == Kind.USER_SETTINGS) reject(RejectCode.REJECT_CODE_INVALID)
        val cur = rows.getValue(kind)[m.id] ?: reject(RejectCode.REJECT_CODE_NOT_FOUND)
        if (cur is PbList && cur.kind == ListKind.LIST_KIND_INBOX) reject(RejectCode.REJECT_CODE_INBOX_IMMUTABLE)
        val lists = ArrayList<String>()
        val tasks = ArrayList<String>()
        val tags = ArrayList<String>()
        val other = ArrayList<Pair<Kind, String>>()
        if (m.trash_batch_id.isNotEmpty()) {
            if (Rows.batchOf(cur) != m.trash_batch_id) reject(RejectCode.REJECT_CODE_NOT_FOUND)
            // The batch and everything nested in it (older batches included), leaf first.
            for ((k, id) in batchRows(m.trash_batch_id)) {
                when (k) {
                    Kind.LIST -> lists.add(id)
                    Kind.TASK -> tasks.add(id)
                    else -> tags.add(id)
                }
            }
            val allLists = (lists + descendantLists(lists, liveOnly = false)).distinct()
            lists.clear()
            lists.addAll(allLists)
            val allTasks = (tasks + tasksIn(lists, liveOnly = false)).distinct()
            tasks.clear()
            tasks.addAll((allTasks + descendantTasks(allTasks, liveOnly = false)).distinct())
        } else {
            when (cur) {
                is PbList ->
                    if (descendantLists(listOf(m.id), false).isNotEmpty() ||
                        tasksIn(listOf(m.id), false).isNotEmpty()
                    ) {
                        reject(RejectCode.REJECT_CODE_HAS_CHILDREN)
                    } else {
                        lists.add(m.id)
                    }

                is Task -> if (descendantTasks(
                        listOf(m.id),
                        false
                    ).isNotEmpty()
                ) {
                    reject(RejectCode.REJECT_CODE_HAS_CHILDREN)
                } else {
                    tasks.add(m.id)
                }

                is Tag -> tags.add(m.id)

                else -> other.add(kind to m.id)
            }
        }
        val links =
            rows.getValue(Kind.TASK_TAG).values.map { it as TaskTag }
                .filter { it.task_id in tasks || it.tag_id in tags }
                .map { it.id }
        val depthOfTask = { id: String -> ancestors(id).size }
        val depthOfList = { id: String ->
            var d = 0
            var c = (rows.getValue(Kind.LIST)[id] as? PbList)?.parent_id.orEmpty()
            while (c.isNotEmpty() && d < 64) {
                d++
                c = (rows.getValue(Kind.LIST)[c] as? PbList)?.parent_id.orEmpty()
            }
            d
        }
        val order =
            links.map { Kind.TASK_TAG to it } +
                tasks.sortedByDescending(depthOfTask).map { Kind.TASK to it } +
                lists.sortedByDescending(depthOfList).map { Kind.LIST to it } +
                tags.map { Kind.TAG to it } + other
        for ((k, id) in order) out.add(put(k, null, Op.OP_PURGE, m.client_mut_id, id))
    }
}
