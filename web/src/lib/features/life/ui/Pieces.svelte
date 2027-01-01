<script lang="ts">
  import { piecesOf } from '../../../life/words/texts';

  /** A sentence with bold words: `*3* of 8 glasses today`. */
  let { text }: { text: string } = $props();
</script>

{#each piecesOf(text) as piece, i (i)}{#if i % 2}<b>{piece}</b>{:else}{piece}{/if}{/each}
