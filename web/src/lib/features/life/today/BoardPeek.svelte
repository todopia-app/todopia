<script lang="ts">
  import type { Pin } from '../../../life/domain/types';
  import Photo from '../art/Photo.svelte';
  import { usePlanner } from '../../../life/planner.svelte';

  const planner = usePlanner();
  const board = $derived(planner.s.board);
  const TURNS = [-6, 2, 6];
  const pictures = $derived(board.filter((pin) => pin.art || pin.photo).slice(0, TURNS.length));
  /** Empty frames wait on a board without pictures. */
  const frames = $derived<(Pin | null)[]>(pictures.length ? pictures : TURNS.map(() => null));
</script>

<a href="/app/vision" class="card visw">
  <h2>{planner.t.boardPeek.title}</h2>
  <div>
    {#each frames as pin, i (pin?.id ?? i)}
      <figure class={['pol', { blank: !pin }]} style:--r="{TURNS[i]}deg">
        <div>
          {#if pin?.photo}
            {#await planner.photos.url(pin.photo) then address}{#if address}<img src={address} alt="" />{/if}{/await}
          {:else if pin}
            <Photo art={pin.art} />
          {/if}
        </div>
        <figcaption>{pin?.cap ?? ''}</figcaption>
      </figure>
    {/each}
  </div>
</a>
