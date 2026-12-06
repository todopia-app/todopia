# ADR 0002: Open sync protocol risks

- **Status:** accepted as known risks (2026-11-12, M1a final review)
- **Context:** the M1a sync engine is complete and reviewed. The risks below are understood, have
  an owner and a milestone, and were judged not worth delaying M1a. Each one is also a reminder
  for whoever touches the area.

## Workspace epoch for restore detection (before the first production deploy)

A client detects a server restore only while its cursor is above the restored head
(`since > last_sync_id` gives ResetRequired). Once new writes push the head past that cursor,
the client is no longer detected: it holds changes that were lost and silently skips the new
changes that reused their sync ids. Clients at or below the restored head are safe. Interim
mitigation: the restore runbook in `deploy/AGENTS.md` bumps `last_sync_id` by more than the lost
tail plus `MaxPullGap` (it uses 1 000 000), so every client re-bootstraps. The proper fix
is a per-workspace epoch carried in Hello/Delta/Snapshot, regenerated on restore; the client
re-bootstraps whenever the epoch changes. Owner: before the first production deploy.

## WebSocket session revocation on logout (M1b) — done

An open WebSocket is authenticated once, at the upgrade. Logging out or revoking a session does
not close sockets that session opened, so a revoked session keeps receiving deltas until the
socket drops. M1b (identity) will close such sockets with a 4401 code when a session is
revoked, and the client will treat 4401 like an HTTP 401.

**Done (M1b):** the hub registers every socket by session token hash; a revocation commits, then
`CloseSessions`/`CloseSession` close the sockets with 4401 (the upgrade re-checks the session row
after registering), and the client treats 4401 as a 401.

## A second server instance

The hub publishes changes in order from one process, a per-workspace mutex orders publish
against commit, and pruning assumes a contiguous prefix of the change log. A second instance
would break all three, and socket revocation also needs cross-instance fan-out (the hub's
connection registry is in-process). If one is ever needed, the LISTEN/NOTIFY seam that replaces
the in-process hub must preserve per-workspace order (decision D4). Owner: whoever introduces a
second instance.

## Sort-key growth on repeated inserts at a fixed spot (M2) — done, ADR 0006

Fractional base-62 keys grow by a character when items are repeatedly inserted between the same
two neighbours. Keys are persistent data, so growth is permanent until rebalanced. A
rebalance story (renumber a sibling set in one mutation batch) is needed before M2
drag-and-drop makes this pattern common. Owner: M2. **Done — [ADR 0006](0006-sort-key-rebalancing.md).**

## Cross-tab outbox sharing (M1c)

Tabs of one browser profile share IndexedDB but not their pending (unsent) edits until a reload;
each tab is an independent client and the server dedupes, so this is safe but can look stale
for a moment. Web Locks / BroadcastChannel coordination is planned for M1c.
