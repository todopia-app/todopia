# ADR 0063 — App shell 195.5 KB gz and task editor 10.5 KB gz (links in titles and descriptions)

- **Status:** Accepted (owner 2026-12-02; limits in `web/.size-limit.json`). Amends
  [ADR 0061](0061-shell-budget-collapse-all.md) (`app shell`: 194.5 KB) and the lazy `task editor`
  budget (9.5 KB).
- **Context:** rendering markdown links (`[label](url)`) and bare `http(s)://` URLs cleanly in task
  titles across the web UI and enabling single-click opening of links in TipTap descriptions
  ([spec](../specs/2026-12-02-task-links-design.md)).

## Context

`plainTitle` and `safeLinkHref` (`core/title-links.ts`) run on the first frame for sidebar rows
(`TaskRow`), calendar cards/bars (`calendar-state.svelte.ts`), and `TaskEditorHost`, so they belong
in the app shell. Full segment + bare-URL parsing (`core/title-links-parse.ts`) and the inline
link view / hover edit button (`EDIT_2`, `EXTERNAL_LINK` in `task-editor-icons.ts`) live in the lazy
`task-editor` chunk so the app shell pays nothing for them.

Measured with `size-limit` after `pnpm build`:

| Chunk | Before (`main`) | After (split) | Limit |
|---|---|---|---|
| `app shell` | 194.41 KB | **195.20 KB** (+0.79 KB) | **195.5 KB** (was 194.5 KB) |
| `task editor` (lazy) | ~9.48 KB | **10.20 KB** (+0.72 KB) | **10.5 KB** (was 9.5 KB) |
| `editor` (lazy) | 149.66 KB | **149.83 KB** (+0.17 KB) | 150 KB (unchanged) |

## Decision

1. **The app shell budget is 195.5 KB gz** (`web/.size-limit.json` "app shell").
2. **The lazy `task editor` chunk budget is 10.5 KB gz** (`web/.size-limit.json` "task editor").
3. **The lazy `editor` chunk budget stays 150 KB gz** (ADR 0062).

## Consequences

- About 0.30 KB of headroom in `app shell` and `task editor`, keeping both ceilings tight enough to
  catch accidental regressions.
