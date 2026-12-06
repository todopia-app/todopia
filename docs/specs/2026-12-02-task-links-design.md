# Links in task titles and descriptions — design

Owner, 2026-12-02: two screenshots from `todopia.app/app/`:
1. A TickTick-imported task whose title is `[Millco — Design Engineer & Product Partner\. Copenhagen & Remote](https://bymillco.com/)`, shown as raw markdown in the task editor, sidebar, and calendar ("markdown ссылки в title").
2. A task whose description holds an underlined URL `https://www.sportpitt.md/ru/equipment/dumbbells-barbells/hms-stc55-detail` that does nothing when clicked ("переход по ссылке не работает").

## 1. Intent & scope

- **Goals:**
  - Make links in task descriptions open immediately on a plain click (new tab, `noopener,noreferrer`), without breaking text selection or attachment (`att:`) links.
  - Render markdown links (`[label](url)`) and bare `http(s)://` URLs in task titles cleanly across the web app — clickable inside the task editor, clean readable text everywhere else (sidebar, calendar, subtasks, breadcrumbs, `⌘K`, trash, search) — without changing the stored `task.title` format or protocol.
- **Non-goals / anti-goals:**
  - No database migration, proto change, or TickTick importer rewrite: keeping raw markdown in `task.title` fixes already-imported tasks immediately and preserves TickTick compatibility.
  - Clicking a sidebar row or calendar card must never hijack opening/dragging the task to launch a browser tab.
  - Unsafe URL schemes (`javascript:`, `data:`, `vbscript:`, etc.) must never become clickable links.
  - Tasks without links in their title must have zero UX or DOM regressions in `TaskEditor`.

## 2. Approaches considered

### Title links in `TaskEditor`
- **Approach A (chosen): Inline clickable link view + hover pencil to edit.** When not focused and the title contains links, render the parsed segments inline with clickable `<a>` links (1-click open in a new tab) and a subtle edit button (`✎`, shown on hover / focus-within / touch) plus click-on-non-link-text and `⋯ → Rename` to switch into the `<textarea>` with the raw text.
  - *Tradeoff:* editing a title that is 100% a link takes a click on `✎` (or `Rename`) rather than clicking the link text itself.
  - *Why chosen:* most intuitive — clicking text that looks like a link opens it immediately without adding an extra vertical row to the compact popover.
- **Approach B (rejected): Click title always edits + domain chip below.** Keeps uniform click-to-edit on the title text and shows the target domain in a pill below, but adds vertical height to the compact popover and breaks the expectation that clicking a link opens it.

### Description links in `MarkdownEditor`
- **Plain click opens (chosen):** a primary-button single click on a safe link (`http:`, `https:`, `mailto:`) when no text is selected opens it directly. `Alt+click`, arrow keys, or clicking beside the link still allow editing text inside it.
- **Click opens floating Open/Edit bar + `⌘/Ctrl+click` opens (rejected):** safer for frequent link editing, but costs an extra click every time a user follows a saved URL.

## 3. Design

### 3.1 Pure title-link parser (`web/src/lib/core/title-links.ts`)
Placed in `core/` (rank 1, zero dependencies) so `search`, `model`, `widgets`, and `features` can all import it without crossing layer boundaries:
- Recognises:
  - Markdown links `[label](url)` (supporting escaped characters such as `\.`, `\[`, `\]` inside `label`, optional quoted CommonMark title, and one level of balanced parentheses in `url`).
  - Bare `https?://…` URLs (trimming trailing sentence punctuation `.`, `,`, `;`, `:`, `!`, `?`, and unbalanced closing brackets/parens).
- **Scheme allow-list:** only `http:`, `https:`, and `mailto:` (case-insensitive). Anything else stays literal plain text.
- **Unescaping:** CommonMark ASCII punctuation escapes (`\.`, `\-`, `\[`, `\]`, etc.) are unescaped inside markdown link labels; plain text outside markdown links is left untouched.
- **Exports:**
  - `parseTitleLinks(raw: string): TitleSegment[]` (`{ kind: "text"; text: string } | { kind: "link"; text: string; href: string }`).
  - `plainTitle(raw: string): string` — clean display text (fast path: returns `raw` immediately with zero allocations when `raw` contains neither `](` nor `://`).
  - `hasTitleLinks(raw: string): boolean` — fast check whether `raw` contains at least one valid link.

