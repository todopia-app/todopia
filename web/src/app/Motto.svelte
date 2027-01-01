<script lang="ts" module>
  import { t } from "../lib/core/i18n";
  /** The line's tooltip: only what a click does (owner 2026-12-22). */
  export const MOTTO_TIP = t("Click to edit");
</script>

<script lang="ts">
  import { tick } from "svelte";
  import type { Commands } from "../lib/commands";
  import { MOTTO_MAX } from "../lib/model/settings";

  // The motto (Motto 2026-11-20, spec docs/specs/2026-11-20-motto-design.md): one line of the user's own
  // text in the middle of the top bar. A click (or `edit()`, the `motto.edit` command) turns it into an
  // input; Enter or blur saves through `settings.motto` (one undo step), Esc cancels. A lazy chunk
  // (`motto-chunk.ts`): the shell is at its budget.

  let { text, commands }: { text: string; commands: Commands } = $props();

  let editing = $state(false);
  let draft = $state("");
  let input = $state<HTMLInputElement>();
  let line = $state<HTMLButtonElement>();
  // UX polish 4: the empty line's "Keep in mind…" cut to "Kee…" in a narrow toolbar: `cut` while the words
  // overflow the line, measured as the line resizes (the centre column is content-sized, so no container query).
  let cut = $state(false);
  $effect(() => {
    const el = line;
    if (!el || text !== "") return;
    const ro = new ResizeObserver(() => (cut = el.scrollWidth > el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  });

  /** Opens the input with the current text selected. */
  export async function edit() {
    draft = text;
    editing = true;
    await tick();
    input?.focus();
    input?.select();
  }

  /** Ends the edit; `save` runs the command. The flag drops first, so the input's blur on removal does nothing. */
  async function finish(save: boolean, refocus: boolean) {
    if (!editing) return;
    editing = false;
    if (save) commands.run("settings.motto", { text: draft });
    if (refocus) {
      await tick();
      line?.focus();
    }
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    // The line's own keys: no shortcut, no Esc of the shell (closing a panel, clearing the selection).
    e.preventDefault();
    e.stopPropagation();
    void finish(e.key === "Enter", true);
  }
</script>

{#if editing}
  <!-- The draft as the line it will become, unseen, gives the input its width: it grows and shrinks with every key, and
       neither opening nor saving moves the words (owner 2026-12-22). -->
  <div class="wrap">
    <span class="motto line sizer" aria-hidden="true">{draft || t("Keep in mind…")}</span>
    <input
      bind:this={input}
      bind:value={draft}
      class="motto field"
      type="text"
      aria-label={t("Motto")}
      maxlength={MOTTO_MAX}
      placeholder={t("Keep in mind…")}
      spellcheck="false"
      autocomplete="off"
      {onkeydown}
      onblur={() => void finish(true, false)}
    />
  </div>
{:else}
  <!-- An empty line is unseen until the pointer is on the top bar, so the bar rests clean and the line is still found
       (owner 2026-12-22); no × then: Settings and ⌘K turn it off. -->
  <div class="wrap">
    <button
      bind:this={line}
      type="button"
      class="motto line"
      aria-label={t("Motto")}
      data-tip={MOTTO_TIP}
      data-empty={text === "" || undefined}
      data-cut={(text === "" && cut) || undefined}
      onclick={() => void edit()}
    >
      {text || t("Keep in mind…")}
    </button>
  </div>
{/if}

<style>
  /* Top bar polish (owner, 2026-11-20): plain text, no pill. At rest, under the pointer and while edited the line is
     just its words, in one quiet colour: no background, no ring; the caret and the selection mark the edit (owner 2026-12-22: it
     lit up white under the pointer and while typed, only to go quiet again). */
  .motto {
    display: block;
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
    height: 1.75rem;
    padding: 0 0.5rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    /* Quiet UI: readable at a glance yet clearly behind the day's controls. */
    color: color-mix(in oklch, var(--muted-foreground) 68%, transparent);
    font: inherit;
    font-size: var(--text-12);
    /* The box's height: a button and an input round a shorter line's middle differently, and the words dropped 1 px on a
       click (owner 2026-12-22). */
    line-height: 1.75rem;
    text-align: center;
  }
  .motto:focus-visible {
    outline-offset: -2px;
  }
  .wrap {
    position: relative;
    min-width: 0;
  }
  .line {
    overflow: hidden;
    /* `pre`, not `nowrap`: the user's own spaces between words stay as typed (owner, 2026-11-20); one line still. */
    white-space: pre;
    text-overflow: ellipsis;
    cursor: text;
  }
  /* Beside a pinned goal the empty line takes no room (nor the goal's gap to it), so the goal stands in the middle alone
     (owner 2026-12-22); "Edit motto" still opens the input here. */
  .wrap:has(> .line[data-empty]):not(:last-child) {
    width: 0;
    margin-inline-end: calc(-1 * var(--space-2));
  }
  .wrap:not(:last-child) > .line[data-empty] {
    display: none;
  }
  .line[data-empty],
  .field::placeholder {
    color: color-mix(in oklch, var(--muted-foreground) 55%, transparent);
  }
  @media (hover: hover) and (pointer: fine) {
    /* The empty line fades in once the pointer stays on the bar: one on its way to the tabs never flashes it. */
    .line[data-empty] {
      transition: opacity 200ms var(--ease-out);
    }
    :global(header:hover) .line[data-empty] {
      transition-delay: 120ms;
    }
    :global(header:not(:hover)) .line[data-empty]:not(:focus-visible) {
      opacity: 0;
    }
  }
  /* Over the unseen draft (`.sizer`), whose width it takes; past the room the cell has, the text scrolls inside it. The
     caret after the last letter needs a pixel of its own, or the text scrolls by it. */
  .sizer {
    visibility: hidden;
  }
  .field {
    position: absolute;
    inset: 0;
    padding: 0 calc(0.5rem - 1px);
    caret-color: var(--foreground);
  }
  .field:focus-visible {
    outline: none;
  }
  /* UX polish 4: a cell too narrow for the whole "Keep in mind…" cut it to "Kee…" (`cut`): the empty line's words go, the
     line stays: a click still edits it. */
  .wrap .line[data-cut] {
    color: transparent;
  }
</style>
