<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title: string;
    /** The small line above. */
    eyebrow?: string;
    /** The quiet line below. */
    sub?: string;
    /** Buttons on the right. */
    children?: Snippet;
  }
  let { title, eyebrow, sub, children }: Props = $props();
</script>

<header class="phead">
  <div>
    {#if eyebrow}<small>{eyebrow}</small>{/if}
    <h1>{title}</h1>
    {#if sub}<p>{sub}</p>{/if}
  </div>
  <div class="pact">{@render children?.()}</div>
</header>
