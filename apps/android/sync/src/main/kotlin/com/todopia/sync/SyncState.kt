// Port of the state machine of web/src/lib/sync/engine.ts: confirmed rows, the outbox, acked-awaiting-delta, the
// overlay and the applies (mutate, push results, deltas, a bootstrap replace, hydrate). No I/O: writes go to
// [persist], which only queues. The web's archive (ADR 0014) and its cross-tab guards are left out (spec §5.1).
package com.todopia.sync

import com.todopia.core.Ids
import java.util.EnumMap
import todopia.sync.v1.Delta
import todopia.sync.v1.Mutation
import todopia.sync.v1.Op
import todopia.sync.v1.PushResult
import todopia.sync.v1.RejectCode
import todopia.sync.v1.Snapshot

internal class Acked(val mutation: Mutation, val syncId: Long)

/** One kind: `confirmed` is the last server state; `visible` is confirmed with the pending mutations on top. */
internal class KindStore {
    val confirmed = HashMap<String, Row>()
    val visible = HashMap<String, Row>()

    /** Rebase one entity; true when its visible value changed. */
    fun recompute(id: String, overlay: List<Mutation>): Boolean {
        val next = Rebase.rebase(confirmed[id], overlay)
        val prev = visible[id]
        if (next == prev) return false
        if (next == null) visible.remove(id) else visible[id] = next
        return true
    }

    /** Every row leaves (a wipe); returns the ids that were visible. */
    fun clear(): Set<String> {
        val ids = visible.keys.toSet()
        confirmed.clear()
        visible.clear()
        return ids
    }
}

internal enum class DeltaOutcome { IGNORED, GAP, APPLIED }

/** Not thread-safe: the engine's main thread owns it (hydrate builds a fresh one off main and hands it over). */
internal class SyncState(private val workspaceId: String, private val persist: (PersistOp) -> Unit) {
    val stores: EnumMap<Kind, KindStore> = EnumMap<Kind, KindStore>(Kind::class.java).apply {
        for (k in Kind.entries) put(k, KindStore())
    }
    val outbox = Outbox()

    // Acked by the server but whose change has not reached the cursor yet: still part of the overlay, so the entity
    // does not flicker whichever of Ack and Delta arrives first.
    private var acked: MutableList<Acked> = ArrayList()
    private val ackedById = HashMap<String, Acked>()

    // Outbox entries the server answered with PAYMENT_REQUIRED (ADR 0064): still pending and in the overlay, but not
    // sent until the account can edit again or a new link asks once more. Never persisted: a restart re-learns it.
    val held = HashSet<String>()

    // Mutations whose own change (Change.client_mut_id) reached us; they no longer mask the row.
    private val applied = HashSet<String>()

    // Confirmed trashed rows of trashable kinds by `trash_batch_id`: batch ops touch O(batch) rows.
    private val confirmedByBatch = HashMap<String, HashMap<String, Kind>>()
    private val changed = EnumMap<Kind, LinkedHashSet<String>>(Kind::class.java).apply {
        for (k in Kind.entries) put(k, LinkedHashSet())
    }

    var cursor = 0L
        private set
    var needsBootstrap = true

    val ackedCount: Int get() = acked.size

    fun store(kind: Kind): KindStore = stores.getValue(kind)

    /** True when the server has the row: confirmed, or this device's acked CREATE whose change is still to come. */
    fun isConfirmed(kind: Kind, id: String): Boolean {
        if (store(kind).confirmed.containsKey(id)) return true
        return acked.any { it.mutation.op == Op.OP_CREATE && it.mutation.entity == kind.entity && it.mutation.id == id }
    }

    // ---- hydrate ----

    /** Load the stored state (off main, into a fresh instance). */
    fun hydrate(loaded: Loaded) {
        val cur = loaded.meta[Meta.cursor(workspaceId)]?.toLongOrNull()
        if (cur != null) {
            cursor = cur
            // A cursor with a different (or no) known-kind set: changes of kinds this build did not understand were
            // skipped, so a catch-up cannot be trusted. Re-bootstrap.
            needsBootstrap = loaded.meta[Meta.kinds(workspaceId)] != Kind.SNAPSHOT_SHAPE
        }
        for (r in loaded.rows) {
            if (Rows.workspaceId(r.row) != workspaceId) continue
            setConfirmed(r.kind, r.row, Rows.id(r.row))
        }
        outbox.restore(loaded.outbox)
        // A clock that went backwards across the restart must not order new mutations before these.
        loaded.outbox.maxOfOrNull { Ids.millisOfOrNull(it.client_mut_id) ?: -1L }?.let {
            if (it >=
                0
            ) {
                Ids.floorMillis(it)
            }
        }
        recomputeAll(emptyMap(), overlays())
    }

