<script lang="ts">
  import { MARKS, type AssistantKey } from "../../assistants";

  // An assistant's mark on a tile (lib/assistants/marks.ts): its logo, a one-colour logo in the text colour (a CSS mask,
  // so it follows the theme), "+" for Other, and a plain app glyph for an app todopia does not know — never letters of
  // its self-declared name, which may claim another app's ("an app calling itself …"). The logos are files, loaded as
  // images, never inlined (`?no-inline`): no logo's markup weighs on the section's script. The mask's url() is quoted.
  // Decorative: the name always stands next to it.
  let { known, size = "md" }: { known?: string; size?: "md" | "lg" | "tile" } = $props();

  const files = import.meta.glob<string>("../../assistants/marks/*.svg", { query: "?no-inline", import: "default", eager: true });
  const mark = $derived(known !== undefined && Object.hasOwn(MARKS, known) ? MARKS[known as AssistantKey] : undefined);
  const src = $derived(mark?.icon ? files[`../../assistants/marks/${mark.icon}.svg`] : undefined);
</script>

<span class="mark {size}" aria-hidden="true">
  {#if src && mark?.mono}
    <span class="glyph mono" style:--logo={`url("${src}")`}></span>
  {:else if src}
    <img class="glyph" {src} alt="" draggable="false" />
  {:else if mark}
    {mark.initial}
  {:else}
    <svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
    </svg>
  {/if}
</span>

<style>
  .mark {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--radius-md);
    background: var(--muted);
    color: var(--muted-foreground);
    font-size: var(--text-15);
    font-weight: 500;
    line-height: 1;
  }
  .lg {
    width: 2.5rem;
    height: 2.5rem;
  }
  .glyph {
    display: block;
    width: 1.125rem;
    height: 1.125rem;
  }
  .lg .glyph {
    width: 1.375rem;
    height: 1.375rem;
  }
  /* On an assistant's tile in Connect: the logo alone, larger, on the tile's own ground. */
  .tile {
    width: 2rem;
    height: 2rem;
    background: transparent;
    color: var(--foreground);
  }
  .tile .glyph {
    width: 1.75rem;
    height: 1.75rem;
  }
  .mono {
    background: var(--foreground);
    mask-image: var(--logo);
    mask-position: center;
    mask-repeat: no-repeat;
    mask-size: contain;
  }
</style>