### 3.2 Task editor title (`web/src/lib/widgets/TaskEditor.svelte`)
- When `!hasTitleLinks(draft)` or `editingTitle` is true: renders the existing `<textarea>` unchanged.
- When `hasTitleLinks(draft)` and `!editingTitle`:
  - Renders `.title-view` (`data-task-title`, `id={titleId}`) matching `.title` typography and box metrics.
  - Link segments render as `<a class="title-link" href={seg.href} target="_blank" rel="noopener noreferrer">` with underline, `--primary` accent (or subtle hover underline), `cursor: var(--cursor-hand)`, and a compact external-link indicator; clicking stops propagation so it opens in a new tab without entering edit mode.
  - Clicking non-link text or empty space inside `.title-view` (when no text is selected) enters edit mode (`editingTitle = true`, focuses `<textarea>`).
  - An inline edit icon button (`aria-label="Edit title"`, pencil icon, visible on hover / `:focus-within` / `pointer: coarse`) also enters edit mode.
  - `takeFocus === "title"` (e.g. `⋯ → Rename`) enters edit mode and focuses `<textarea>`.
  - Committing (`Enter` / `blur`) or cancelling (`Esc`) leaves edit mode and returns to the rendered link view.
- Breadcrumbs and checkbox accessible labels use `plainTitle(...)`.

### 3.3 Read-only surfaces & search
- `TaskRow.svelte` (sidebar, search results, drag ghost): displays `plainTitle(task.title)` and uses it for accessible labels and search-match highlighting (`markSegments`), while inline rename (`editing`) still edits the raw `task.title`.
- `SubtaskList.svelte`, `calendar-state.svelte.ts` (`lookOf` → `Card`, `HeaderLanes`, `Ghost`), `palette-rows.ts` (`taskInfo`), and `features/trash`: display `plainTitle(...)`.
- `web/src/lib/search/client.ts`: indexes `plainTitle(t.title)` so queries match clean unescaped text and highlight offsets align with `TaskRow`.

### 3.4 Description links (`web/src/lib/widgets/editor/markdown.ts`, `MarkdownEditor.svelte`)
- Keep TipTap `Link` with `openOnClick: false` (its built-in handler lacks `noopener` and does not filter out `att:` links).
- Add a ProseMirror `handleClick` handler in `createMarkdownEditor`:
  - Triggers only on primary button (`event.button === 0`), single click (`event.detail <= 1`), without `Alt` (`!event.altKey`), when selection is collapsed (`view.state.selection.empty` and DOM selection collapsed).
  - Finds `target.closest("a[href]")` inside `view.dom`.
  - Allows only `http:`, `https:`, and `mailto:` URLs (`att:` and unknown schemes are ignored).
  - Opens `http:` / `https:` via `window.open(href, "_blank", "noopener,noreferrer")` (and `mailto:` via `window.open(href, "_self")`).
- Style `.md :global(a)` with `cursor: var(--cursor-hand)` in `MarkdownEditor.svelte`.

## 4. Constraints & verification

- Must pass web bundle budgets (`app shell` ≤ 194.5 KB gz, `task editor` ≤ 9.5 KB gz, `editor` ≤ 150 KB gz) and `pnpm layers`.
- Unit tests for `core/title-links.ts` (TickTick escapes, balanced parens, bare URLs, unsafe schemes, mixed text, fast path).
- Browser tests (Chromium & WebKit) for `MarkdownEditor` link clicks (plain click opens, drag selection / double-click / `Alt+click` / `att:` do not open) and `TaskEditor` / `TaskRow` / `Calendar` title link rendering, clicking, and editing.
- **Follow-up (separate ports):** Android and iOS parity for title-link rendering and plain-title search indexing.
