# ADR 0064 — Access and billing: a server-owned entitlement and held mutations

- **Status:** Accepted (owner approved the billing spec 2026-12-04).
- **Amended:** access has two levels since [ADR 0110](0110-two-levels.md).
- **Context:** [Billing spec](../specs/2026-12-04-billing-design.md). Extends ADR 0045's read-only server kinds;
  amends the sync engine's reject contract (a reject rolls the client's mutation back) and invariant 3's reach
  (server-side refusal by account state, not by row rules).

## Context

The cloud becomes a 14-day trial, then paid. When access ends, nothing may be lost or deleted: data stays readable
and exportable, edits pause. todopia is local-first, so edits reach the server late, sometimes days after they were
made offline. A plain reject rolls an edit back on the client: enforcing the trial with one would erase offline work.
A gate in the clients alone is bypassed with devtools.

## Decision

1. **`entitlement`, a server-owned entity kind** (`EntityKind` 10, protocol version 9): one row per account (plan,
   `access_until`, `renews`, `payment_failed`, `trial_ends_at`), written only by the server through
   `Engine.ApplySystemFn`, refused to clients. Expired is derived (`access_until` in the past), never stored. A client
   reads a missing or unspecified row as "can edit".
2. **The server gates writes by account state.** With no access, the engine applies `user_settings` mutations and
   refuses every other mutation with `REJECT_CODE_PAYMENT_REQUIRED`. Reads, pulls, snapshots and the archive are never
   gated. HTTP endpoints that write (import, upload presign, calendar connect) answer 402.
3. **`PAYMENT_REQUIRED` is held, not rolled back.** A client keeps such a mutation in its outbox and overlay, skips
   it when pumping, and resends the outbox in order when its entitlement allows editing again (and once per new link).
   This is the one reject code that does not roll back.
4. **Old clients are told to upgrade instead.** A connection below protocol 9 whose push would receive
   `PAYMENT_REQUIRED` gets `UpgradeRequired{min: 9}` (HTTP 426); both engines halt with the outbox intact. Accounts
   with access keep syncing on old clients (`MinVersion` unchanged).
5. **Clients refuse up front** by their own clock (the command runner refuses non-settings mutations; inputs do not
   open), for the user's sake; the server's check is the guard.
6. **Background work pauses** for accounts without access (reminders, external calendar sync, trash and unreferenced
   attachment purges), so nothing is deleted while the user cannot restore it.
7. **A `billing` block** at server layer 5 owns Paddle, the access computation, webhooks and lifecycle mail; `sync`
   reads only the `entitlement` row it already stores. With no Paddle keys, billing is off and every row is
   `UNLIMITED` (self-host); production refuses to start that way unless told so explicitly.

## Consequences

- One primary-key read per push. Old Android builds of expired accounts stop syncing until updated (their edits
  wait in the outbox).
- Two engines (web, Android) gain a hold path and keep it test-for-test; iOS must port it before release.
- Adding the kind changes the snapshot shape: every new client re-bootstraps once.