    // ---- local mutations ----

    /** Validate (throws on a programmer error, before anything applies), enqueue and apply. */
    fun mutate(ms: List<Mutation>) {
        val seen = HashSet<String>()
        for (m in ms) {
            require(m.client_mut_id.isNotEmpty()) { "mutation without client_mut_id" }
            require(m.id.isNotEmpty()) { "mutation without entity id" }
            require(m.op != Op.OP_UNSPECIFIED) { "mutation without op" }
            val kind = requireNotNull(Kind.of(m.entity)) { "mutation without entity kind" }
            val patch = Rows.patchOf(m)
            require(patch == null || Rows.kindOf(patch) == kind) { "mutation patch does not match entity kind" }
            require(seen.add(m.client_mut_id) && !outbox.has(m.client_mut_id)) {
                "duplicate client_mut_id ${m.client_mut_id}"
            }
        }
        for (m in ms) {
            outbox.enqueue(m)
            persist(PersistOp.PutOutbox(workspaceId, m))
        }
        for ((id, kind) in touched(ms)) recompute(kind, id)
    }

    // ---- push results ----

    /**
     * Settle the mutations a push result names; returns the rejects in order, each already rolled back. A
     * PAYMENT_REQUIRED keeps its mutation in the outbox and the overlay and marks it [held]: not a reject.
     */
    fun onPushResult(r: PushResult): List<Rejection> {
        val settled = ArrayList<Mutation>()
        val rejects = ArrayList<Rejection>()
        for (res in r.results) {
            val ack = res.ack
            val reject = res.reject
            if (ack == null && reject == null) continue // no verdict: keep the mutation
            if (reject?.code == RejectCode.REJECT_CODE_PAYMENT_REQUIRED) {
                if (outbox.has(res.client_mut_id)) held.add(res.client_mut_id)
                continue
            }
            val m = outbox.reject(res.client_mut_id) ?: continue // duplicate result: already handled
            held.remove(res.client_mut_id)
            persist(PersistOp.DelOutbox(res.client_mut_id))
            val wasApplied = applied.remove(res.client_mut_id)
            if (ack != null) {
                if (wasApplied) continue // its change already arrived; the overlay no longer held it
                // Keep the effect in the overlay until the cursor reaches the ack's sync id.
                if (ack.sync_id > cursor) {
                    val a = Acked(m, ack.sync_id)
                    acked.add(a)
                    ackedById[m.client_mut_id] = a
                } else {
                    settled.add(m)
                }
            } else if (reject != null) {
                settled.add(m)
                rejects.add(Rejection(m, reject.code, reject.message))
            }
        }
        if (settled.isNotEmpty()) for ((id, kind) in touched(settled)) recompute(kind, id)
        return rejects
    }

    // ---- deltas ----

    fun onDelta(d: Delta): DeltaOutcome {
        if (d.workspace_id != workspaceId) return DeltaOutcome.IGNORED
        if (d.to_sync_id <= cursor) return DeltaOutcome.IGNORED // duplicate or stale
        // A gap would lose changes. The server never produces one; re-sync from the cursor.
        if (d.from_sync_id > cursor) return DeltaOutcome.GAP
        val floor = cursor
        val touched = LinkedHashMap<String, Kind>()
        val unmasked = ArrayList<Mutation>()
        for (ch in d.changes) {
            if (ch.sync_id <= floor) continue
            val kind = Kind.of(ch.entity) ?: continue
            val row = Rows.rowOf(ch)
            // A row of another kind than the change names is malformed: skipped like an unknown kind.
            if (row != null && Rows.kindOf(row) != kind) continue
            setConfirmed(kind, row, ch.entity_id)
            if (row == null) {
                persist(PersistOp.DelEntity(kind, ch.entity_id))
            } else {
                persist(PersistOp.PutEntity(kind, row, ch.sync_id))
            }
            touched[ch.entity_id] = kind
            // The author's own change: its mutation no longer masks the row (the server may have normalized it); it
            // stays in the outbox until its Ack.
            if (ch.client_mut_id.isNotEmpty()) {
                val a = ackedById[ch.client_mut_id]
                val pending = outbox.get(ch.client_mut_id)
                // An acked batch op keeps masking until the cursor reaches its ack (`pruneAcked`): the ack's sync id
                // is the batch's last change, so a catch-up page that splits the batch never shows its later rows in
                // their old state. A batch op not acked yet unmasks with its root's change.
                if (a != null && ch.entity_id == a.mutation.id && !a.mutation.isBatchOp()) {
                    ackedById.remove(ch.client_mut_id)
                    acked.remove(a)
                    unmasked.add(a.mutation)
                } else if (a == null && pending != null && ch.entity_id == pending.id &&
                    !applied.contains(ch.client_mut_id)
                ) {
                    applied.add(ch.client_mut_id)
                    unmasked.add(pending)
                }
            }
        }
        setCursor(d.to_sync_id)
        // After the changes: a batch's members are its confirmed rows as they are now.
        touched(unmasked, touched)
        touched.putAll(pruneAcked())
        for ((id, kind) in touched) recompute(kind, id)
        return DeltaOutcome.APPLIED
    }

