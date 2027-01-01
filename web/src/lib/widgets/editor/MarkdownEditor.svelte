<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { t } from "../../core/i18n";
  import type { HeadingFolds } from "../../model/heading-folds";
  import { anchorFloating } from "../../ui";
  import type { AttachmentsPort, Where } from "./attachments/port";
  import { DEFAULT_HIGHLIGHT_HEX, HIGHLIGHT_COLORS } from "./highlight";
  import { createMarkdownEditor, type FormatState, type MarkdownEditor } from "./markdown";
  import type { Block, SlashMenu, SlashState } from "./slash";

  // The description field (spec M2c §6.5): TipTap mounted into a div, the `/` menu, and the
  // reload of external changes. `doc` names the document (the task id) and `markdown` is its
  // stored text: when `doc` changes the field always loads the new text (a re-target); when only
  // `markdown` changes (undo, another device) it reloads unless it has focus, where the local text
  // wins and is saved on the next trigger (field-level last-writer-wins). A change that only
  // echoes what the field already shows (its own save coming back) keeps the field as it is.
  // Saving belongs to the owner (`onupdate`, `onblur`, `getMarkdown`, `isDirty`).
  let {
    doc,
    markdown,
    placeholder,
    label,
    onupdate,
    onblur,
    attachments,
    folds,
    editable = true,
  }: {
    doc: string;
    markdown: string;
    placeholder: string;
    label: string;
    onupdate: () => void;
    onblur: () => void;
    /** The app's attachments (M5d A28): the nodes' rows and uploads, paste, drop and the `/` items. */
    attachments?: AttachmentsPort;
    /** This device's folded headings, per task (`doc`); without it folds last while the field does. */
    folds?: HeadingFolds;
    /** False reads only (TipTap's `editable`; billing spec §5.4: an account without access); follows changes. */
    editable?: boolean;
  } = $props();

  let host = $state<HTMLDivElement>();
  let ed: MarkdownEditor | undefined;
  // What the field loaded last: the document and its stored text.
  let loadedDoc = "";
  let loaded = "";

  let slash = $state.raw<SlashState | null>(null);
  let active = $state(0);
  let list = $state<HTMLUListElement>();
  const listId = $props.id();

  let format = $state.raw<FormatState | null>(null);
  let paletteOpen = $state(false);
  let formatEl = $state<HTMLDivElement>();

  const menu: SlashMenu = {
    show(s) {
      // A new query starts at the first item; the same items keep the active one.
      if (slash === null || s.items.length !== slash.items.length || s.items.some((b, i) => b !== slash!.items[i])) active = 0;
      slash = s;
    },
    hide() {
      slash = null;
    },
    keydown(e) {
      // The plugin closes the menu on `Esc`; the key stops here, so the layers around the field
      // (the task editor, which closes on `Esc`) do not see it.
      if (e.key === "Escape") {
        e.stopPropagation();
        return true;
      }
      const items = slash?.items ?? [];
      if (items.length === 0) return false;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const step = e.key === "ArrowDown" ? 1 : -1;
        active = (active + step + items.length) % items.length;
        return true;
      }
      if (e.key === "Enter") {
        const b = items[active];
        if (b) slash!.choose(b);
        return true;
      }
      return false;
    },
  };

  onMount(() => {
    const first = untrack(() => ({ doc, markdown }));
    const store = untrack(() => folds);
    loadedDoc = first.doc;
    loaded = first.markdown;
    ed = createMarkdownEditor(host!, {
      markdown: first.markdown,
      placeholder,
      label,
      slash: menu,
      onFormat: (s) => {
        format = s;
        if (!s) paletteOpen = false;
      },
      onUpdate: () => onupdate(),
      onBlur,
      attachments: untrack(() => attachments),
      editable: untrack(() => editable),
      // The folds of the document shown: `loadedDoc` is set before every load.
      folds: store && { read: () => store.get(loadedDoc), write: (keys) => store.set(loadedDoc, keys) },
    });
    // Native bubble listener on `host` (not Svelte's document-delegated `onkeydown`) so `Esc`
    // stops before any native `keydown` listener on an enclosing `Popover` / `Dialog`.
    host!.addEventListener("keydown", onHostKeydown);
    return () => {
      host?.removeEventListener("keydown", onHostKeydown);
      ed?.destroy();
      ed = undefined;
    };
  });

  function reload(d: string, md: string) {
    if (!ed || (d === loadedDoc && md === loaded)) return;
    if (d === loadedDoc) {
      if (ed.hasFocus()) return;
      if (ed.getMarkdown() === md) {
        loaded = md;
        return;
      }
    }
    loadedDoc = d;
    loaded = md;
    ed.setMarkdown(md);
  }

  $effect(() => {
    const d = doc;
    const md = markdown;
    untrack(() => reload(d, md));
  });

  $effect(() => {
    const on = editable;
    untrack(() => ed?.setEditable(on));
  });

  // A change that arrived while the field had focus, and the user did not edit: load it now.
  function onBlur() {
    onblur();
    if (ed && !ed.dirty) reload(doc, markdown);
  }

  // The caret stays in the field, so the field names the open list and its active option (as a
  // combobox's input does; the attributes are ProseMirror's DOM, set here, not through TipTap).
  $effect(() => {
    const field = host?.querySelector<HTMLElement>(".ProseMirror");
    const b = slash?.items[active];
    if (!field) return;
    if (b) {
      field.setAttribute("aria-controls", listId);
      field.setAttribute("aria-autocomplete", "list");
      field.setAttribute("aria-activedescendant", `${listId}-${b.id}`);
    } else {
      for (const a of ["aria-controls", "aria-autocomplete", "aria-activedescendant"]) field.removeAttribute(a);
    }
  });

  // The list sits under the typed `/query` (the same placement path as every menu).
  $effect(() => {
    const el = list;
    const s = slash;
    if (!el || !s) return;
    let last = s.rect() ?? new DOMRect();
    return anchorFloating(
      {
        contextElement: host,
        getBoundingClientRect: () => (last = s.rect() ?? last),
      },
      el,
      "bottom-start",
    );
  });

  // The floating formatting bar sits above the selected text (flips below when near the top edge).
  $effect(() => {
    const el = formatEl;
    const f = format;
    if (!el || !f) return;
    let last = f.rect() ?? new DOMRect();
    return anchorFloating(
      {
        contextElement: host,
        getBoundingClientRect: () => (last = f.rect() ?? last),
      },
      el,
      "top",
    );
  });

  function onHostKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && format && !slash) {
      e.preventDefault();
      e.stopPropagation();
      if (paletteOpen) paletteOpen = false;
      else format = null;
    }
  }

  /** Whether swatch `value` matches the active highlight colour (`#ffe500` also matches the default yellow swatch). */
  function isActiveSwatch(f: FormatState, value: string | null): boolean {
    if (!f.highlight) return false;
    return value === null ? f.highlightColor === null || f.highlightColor === DEFAULT_HIGHLIGHT_HEX : f.highlightColor === value;
  }

  /** The document as markdown (the stored text before the field is mounted). */
  export function getMarkdown(): string {
    return ed?.getMarkdown() ?? markdown;
  }

  /** The user changed the document since it was loaded. */
  export function isDirty(): boolean {
    return ed?.dirty ?? false;
  }

  export function focus() {
    ed?.focus();
  }

  /** Files pasted or dropped on the task editor (M5d A26), inserted `at`. */
  export function attach(files: readonly File[], at: Where) {
    ed?.attach(files, at);
  }

  /** A file picker or the recorder at the caret (the `attach*` and `record*` commands). */
  export function pick(kind: "image" | "file" | "voice") {
    ed?.pick(kind);
  }

  function choose(b: Block) {
    slash?.choose(b);
  }
