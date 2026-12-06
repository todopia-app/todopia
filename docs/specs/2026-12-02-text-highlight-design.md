# Text highlight in descriptions — design

Owner, 2026-12-02: "добавь подсветку как в tick tick" (screenshot showing an imported TickTick note whose `=={#ffe500}Антон Гладков==` had been turned into `**{#ffe500}Антон Гладков**` by the importer, beside TickTick rendering `Антон Гладков` with a yellow highlight). Autonomous branch (`feature/text-highlight`), full test coverage, ready for manual verification on localhost.

## 1. Markdown syntax & compatibility

- **Default highlight (yellow):** `==text==` (canonical form for the default TickTick yellow `#ffe500`).
- **Coloured highlight (TickTick backup format):** `=={#rrggbb}text==`, where `#rrggbb` is a 6-digit hex colour (case-insensitive on parse, normalised to lowercase `#rrggbb` on serialisation).
- **Single-line inline mark:** opening `==` is not followed by whitespace (or `=`), closing `==` is not preceded by whitespace (or `=`), and highlights do not span line breaks. Plain text like `a == b == c` or `====` stays literal. Nested inline formatting (`==**bold** and *italic*==`, `**==bold highlight==**`, `==[link](url)==`) is supported; code spans and fenced code blocks stay literal.
- **Already-imported TickTick notes (`**{#rrggbb}text**`):** earlier imports ran `boldHighlights`, turning TickTick's `=={#ffe500}text==` into `**{#ffe500}text**`. The markdown parser recognises `**{#rrggbb}text**` (where `{#rrggbb}` immediately follows `**` and wraps non-empty single-line inline text) as a coloured highlight mark so existing notes render cleanly immediately without re-importing. Editing and saving normalises it to `=={#rrggbb}text==`; untouched notes are never dirtied or rewritten.
- **TickTick importer (`server/internal/imports/ticktick/read.go`):** `boldHighlights` is removed so new imports preserve `==text==` and `=={#rrggbb}text==` verbatim.

## 2. Visual design (web)

- Rendered as semantic `<mark>` inside `.ProseMirror` (`MarkdownEditor.svelte`):
  - Default (`color: null`): `--hl: #ffe500`.
  - Custom (`color: "#rrggbb"`): `data-color="#rrggbb"` and inline `style="--hl:#rrggbb"` (strictly validated against `/^#[0-9a-f]{6}$/i`).
  - Adapts automatically to all 16 light and dark themes via `color-scheme` and `light-dark(color-mix(in srgb, var(--hl) 48%, transparent), color-mix(in srgb, var(--hl) 34%, transparent))` with a `color-mix(in srgb, var(--hl) 38%, transparent)` fallback and a `@media (forced-colors: active)` system `Mark` / `MarkText` pair.
  - Subtle rounded corners (`0.2em`), `0.04em 0.15em` padding, `box-decoration-break: clone` for clean multi-line wraps, `color: inherit` to preserve WCAG AA contrast across light and dark surfaces.
  - Zero tokens added to `tokens.css` and zero bytes added to the app shell.

## 3. Editing experience (web)

1. **Markdown input & paste rules:** typing `==word==` or `=={#rrggbb}word==` converts to a highlight mark immediately; pasting plain text with `==...==` or HTML `<mark>` preserves highlights.
2. **Keyboard shortcut:** `Mod-Shift-h` (`⇧⌘H` on Apple, `Ctrl+Shift+H` elsewhere) toggles the default highlight mark.
3. **Floating selection toolbar (`MarkdownEditor.svelte`):** selecting non-empty text outside code blocks (and while the `/` slash menu is closed) anchors a compact toolbar (`role="toolbar"`, `aria-label="Text formatting"`) above the selection via `anchorFloating(..., "top")`:
   - Inline marks: **Bold**, **Italic**, **Strikethrough**, **Inline code** (`aria-pressed` reflects active state).
   - **Highlight** split control:
     - Primary button toggles the default yellow highlight (or removes an active highlight in one click).
     - Palette toggle opens 6 TickTick-inspired swatches: Yellow (`#ffe500`, writes `==…==`), Orange (`#ff9f43`), Pink/Red (`#ff6b81`), Green (`#4cd964`), Blue (`#4da6ff`), Purple (`#b388ff`), plus **Remove highlight** when active.
   - `onmousedown={(e) => e.preventDefault()}` keeps the editor's selection intact; `Esc` closes the swatch picker / dismisses the toolbar without closing the enclosing `TaskEditor`.

## 4. Search indexing (`web/src/lib/search/markdown.ts`)

`plainText(md)` strips `=={#rrggbb}text==`, `==text==`, and legacy `**{#rrggbb}text**` markers so highlighted words index cleanly without `==` or hex codes.

## 5. Scope & follow-ups

- **Included in this branch:** web TipTap editor (`widgets/editor`), web search (`search/markdown.ts`), Go TickTick importer (`imports/ticktick`), spec, ADR for the lazy `editor` chunk budget, and unit + browser (Chromium & WebKit) + e2e tests.
- **Follow-up (separate ports):** Android (`apps/android`) and iOS (`apps/ios`) markdown renderers / search `plainText` parity (`=={#rrggbb}…==`, `==…==`, `**{#rrggbb}…**`, and highlight button in the mobile format bar).
