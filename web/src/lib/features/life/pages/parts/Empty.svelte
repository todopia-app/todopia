<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    line: string;
    /** A quiet drawing from our own art. */
    drawing?: Snippet;
    /** The one button that fills the page. */
    children: Snippet;
  }
  let { line, drawing, children }: Props = $props();
</script>

<section class="card nothing">
  {#if drawing}<div class="drawing" aria-hidden="true">{@render drawing()}</div>{/if}
  <h2>{line}</h2>
  {@render children()}
</section>

<style>
  .nothing {
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 16px;
    min-height: 420px;
    text-align: center;
  }
  .drawing {
    display: grid;
    place-items: end center;
    align-content: end;
    height: 150px;
  }
  /* A young tree has a lot of sky above it. */
  .drawing :global(.tree) {
    flex: none;
    height: 230px;
    min-height: 0;
  }
</style>
