# ADR 0006 — Sort-key rebalancing

- **Status:** accepted 2026-11-13 (M2b brainstorming)
- **Context:** [M2b spec](../specs/2026-11-13-m2b-lists-sidebar-design.md) §4.4; root `AGENTS.md`
  invariant 6; [ADR 0002](0002-open-sync-risks.md) (sort-key growth entry, now done).

## Decision

A reorder is still a one-field update of `sort_key`, **except a rebalance**: one command rewrites
the keys of a sibling set. `model/order.keyForDrop(siblings, movedId, index)` returns either a
plain key strictly between the neighbours at `index`, or a rebalance.

- **The set is the live rows only.** The live top-level tasks of one list (open and done) or the
  live lists of one parent. Trashed rows are never written: the server rejects an UPDATE of a
  trashed row with `DELETED`, which would drop the whole undo entry. They keep their old keys and a
  later restore puts them wherever their key falls (ties by id, `compareOrder`). The order of
  restored rows is not specified anywhere, so this is accepted.
- **Two triggers.** (1) The new key would be longer than `MAX_KEY_LENGTH` = 24 characters.
  (2) The neighbours are equal or out of order: concurrent appends from two devices produce equal
  keys, and `keyBetween` throws on them.
- **Deterministic even keys.** The rebalance assigns `core/order.evenKeys(n)` to the set in order,
  with the moved item at its new index: n valid keys spread evenly over the key space, each at
  most `ceil(log62(n + 1))` characters, identical for a given n. The command emits one UPDATE per
  row whose key changes (the moved item always included). One command is one undo step; the
  runner's generic inverse (ADR 0004) restores every old key.
- **Convergence.** Two devices rebalancing the same set in the same order compute the same keys,
  so field-level last-writer-wins converges. Devices that disagree on the set or the order
  still converge per field to one outcome; `compareOrder` (key, then id) keeps it total.
- **Not atomic over more than 100 siblings.** A push holds at most `MaxMutations` = 100; the
  outbox sends in batches of up to 100 in order, so a large rebalance spans several pushes. Each
  intermediate server state is still a valid order, so this is harmless.
- **Appends are unchanged.** `endSortKey` keeps growing by one character per ~61 appends.

## Consequences

- Invariant 6 in root `AGENTS.md` and foundation §5.2 "Ordering" point here.
- Keys never exceed 24 characters through drops, so they stay short as persistent data.
- Restored trashed rows may land among their old neighbours in a different position than before.
