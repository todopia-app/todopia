# ADR 0029 — The app shell budget is 170 KB gz

- **Status:** Accepted (owner, 2026-11-20: took the list row's "+" with the raise to 170 KB proposed alongside it).
  Amends [ADR 0028](0028-shell-budget-169-kb.md) (169 KB) and §12.1 of the
  [foundation design](../specs/2026-11-11-foundation-design.md) (the "App shell JS" row).
- **Context:** the UX polish pass 4 (branch `polish/ux-polish-4`, 2026-11-20).

## Context

ADR 0028 set the shell at ≤ 169 KB gz; it measured 168.48 KB after the pass 4's month dropdown (itself a lazy chunk).
Two owner-approved sidebar actions followed:

- **Add subtask** ([spec](../specs/2026-11-20-add-subtask-design.md)): a "+" among a task row's hover actions, the
  command `task.newSubtask`, the `subtask-draft` row and the sidebar's focus port. With it the shell was 168.99 KB —
  after dropping the draft's placement in the flat modes (Priority / Tag mode open the editor instead).
- **A list row's "+"**: a task at the top of the list (`task.new {group, top}`, `task.create {top}`, `startSortKey`,
  the list's top draft row). With it the shell measured **169.28 KB gz**: 284 B over.

Both are row controls and focus ports the sidebar renders at first paint, and the commands are in the registry the shell
builds; the drafts themselves are already in the lazy drafts chunk (Motto 2026-11-20). Moving the row buttons into a
lazy chunk would make the sidebar's rows load in two steps.

## Decision

1. **The app shell budget is 170 KB gz** (`web/.size-limit.json` "app shell"), enforced by `make check` as before.
2. **The lazy-chunk discipline stays** (ADRs 0019, 0024, 0026, 0027, 0028, unchanged).

## Consequences

- The shell is about 169.3 KB gz at this decision: about **0.7 KB of headroom**.
- The next raise needs an ADR again: the owner's decision, with the trims already tried listed here and in the earlier ADRs.
- First load grows by about 0.3 KB gz over ADR 0028's limit; warm starts are unaffected (the shell is cached).
