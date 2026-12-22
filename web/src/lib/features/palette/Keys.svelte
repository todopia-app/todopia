<script module lang="ts">
  /* The keys that are signs, not letters, as line icons (Feather's strokes): their glyphs come from a fallback font that
     draws them half the size of the letters beside them (owner 2026-12-22). */
  const SIGNS: Record<string, string> = {
    "⌘": "M18 3a3 3 0 0 0-3 3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 0 0 0-6z",
    "⇧": "M9 20v-7H4l8-9 8 9h-5v7z",
    "⌥": "M3 5h6l6 14h6M14 5h7",
    "⌫": "M22 5H9l-7 7 7 7h13zM18 9l-6 6M12 9l6 6",
    "⌦": "M2 5h13l7 7-7 7H2zM6 9l6 6M12 9l-6 6",
    "↵": "M9 10l-5 5 5 5M20 4v11H4",
    "↑": "M12 19V5M5 12l7-7 7 7",
    "↓": "M12 5v14M5 12l7 7 7-7",
    "←": "M19 12H5M12 5l-7 7 7 7",
    "→": "M5 12h14M12 5l7 7-7 7",
  };
  /** A formatted shortcut's parts: signs, separators (`+` between two keys, a sequence's space), words. */
  const parts = (keys: string) => keys.split(/([⌘⇧⌥⌫⌦↵↑↓←→]|(?<=.)\+(?=.)|[ \u2009])/).filter((p) => p !== "");
</script>

<script lang="ts">
  import { Icon } from "../../ui";

  // One shortcut as `formatShortcut` writes it, a cap per key: `⇧⌘Z` is three caps, `Ctrl+K` two. The `kbd`'s text stays
  // the shortcut as written (a sign's character is kept, unseen, under its icon).
  let { keys }: { keys: string } = $props();
  const list = $derived(parts(keys));
</script>

<kbd class="keys"
  >{#each list as p, i (i)}{#if SIGNS[p]}<span class="cap"><span class="unseen">{p}</span><Icon paths={`<path d="${SIGNS[p]}"/>`} size={15} /></span
      >{:else if (p === "+" && i < list.length - 1) || p.trim() === ""}<span class="unseen">{p}</span>{:else}<span class="cap">{p}</span>{/if}{/each}</kbd
>

<style>
  .keys {
    position: relative;
    display: inline-flex;
    flex: none;
    gap: 0.1875rem;
    align-items: center;
    font: inherit;
  }
  .cap {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    min-width: 1.5rem;
    height: 1.5rem;
    padding: 0 0.3125rem;
    border-radius: min(var(--radius-sm), 0.375rem);
    background: color-mix(in oklch, var(--foreground) 8%, transparent);
    color: color-mix(in oklch, var(--foreground) 78%, transparent);
    font-family: var(--font-sans);
    font-size: var(--text-12);
    font-weight: 500;
    line-height: 1;
  }
  .unseen {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
