<script lang="ts">
  import { untrack } from 'svelte';
  import type { Trip } from '../../../life/domain/types';
  import { placeFor, placeOf, TRIP_PLACE_IDS, TRIP_PLACES, tripSky } from '../../../life/domain/trip-places';
  import TripScene from '../art/TripScene.svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import Modal from '../ui/Modal.svelte';

  /** `trip` is the countdown that runs now, if any. */
  let { trip, onclose }: { trip: Trip | null; onclose: () => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.countdown);
  const common = $derived(planner.t.common);

  const pictures = $derived(planner.speech.capture?.pictures);

  /** Without `pic` the picture follows the words, also when the saved one is what they mean. */
  const begun = ({ pic, ...rest }: Trip): Trip => (pic === undefined || pic === placeFor(rest.t, pictures) ? rest : { ...rest, pic });
  let draft = $state<Trip>(untrack(() => (trip ? begun(trip) : { t: '', date: '' })));
  const title = $derived(draft.t.trim());
  /** The picture follows the words until one is picked by hand. */
  const place = $derived(placeOf(draft, pictures));
  const isReady = $derived(title !== '' && draft.date !== '');

  /** The picture is saved with the title: in another language its words may mean nothing. */
  function save(event: SubmitEvent) {
    event.preventDefault();
    if (!isReady) return;
    planner.set({ trip: { ...$state.snapshot(draft), t: title, pic: place } });
    onclose();
  }
  function remove() {
    planner.set({ trip: null });
    onclose();
  }
</script>

<Modal {onclose} width={520} label={t.title}>
  <h2>{t.title}</h2>
  <form onsubmit={save}>
    <div class="flds two">
      <!-- svelte-ignore a11y_autofocus -->
      <input autofocus={!trip} placeholder={t.placeholder} aria-label={t.what} bind:value={draft.t} />
      <input type="date" aria-label={t.date} min={planner.s.day} bind:value={draft.date} />
    </div>
    <div class="scs" role="group" aria-label={t.picture}>
      {#each TRIP_PLACE_IDS as id (id)}
        <button
          type="button"
          class={{ on: place === id }}
          aria-label={planner.t.scenes[id]}
          aria-pressed={place === id}
          title={planner.t.scenes[id]}
          style:background={tripSky(TRIP_PLACES[id])}
          onclick={() => (draft.pic = id)}><TripScene place={id} /></button
        >
      {/each}
    </div>
    <div class="row end">
      {#if trip}<button type="button" class="btn ghost2" disabled={planner.locked} onclick={remove}>{common.remove}</button>{/if}
      <button class="btn" disabled={!isReady || planner.locked}>{common.save}</button>
    </div>
  </form>
</Modal>
