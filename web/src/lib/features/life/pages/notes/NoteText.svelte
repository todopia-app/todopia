<script lang="ts">
  import { beginning, readMarkdown, type Piece } from './markdown';

  let { text }: { text: string } = $props();
</script>

{#snippet line(pieces: Piece[])}{#each pieces as piece, i (i)}{#if piece.bold}<b>{piece.text}</b>{:else}{piece.text}{/if}{/each}{/snippet}

<div class="mdn">
  {#each readMarkdown(beginning(text)) as block, i (i)}
    {#if 'items' in block}
      <svelte:element this={block.kind === 'bullets' ? 'ul' : 'ol'}>
        {#each block.items as item, j (j)}<li>{@render line(item)}</li>{/each}
      </svelte:element>
    {:else if block.kind === 'heading'}
      <h4>{@render line(block.pieces)}</h4>
    {:else}
      <p>{@render line(block.pieces)}</p>
    {/if}
  {/each}
</div>

<style>
  .mdn {
    overflow-wrap: anywhere;
  }
</style>
