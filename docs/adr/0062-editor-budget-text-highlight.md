# ADR 0062 — The lazy editor chunk budget is 150 KB gz (text highlight & selection toolbar)

- **Status:** Proposed 2026-12-02 (on `feature/text-highlight`; the limit in `web/.size-limit.json` is
  150 KB). Amends [ADR 0022](0022-attachments.md) (147 KB) for the lazy `editor` chunk.
- **Context:** adding TickTick-compatible inline text highlighting (`==text==`, `=={#rrggbb}text==`,
  legacy `**{#rrggbb}text**` read compatibility) and the floating selection formatting toolbar with
  a 6-colour highlight palette ([spec](../specs/2026-12-02-text-highlight-design.md)).

## Context

The lazy `editor` chunk (`dist/assets/editor-*.js`, never part of the app shell) was at 146.90 of
147 KB gz on `main` (0.10 KB headroom after folded headings). Adding inline text highlighting
required:

- A hand-written TipTap `Highlight` mark (`widgets/editor/highlight.ts`, no new npm dependency)
  with hex colour validation, `marked` inline tokenizer (`==…==`, `=={#rrggbb}…==`, legacy
  `**{#rrggbb}…**`), markdown serialisation, `Mod-Shift-h` shortcut, and input/paste rules.
- The floating selection formatting toolbar in `MarkdownEditor.svelte` (Bold, Italic, Strike, Code,
  1-click Highlight toggle, 6-colour swatch picker, and `Esc` dismissal), reusing `ui/anchorFloating`.

Measured with `size-limit` after `pnpm build`:

| Chunk | Before (`main`) | After (`feature/text-highlight`) | Limit |
|---|---|---|---|
| `app shell` | 194.41 KB | **194.41 KB** (+0.00 KB) | 194.5 KB (unchanged) |
| `search worker` | 7.98 KB | **8.03 KB** (+0.05 KB) | 12 KB (unchanged) |
| `editor` (lazy) | 146.90 KB | **149.66 KB** (+2.76 KB) | **150 KB** (was 147 KB) |

## Decision

1. **The lazy `editor` chunk budget is 150 KB gz** (`web/.size-limit.json` "editor").
2. **The app shell budget is unchanged** (194.5 KB gz, ADR 0061): zero bytes are added to initial
   boot.

## Consequences

- About 0.40 KB of headroom in the lazy `editor` chunk; the ceiling stays tight enough to catch
  accidental heavy dependencies in the editor.