</script>

<div bind:this={host} class="md"></div>

{#if format && !slash}
  <!-- The selection stays in the field: pressing a toolbar control must not blur the editor. -->
  <div
    bind:this={formatEl}
    class="fmt"
    role="toolbar"
    aria-label={t("Text formatting")}
    tabindex="-1"
    onmousedown={(e) => e.preventDefault()}
  >
    <div class="fmt-row">
      <button type="button" class="fmt-btn" aria-label={t("Bold")} aria-pressed={format.bold} onclick={() => format?.toggle("bold")}>
        <strong>B</strong>
      </button>
      <button type="button" class="fmt-btn" aria-label={t("Italic")} aria-pressed={format.italic} onclick={() => format?.toggle("italic")}>
        <em>I</em>
      </button>
      <button type="button" class="fmt-btn" aria-label={t("Strikethrough")} aria-pressed={format.strike} onclick={() => format?.toggle("strike")}>
        <s>S</s>
      </button>
      <button type="button" class="fmt-btn fmt-code" aria-label={t("Code")} aria-pressed={format.code} onclick={() => format?.toggle("code")}>
        &lt;/&gt;
      </button>
      <span class="fmt-sep" aria-hidden="true"></span>
      <button
        type="button"
        class="fmt-btn"
        aria-label={t("Highlight")}
        aria-pressed={format.highlight}
        onclick={() => format?.toggleHighlight()}
      >
        <span class="hl-badge" style="--hl:{format.highlightColor ?? DEFAULT_HIGHLIGHT_HEX}">A</span>
      </button>
      <button
        type="button"
        class="fmt-btn fmt-caret"
        aria-label={t("Highlight color")}
        aria-expanded={paletteOpen}
        aria-haspopup="true"
        onclick={() => (paletteOpen = !paletteOpen)}
      >
        <span class="caret" aria-hidden="true"></span>
      </button>
    </div>
    {#if paletteOpen}
      <div class="fmt-swatches" role="group" aria-label={t("Highlight colors")}>
        {#each HIGHLIGHT_COLORS as c (c.label)}
          <button
            type="button"
            class="swatch"
            aria-label={t("Highlight {color}", { color: c.label })}
            aria-pressed={isActiveSwatch(format, c.value)}
            style="--swatch:{c.swatch}"
            onclick={() => {
              format?.setHighlight(c.value);
              paletteOpen = false;
            }}
          ></button>
        {/each}
        {#if format.highlight}
          <button
            type="button"
            class="swatch swatch-clear"
            aria-label={t("Remove highlight")}
            onclick={() => {
              format?.unsetHighlight();
              paletteOpen = false;
            }}
          >
            &times;
          </button>
        {/if}
      </div>
    {/if}
  </div>
{/if}

{#if slash && slash.items.length > 0}
  <!-- The caret stays in the field: a press on an option must not take the focus. -->
  <ul bind:this={list} id={listId} class="slash" role="listbox" aria-label={t("Insert block")}>
    {#each slash.items as b, i (b.id)}
      <!-- The keyboard works through the field (the suggestion plugin); an option only takes the pointer. -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li
        id="{listId}-{b.id}"
        class="option"
        role="option"
        aria-selected={i === active}
        onmousedown={(e) => e.preventDefault()}
        onpointermove={() => (active = i)}
        onclick={() => choose(b)}
      >
        {b.label}
      </li>
    {/each}
  </ul>
{/if}

<style>
  /* TipTap's DOM is not Svelte's: its rules are global, scoped under this field. */
  .md :global(.ProseMirror) {
    min-height: 1.5rem;
    outline: none;
    font-size: var(--body-size, var(--text-14));
    line-height: 1.55;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  .md :global(.ProseMirror > * + *) {
    margin-top: var(--space-2);
  }
  .md :global(p),
  .md :global(h1),
  .md :global(h2),
  .md :global(h3),
  .md :global(ul),
  .md :global(ol),
  .md :global(blockquote),
  .md :global(pre) {
    margin: 0;
  }
  .md :global(h1),
  .md :global(h2) {
    letter-spacing: -0.015em;
  }
  .md :global(h1) {
    font-size: calc(var(--body-size, var(--text-14)) * 18 / 14);
    font-weight: 600;
  }
  .md :global(h2) {
    font-size: calc(var(--body-size, var(--text-14)) * 16 / 14);
    font-weight: 600;
  }
  .md :global(h3) {
    font-size: var(--body-size, var(--text-14));
    font-weight: 600;
  }
  /* Folded headings (`folds.ts`): the chevron sits in the gutter at the heading's left, shown on
     hover and always while folded or on a touch screen; a folded heading ends in an ellipsis and its
     section is not drawn. */
  .md :global(.ProseMirror > :is(h1, h2, h3)) {
    position: relative;
  }
  .md :global(.fold-toggle) {
    position: absolute;
    top: 0;
    /* Inside the editor's 16 px padding. */
    left: -0.875rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 0.875rem;
    height: 1lh;
    padding: 0;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
    opacity: 0;
    user-select: none;
    transition:
      opacity var(--transition-duration-fast) var(--ease-out),
      transform var(--transition-duration-fast) var(--ease-out);
  }
  /* The chevron: two borders of a small square turned 45° (no icon markup in the editor chunk). */
  .md :global(.fold-toggle)::after {
    content: "";
    width: 0.3125rem;
    height: 0.3125rem;
    margin-top: -0.15rem;
    border-right: 1.5px solid currentColor;
    border-bottom: 1.5px solid currentColor;
    transform: rotate(45deg);
  }
  .md :global(.fold-toggle[aria-expanded="false"]) {
    opacity: 1;
    transform: rotate(-90deg);
  }
  .md :global(.is-folded)::after {
    content: " …";
    color: var(--muted-foreground);
  }
  /* Twice, to win over a table's own `display` below. */
  .md :global(.fold-hidden.fold-hidden) {
    display: none;
  }
  @media (hover: hover) and (pointer: fine) {
    .md :global(:is(h1, h2, h3):hover > .fold-toggle) {
      opacity: 1;
    }
    .md :global(.fold-toggle:hover) {
      color: var(--foreground);
    }
  }
  @media (pointer: coarse) {
    .md :global(.fold-toggle) {
      opacity: 1;
    }
    /* A larger target than the chevron. */
    .md :global(.fold-toggle)::before {
      content: "";
      position: absolute;
      inset: -0.75rem -0.25rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .md :global(.fold-toggle) {
      transition: none;
    }
  }
  /* Tailwind's preflight takes every list's markers away (`list-style: none`): the description's
     lists bring theirs back, a bullet per level (disc, circle, square) and numbers. */
  .md :global(ul),
  .md :global(ol) {
    padding-left: 1.25rem;
  }
  .md :global(ul) {
    list-style: disc;
  }
  .md :global(ul ul) {
    list-style: circle;
  }
  .md :global(ul ul ul) {
    list-style: square;
  }
  .md :global(ol) {
    list-style: decimal;
  }
  .md :global(li::marker) {
    color: var(--muted-foreground);
  }
  .md :global(ul[data-type="taskList"]) {
    padding-left: 0;
    list-style: none;
  }
  .md :global(ul[data-type="taskList"] li) {
    display: flex;
    gap: var(--space-2);
    align-items: flex-start;
  }
  .md :global(ul[data-type="taskList"] li > label) {
    flex: none;
    margin-top: 0.2rem;
  }
  .md :global(ul[data-type="taskList"] li > div) {
    flex: 1;
    min-width: 0;
  }
  .md :global(ul[data-type="taskList"] input[type="checkbox"]) {
    accent-color: var(--primary);
  }
  .md :global(blockquote) {
    padding-left: var(--space-3);
    border-left: 2px solid var(--border);
    color: var(--muted-foreground);
  }
  .md :global(code) {
    padding: 0 0.25rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    font-family: var(--font-mono);
    font-size: 0.9em;
  }
  .md :global(pre) {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-lg);
    background: var(--muted);
    overflow-x: auto;
  }
  .md :global(pre code) {
    padding: 0;
    background: none;
  }
  .md :global(hr) {
    border: 0;
    border-top: 1px solid var(--border);
  }
  .md :global(a) {
    color: var(--primary);
    text-decoration: underline;
    cursor: var(--cursor-hand);
  }
  /* Inline highlights (`highlight.ts`): TickTick's yellow `#ffe500` by default or any validated
     `#rrggbb` via `--hl`. `light-dark()` adapts the tint opacity to every light and dark theme
     through each theme's `color-scheme` without touching theme stylesheets. */
  .md :global(mark) {
    --hl: #ffe500;
    background: light-dark(
      color-mix(in srgb, var(--hl) 48%, transparent),
      color-mix(in srgb, var(--hl) 34%, transparent)
    );
    color: inherit;
    border-radius: 0.2em;
    padding: 0.04em 0.15em;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }
  @media (forced-colors: active) {
    .md :global(mark) {
      background: Mark;
      color: MarkText;
    }
  }
  /* GFM tables (lazy table chunk): TipTap's table view wraps the table in `.tableWrapper`, which
     scrolls sideways when the columns do not fit (the compact editor is ~380 px wide). A cell keeps
     its longest word on one line, so a wide table scrolls instead of breaking words. */
  .md :global(.tableWrapper) {
    overflow-x: auto;
  }
  .md :global(table) {
    border-collapse: collapse;
    margin: 0;
  }
  .md :global(th),
  .md :global(td) {
    position: relative;
    min-width: 4rem;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
    overflow-wrap: normal;
  }
  .md :global(th) {
    background: var(--muted);
    font-weight: 600;
  }
  /* A cell selection (drag across cells) tints the selected cells. */
  .md :global(.selectedCell)::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--accent);
    opacity: 0.5;
    pointer-events: none;
  }
  /* The table controls (`table-controls.ts` of the lazy table chunk, whose DOM is not Svelte's; the
     styles are here, in the editor's extracted CSS). The wrapper is a grid: the table, a gutter at its
     right with the "add column" strip and one below with the "add row" strip, shown on hover. On a
     touch screen the gutters open only while the caret is in the table (`is-active`), with 44px strips. */
  .md :global(.tableWrapper) {
    display: grid;
    grid-template-columns: max-content 1.5rem;
    grid-template-rows: auto 1.5rem;
    gap: var(--space-1);
  }
  .md :global(.tableWrapper > table) {
    grid-area: 1 / 1;
  }
  .md :global(.table-add) {
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--muted-foreground);
    font: inherit;
    cursor: var(--cursor-hand);
    opacity: 0;
    touch-action: manipulation;
  }
  .md :global(.table-add-col) {
    grid-area: 1 / 2;
  }
  .md :global(.table-add-row) {
    grid-area: 2 / 1;
  }
  @media (hover: hover) and (pointer: fine) {
    .md :global(.tableWrapper:hover .table-add) {
      opacity: 1;
    }
    .md :global(.table-add:hover) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .md :global(.tableWrapper) {
      grid-template-columns: max-content 0;
      grid-template-rows: auto 0;
      gap: 0;
    }
    .md :global(.tableWrapper:not(.is-active) .table-add) {
      display: none;
    }
    .md :global(.tableWrapper.is-active) {
      grid-template-columns: max-content 2.75rem;
      grid-template-rows: auto 2.75rem;
      gap: var(--space-1);
    }
    .md :global(.tableWrapper.is-active .table-add) {
      opacity: 1;
    }
  }
  /* The row / column grips (fixed over the field, centred on the table's left / top border by
     `place()`) and their menu (a popover in the top layer, placed under the grip). */
  .md :global(.table-grip) {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    display: flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--popover);
    color: var(--muted-foreground);
    box-shadow: var(--shadow-sm);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
    transform: translate(-50%, -50%);
  }
  .md :global(.table-grip[hidden]) {
    display: none;
  }
  .md :global(.table-grip-col) {
    width: 1.5rem;
    height: 0.875rem;
  }
  .md :global(.table-grip-row) {
    width: 0.875rem;
    height: 1.5rem;
  }
  /* A larger target than the pill. */
  .md :global(.table-grip)::before {
    content: "";
    position: absolute;
    inset: -0.25rem;
  }
  .md :global(.table-grip[aria-expanded="true"]) {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .md :global(.table-menu) {
    position: fixed;
    inset: auto;
    margin: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 11rem;
    padding: var(--space-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
  }
  .md :global(.table-menu:not(:popover-open)) {
    display: none;
  }
  .md :global(.table-menu-item) {
    display: flex;
    align-items: center;
    height: 2rem;
    padding: 0 var(--space-3);
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: var(--text-13);
    text-align: left;
    cursor: var(--cursor-hand);
    outline: none;
  }
  .md :global(.table-menu-item:focus-visible) {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .md :global(.table-menu-sep) {
    height: 1px;
    margin: var(--space-1) 0;
    background: var(--border);
  }
  @media (hover: hover) and (pointer: fine) {
    .md :global(.table-grip:hover),
    .md :global(.table-menu-item:hover) {
      background: var(--accent);
      color: var(--accent-foreground);
    }
    .md :global(.table-menu-item[data-danger]:hover),
    .md :global(.table-menu-item[data-danger]:focus-visible) {
      color: var(--pop-red-ink);
    }
  }
  @media (pointer: coarse) {
    .md :global(.table-grip)::before {
      inset: -0.875rem;
    }
    .md :global(.table-menu-item) {
      height: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .md :global(.table-add),
    .md :global(.table-grip) {
      transition: none;
    }
  }
  /* ProseMirror's gap cursor (between two pictures, beside a table or a divider: no text position there) is a short
     flat dash in TipTap's injected CSS. Here it is the line that typing makes (owner 2026-12-22): it opens in the flow,
     as high as an empty paragraph, with a text caret at its start, so the first letter moves nothing. */
  .md :global(.ProseMirror-gapcursor) {
    position: relative;
    height: 1.55em;
  }
  .md :global(.ProseMirror-gapcursor::after) {
    top: 0.175em;
    width: 1px;
    height: 1.2em;
    border: 0;
    background: var(--foreground);
  }
  /* The stored text, read-only while the table chunk loads (`createMarkdownEditor`). */
  .md :global(.md-waiting) {
    min-height: 1.5rem;
    font-size: var(--text-13);
    line-height: 1.5;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  }
  /* Placeholder extension: the empty document's first block shows the hint. */
  .md :global(.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    height: 0;
    color: var(--muted-foreground);
    pointer-events: none;
  }
  /* Once the empty field has the focus, the hint teaches the block menu instead of repeating the label. */
  .md :global(.ProseMirror-focused .is-editor-empty:first-child::before) {
    content: "Type / for blocks";
  }
  .slash {
    margin: 0;
    list-style: none;
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    box-sizing: border-box;
    min-width: 12.5rem;
    max-height: 18rem;
    overflow-y: auto;
    scrollbar-width: none;
    padding: var(--space-1);
    border: 1px solid color-mix(in oklch, var(--border) 75%, transparent);
    border-radius: var(--radius-menu);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
  }
  .slash::-webkit-scrollbar {
    display: none;
  }
  .option {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    height: 1.875rem;
    padding: 0 0.5rem;
    border-radius: var(--radius-control);
    font-size: var(--text-13);
    cursor: var(--cursor-hand);
  }
  .option::before {
    display: grid;
    place-items: center;
    flex: none;
    width: 1.375rem;
    height: 1.25rem;
    border-radius: 4px;
    background: color-mix(in oklch, var(--foreground) 6%, transparent);
    color: var(--muted-foreground);
    font: 500 10px/1 var(--font-mono);
  }
  .option[id$="-h1"]::before { content: "H1" / ""; }
  .option[id$="-h2"]::before { content: "H2" / ""; }
  .option[id$="-h3"]::before { content: "H3" / ""; }
  .option[id$="-bullet"]::before { content: "•" / ""; }
  .option[id$="-ordered"]::before { content: "1." / ""; }
  .option[id$="-check"]::before { content: "☐" / ""; }
  .option[id$="-quote"]::before { content: "“" / ""; }
  .option[id$="-code"]::before { content: "{}" / ""; }
  .option[id$="-rule"]::before { content: "—" / ""; }
  .option[id$="-table"]::before { content: "⊞" / ""; }
  .option[id$="-image"]::before { content: "◫" / ""; }
  .option[id$="-file"]::before { content: "≡" / ""; }
  .option[id$="-voice"]::before { content: "●" / ""; }
  .option[aria-selected="true"] {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .option[aria-selected="true"]::before {
    color: var(--secondary-foreground);
  }
  /* Floating selection formatting toolbar (spec 2026-12-02-text-highlight-design.md). */
  .fmt {
    position: fixed;
    top: 0;
    left: 0;
    z-index: var(--z-menu);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-1);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-lg);
    user-select: none;
  }
  .fmt-row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .fmt-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.75rem;
    height: 1.75rem;
    padding: 0 0.25rem;
    border: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--popover-foreground);
    font: inherit;
    font-size: var(--text-13);
    line-height: 1;
    cursor: var(--cursor-hand);
    touch-action: manipulation;
  }
  .fmt-btn[aria-pressed="true"],
  .fmt-btn[aria-expanded="true"] {
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .fmt-code {
    font-family: var(--font-mono);
    font-size: 0.75rem;
  }
  .fmt-caret {
    min-width: 1.25rem;
    padding: 0;
  }
  .caret {
    width: 0.35rem;
    height: 0.35rem;
    margin-top: -0.15rem;
    border-right: 1.5px solid currentColor;
    border-bottom: 1.5px solid currentColor;
    transform: rotate(45deg);
    transition: transform var(--transition-duration-fast) var(--ease-out);
  }
  .fmt-caret[aria-expanded="true"] .caret {
    margin-top: 0.1rem;
    transform: rotate(-135deg);
  }
  .hl-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 0.25rem;
    font-weight: 600;
    font-size: 0.8125rem;
    background: light-dark(
      color-mix(in srgb, var(--hl) 58%, transparent),
      color-mix(in srgb, var(--hl) 42%, transparent)
    );
  }
  .fmt-sep {
    width: 1px;
    height: 1.125rem;
    margin: 0 2px;
    background: var(--border);
  }
  .fmt-swatches {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 2px 4px;
    border-top: 1px solid var(--border);
  }
  .swatch {
    width: 1.125rem;
    height: 1.125rem;
    padding: 0;
    border: 1.5px solid color-mix(in srgb, var(--foreground) 18%, transparent);
    border-radius: var(--radius-control);
    background: var(--swatch);
    cursor: var(--cursor-hand);
    touch-action: manipulation;
    forced-color-adjust: none;
  }
  .swatch[aria-pressed="true"] {
    outline: 2px solid var(--foreground);
    outline-offset: 1px;
  }
  .swatch-clear {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background: transparent;
    color: var(--muted-foreground);
    font-size: 0.875rem;
    line-height: 1;
    forced-color-adjust: auto;
  }
  @media (hover: hover) and (pointer: fine) {
    .fmt-btn:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
    .swatch-clear:hover {
      background: var(--accent);
      color: var(--accent-foreground);
    }
  }
  @media (pointer: coarse) {
    .option {
      height: 2.75rem;
    }
    .fmt-btn {
      min-width: 2.25rem;
      height: 2.25rem;
    }
    .swatch {
      width: 1.5rem;
      height: 1.5rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .fmt-btn,
    .caret {
      transition: none;
    }
  }
</style>
