<script lang="ts" module>
  /** The line's tooltip (owner 2026-11-30): what it is and what it is for, in a few words. */
  export const MOTTO_TIP = "Your motto: a line to keep in mind. Click to edit";
</script>

<script lang="ts">
  import { tick } from "svelte";
  import type { Commands } from "../lib/commands";
  import { MOTTO_MAX } from "../lib/model/settings";
  import { Icon } from "../lib/ui";

  // The motto (Motto 2026-11-20, spec docs/specs/2026-11-20-motto-design.md): one line of the user's own
  // text in the middle of the top bar. A click (or `edit()`, the `motto.edit` command) turns it into an
  // input; Enter or blur saves through `settings.motto` (one undo step), Esc cancels. A lazy chunk
  // (`motto-chunk.ts`): the shell is at its budget.

  let { text, commands }: { text: string; commands: Commands } = $props();

  let editing = $state(false);
  let draft = $state("");
  let input = $state<HTMLInputElement>();
  let line = $state<HTMLButtonElement>();
  let width = $state<number>();
  // UX polish 4: the empty line's "Write your motto…" cut to "Wri…" in a narrow toolbar: `cut` while the words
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
    // The input takes the line's width, so the cell keeps its size and the words do not move (owner 2026-11-30).
    width = line?.getBoundingClientRect().width;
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
  <input
    bind:this={input}
    bind:value={draft}
    class="motto field"
    style:width={width === undefined ? undefined : `${width}px`}
    type="text"
    aria-label="Motto"
    maxlength={MOTTO_MAX}
    placeholder="Write your motto…"
    spellcheck="false"
    autocomplete="off"
    {onkeydown}
    onblur={() => void finish(true, false)}
  />
{:else}
  <!-- The × hides the line (top bar polish 2026-11-20, `settings.showMotto`); Settings, ⌘K or ⌘Z bring it back.
       Only an empty line has one (owner, 2026-11-20): a line with text is just its words; to hide it, clear it first. -->
  <div class="wrap">
    <button
      bind:this={line}
      type="button"
      class="motto line"
      aria-label="Motto"
      data-tip={MOTTO_TIP}
      data-empty={text === "" || undefined}
      data-cut={(text === "" && cut) || undefined}
      onclick={() => void edit()}
    >
      {text || "Write your motto…"}
    </button>
    {#if text === ""}
      <button
        type="button"
        class="hide"
        aria-label={commands.title("settings.showMotto", { on: false })}
        title={commands.title("settings.showMotto", { on: false })}
        onclick={() => commands.run("settings.showMotto", { on: false })}
      >
        <Icon name="x" size={16} />
      </button>
    {/if}
  </div>
{/if}

<style>
  /* Top bar polish (owner, 2026-11-20): plain text, no pill. At rest, under the pointer and while edited the line is
     just its words: no background, no ring; the pointer brightens it, the caret marks the edit. */
  .motto {
    display: block;
    box-sizing: border-box;
    width: 100%;
    max-width: 100%;
    height: 1.75rem;
    /* The same 2 rem both sides (the × sits in the right one), so the words stay centred and do not jump on edit. */
    padding: 0 2rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    /* Quiet UI 2026-12-13: a step under the bar's controls in size and ink, so it reads when looked at and the day
       leads; the pointer still brightens it to the full ink. */
    color: color-mix(in oklch, var(--muted-foreground) 75%, transparent);
    font: inherit;
    font-size: var(--text-12);
    text-align: center;
    transition: color var(--transition-duration-fast) var(--ease-out);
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
  .line[data-empty],
  .field::placeholder {
    color: color-mix(in oklch, var(--muted-foreground) 55%, transparent);
  }
  .hide {
    position: absolute;
    top: 50%;
    right: 0.25rem;
    display: grid;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: 0;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    cursor: var(--cursor-hand);
    translate: 0 -50%;
    transition: color var(--transition-duration-fast) var(--ease-out);
  }
  .hide:focus-visible {
    outline-offset: -2px;
  }
  @media (hover: hover) and (pointer: fine) {
    /* Only with the pointer on the line (or the keyboard on the ×): no clutter at rest. */
    .wrap:not(:hover) .hide:not(:focus-visible) {
      opacity: 0;
    }
    .wrap:hover .line,
    .hide:hover {
      color: var(--foreground);
    }
  }
  /* As wide as the line it replaces (`width`, set on open): the cell keeps its width, so nothing moves; a longer draft
     scrolls inside it (owner 2026-11-30: a 16 rem minimum widened the cell and the words jumped left). */
  .field {
    color: var(--foreground);
  }
  .field:focus-visible {
    outline: none;
  }
  /* UX polish 4: a cell too narrow for the whole "Write your motto…" (and its 2 rem sides) cut it to "Wri…" (`cut`): the
     empty line's words go, also under the pointer (after the hover rule, which it beats on a tie); the line stays: a click
     still edits it, the pointer still shows the ×. */
  .wrap .line[data-cut] {
    color: transparent;
  }
  @media (prefers-reduced-motion: reduce) {
    .motto,
    .hide {
      transition: none;
    }
  }
</style>
