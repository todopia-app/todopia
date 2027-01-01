<script module lang="ts">
  import type { Photos } from '../../../life/planner.svelte';

  /** Addresses that came already: a book drawn again, in the hand or on another shelf, has its picture at once. */
  const addresses = new WeakMap<Photos, Map<string, string>>();
</script>

<script lang="ts">
  import { usePlanner } from '../../../life/planner.svelte';

  /** The person's own picture on a book. The drawn cover under it shows until it is here, and where it cannot be had. */
  let { id }: { id: string } = $props();
  const planner = usePlanner();

  function known(photos: Photos): Map<string, string> {
    const have = addresses.get(photos) ?? new Map<string, string>();
    addresses.set(photos, have);
    return have;
  }
  async function ask(photos: Photos, id: string): Promise<string | null> {
    const src = await photos.url(id);
    if (src) known(photos).set(id, src);
    return src;
  }
  const here = $derived(known(planner.photos).get(id));
</script>

{#if here}<img src={here} alt="" draggable="false" decoding="sync" />
{:else}
  {#await ask(planner.photos, id) then src}
    {#if src}<img class="arriving" {src} alt="" draggable="false" />{/if}
  {/await}
{/if}

<style>
  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .arriving {
    animation: pp-fade 0.35s;
  }
  /* A real cover keeps its own face: no drawn ribbon over it. */
  :global(.front:has(img) > i) {
    display: none;
  }
  :global(.front:has(img))::after,
  :global(.cv:has(img))::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, rgba(0, 0, 0, 0.3), rgba(255, 255, 255, 0.22) 5%, transparent 11%);
  }
</style>