    private fun setCursor(c: Long) {
        cursor = c
        persist(PersistOp.PutMeta(Meta.cursor(workspaceId), c.toString()))
    }

    // ---- bootstrap ----

    /**
     * Replace the confirmed state wholesale; the outbox is kept and re-applied on top. The cursor may move backwards
     * (a server restore); persistence replaces the workspace in one transaction.
     */
    fun applySnapshot(s: Snapshot) {
        // Every row visible before the replace is recomputed, not only the confirmed ones (the web's `before`): a
        // row visible only through an acked CREATE that the prune below drops would otherwise stay on screen.
        val before = HashMap<String, Kind>()
        val rows = ArrayList<Row>()
        for (kind in Kind.entries) {
            val store = store(kind)
            for (id in store.visible.keys) before[id] = kind
            val incoming = Rows.snapshotRows(s, kind)
            if (store.confirmed.isNotEmpty()) {
                val next = incoming.mapTo(HashSet(incoming.size)) { Rows.id(it) }
                for (id in store.confirmed.keys.toList()) {
                    before[id] = kind
                    if (id !in next) setConfirmed(kind, null, id)
                }
            }
            for (row in incoming) {
                setConfirmed(kind, row, Rows.id(row))
                rows.add(row)
            }
        }
        persist(PersistOp.ReplaceWorkspace(workspaceId, rows, s.sync_id))
        // After the replace is queued, never before: a crash in between re-bootstraps once more.
        persist(PersistOp.PutMeta(Meta.kinds(workspaceId), Kind.SNAPSHOT_SHAPE))
        cursor = s.sync_id
        needsBootstrap = false
        before.putAll(pruneAcked())
        recomputeAll(before, overlays())
    }

    // ---- wipe ----

    /** Forget everything (sign-out): every visible row is reported removed. */
    fun wipe() {
        for ((kind, store) in stores) changed.getValue(kind).addAll(store.clear())
        outbox.restore(emptyList())
        held.clear()
        acked = ArrayList()
        ackedById.clear()
        applied.clear()
        confirmedByBatch.clear()
        cursor = 0
        needsBootstrap = true
    }

    // ---- changes ----

    /** The ids collected by the applies since the last drain; null when nothing changed. */
    fun drainChanges(): StoreChange? {
        var out: EnumMap<Kind, Set<String>>? = null
        for ((kind, set) in changed) {
            if (set.isEmpty()) continue
            if (out == null) out = EnumMap(Kind::class.java)
            out[kind] = set.toSet()
            set.clear()
        }
        return out?.let { StoreChange(it) }
    }

    // ---- helpers ----

    /** Update a store's confirmed row and keep [confirmedByBatch] in step for trashable kinds. */
    private fun setConfirmed(kind: Kind, row: Row?, id: String) {
        val store = store(kind)
        val oldBatch = Rows.batchOf(store.confirmed[id])
        val newBatch = Rows.batchOf(row)
        if (oldBatch != newBatch) {
            if (oldBatch.isNotEmpty()) {
                confirmedByBatch[oldBatch]?.let {
                    it.remove(id)
                    if (it.isEmpty()) confirmedByBatch.remove(oldBatch)
                }
            }
            if (newBatch.isNotEmpty()) confirmedByBatch.getOrPut(newBatch) { HashMap() }[id] = kind
        }
        if (row == null) store.confirmed.remove(id) else store.confirmed[id] = row
    }

