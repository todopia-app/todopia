# ADR 0004 — Command results: runner-computed inverses and effect commands

- **Status:** accepted 2026-11-13 (M1c brainstorming); decision 2 amended by
  [ADR 0005](0005-effects-run-data-commands.md); decision 1 amended by
  [ADR 0008](0008-undo-coalescing.md) (undo coalescing).
- **Context:** [foundation design](../specs/2026-11-11-foundation-design.md) §6.7, §8.1, §8.2 and
  root `AGENTS.md` invariant 4; [M1c spec](../specs/2026-11-13-m1c-commands-ui-design.md) §2.

## Decision 1 — the runner computes the inverse

Invariant 4 says "commands return `{mutations, inverse}`". In M1c a command returns its
mutations; the command runner (`web/src/lib/commands`) computes the inverse from the visible
pre-image of the affected entities just before applying them (`CREATE ↔ PURGE`,
`UPDATE` → `UPDATE` with the old values of the masked fields, `DELETE ↔ RESTORE` of the same
batch). This is what foundation §6.7 already describes ("the inverse computed from the
pre-image"). A command may still return its own `inverse` when the generic one is not right.
Undo and redo apply a stack entry the same way, with fresh `clientMutId`s and a fresh trash batch
per `DELETE`, and recompute the inverse from the state at that moment.

- **Why:** one tested implementation instead of a hand-written inverse in every command (dozens
  by M2); a wrong hand-written inverse fails silently and only on `⌘Z`. Recomputing at every
  application keeps redo from writing stale values over a remote edit.
- **Cost:** the runner needs the store's visible state and the sync layer's pure `rebase` for
  multi-mutation commands; a command whose correct inverse is not the field-wise one must say so
  explicitly.

## Decision 2 — effect commands

Foundation §8.2 says every command returns mutations and an inverse and "commands never call the
network". Some user actions are not data changes: navigation, focusing an input, and account
operations (sign out, change password, link/unlink, delete account), which are server calls by
nature. A command result is therefore either **data** (mutations, one undo step) or an **effect**
(no mutations, never on the undo stack, optionally a promise of its outcome so a form can show
an error). Effects reach the network only through the `model/account` controller or the
`lib/auth` client, never `fetch` directly, and never write the store.

- **Why:** "every user action is a command" (invariant 2) must hold for account and navigation
  actions too, and they cannot be expressed as mutations.
- **Scope of invariant 1:** "the UI never awaits the network" is about user data. Account
  operations are server-side by nature and may await it (with their own timeouts); the data UI
  never does.