    /**
     * Pending mutations of one entity in apply order: acked-awaiting-delta first, then the outbox. A batch op whose
     * batch is the confirmed row's (ADR 0016) is among them, in its place.
     */
    private fun overlay(kind: Kind, id: String): List<Mutation> {
        if (acked.isEmpty() && outbox.size == 0) return emptyList()
        val batch = Rows.batchOf(store(kind).confirmed[id])
        var out: MutableList<Mutation>? = null
        for (a in acked) {
            val m = a.mutation
            if (m.id == id || (batch.isNotEmpty() && m.trash_batch_id == batch && m.isBatchOp())) {
                (out ?: ArrayList<Mutation>().also { out = it }).add(m)
            }
        }
        val pending = outbox.pendingForWithBatch(id, batch)
        if (pending.isNotEmpty()) {
            if (applied.isEmpty() && out == null) return pending
            for (m in pending) {
                if (!applied.contains(m.client_mut_id)) (out ?: ArrayList<Mutation>().also { out = it }).add(m)
            }
        }
        return out ?: emptyList()
    }

    private fun recompute(kind: Kind, id: String) {
        if (store(kind).recompute(id, overlay(kind, id))) changed.getValue(kind).add(id)
    }

    /**
     * The entities whose overlay [ms] change, added to [into]: each one's entity and, for the batch ops among them,
     * every confirmed row of their batches.
     */
    private fun touched(
        ms: List<Mutation>,
        into: MutableMap<String, Kind> = LinkedHashMap()
    ): MutableMap<String, Kind> {
        var batches: MutableSet<String>? = null
        for (m in ms) {
            val kind = Kind.of(m.entity) ?: continue
            into[m.id] = kind
            if (m.isBatchOp()) (batches ?: LinkedHashSet<String>().also { batches = it }).add(m.trash_batch_id)
        }
        batches?.forEach { b -> confirmedByBatch[b]?.let { into.putAll(it) } }
        return into
    }

    /** Pending mutations grouped by entity (a batch op is in the list of every confirmed row of its batch). */
    private fun overlays(): Map<String, List<Mutation>> {
        val by = HashMap<String, MutableList<Mutation>>()
        if (acked.isEmpty() && outbox.size == 0) return by
        val pending = ArrayList<Mutation>()
        acked.mapTo(pending) { it.mutation }
        for (m in outbox.all()) if (!applied.contains(m.client_mut_id)) pending.add(m)
        for (m in pending) {
            by.getOrPut(m.id) { ArrayList(2) }.add(m)
            if (m.isBatchOp()) {
                confirmedByBatch[m.trash_batch_id]?.keys?.forEach { id ->
                    if (id != m.id) by.getOrPut(id) { ArrayList(2) }.add(m)
                }
            }
        }
        return by
    }

    /** Recompute every entity that is confirmed, was confirmed ([extra]), or has pending mutations. */
    private fun recomputeAll(extra: Map<String, Kind>, overlays: Map<String, List<Mutation>>) {
        for ((id, kind) in extra) {
            if (store(kind).recompute(id, overlays[id].orEmpty())) changed.getValue(kind).add(id)
        }
        for (kind in Kind.entries) {
            val store = store(kind)
            val ch = changed.getValue(kind)
            for (id in store.confirmed.keys) {
                if (extra.isNotEmpty() && extra.containsKey(id)) continue
                if (store.recompute(id, overlays[id].orEmpty())) ch.add(id)
            }
        }
        for ((id, list) in overlays) {
            val first = list.first()
            if (first.id != id || extra.containsKey(id)) continue
            val kind = Kind.of(first.entity) ?: continue
            val store = store(kind)
            if (!store.confirmed.containsKey(id) && store.recompute(id, list)) changed.getValue(kind).add(id)
        }
    }

    /** Drop acked mutations the cursor has reached; returns the entities whose overlay changed. */
    private fun pruneAcked(): Map<String, Kind> {
        val dropped = ArrayList<Mutation>()
        val keep = ArrayList<Acked>(acked.size)
        for (a in acked) {
            if (a.syncId > cursor) {
                keep.add(a)
            } else {
                ackedById.remove(a.mutation.client_mut_id)
                dropped.add(a.mutation)
            }
        }
        acked = keep
        return touched(dropped)
    }
}
