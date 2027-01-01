<script lang="ts">
  import ImagePlus from '@lucide/svelte/icons/image-plus';
  import Type from '@lucide/svelte/icons/type';
  import { tick } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { newId } from '../../../../life/domain/misc';
  import type { Pin } from '../../../../life/domain/types';
  import { PHONE } from '../../phone';
  import { usePlanner } from '../../../../life/planner.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import Empty from '../parts/Empty.svelte';
  import Polaroid from '../parts/Polaroid.svelte';
  import { boardHeight, droppedPin, foldFor, placeOf, raised, type Fold } from './board';
  import PinCard from './PinCard.svelte';

  const planner = usePlanner();
  const t = $derived(planner.t.board);
  const phone = new MediaQuery(PHONE);
  const pins = $derived(planner.s.board);

  let width = $state(0);
  /** The fold stays where it is while a pin is in the hand. */
  let heldFold = $state.raw<Fold | null>(null);
  const fold = $derived(phone.current ? (heldFold ?? foldFor(pins, width || 370)) : null);
  /** What a drag has changed so far; saved when the pin is let go. The order stays: moving an element ends its touch. */
  let held = $state.raw<Pin | null>(null);
  const shown = $derived(held ? pins.map((pin) => (pin.id === held!.id ? held! : pin)) : pins);

  let selected = $state<string | null>(null);
  let writing = $state<string | null>(null);

  let board = $state<HTMLElement>();
  let picker: HTMLInputElement;

  async function put(content: Partial<Pin>, kind: 'words' | 'photo') {
    const pin = droppedPin(newId(), content, Math.random);
    // Dropped into what is on the screen, not at the top of a long board.
    const above = board ? Math.max(0, -board.getBoundingClientRect().top) : 0;
    const place = fold ? placeOf({ x: 20, y: above + 60, w: 48 }, fold) : { y: above + pin.y };
    planner.add('board', { ...pin, ...place });
    selected = pin.id;
    if (kind === 'photo') return;
    await tick();
    writing = pin.id;
  }

  async function addPhoto(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const { id, ar } = await planner.photos.add(file);
      await put({ photo: id, ar, cap: '' }, 'photo');
    } catch {
      planner.toast({ icon: 'image', ...t.refused });
    }
  }

  function hold(pin: Pin | null) {
    heldFold = pin ? fold : null;
    held = pin;
  }
  function save(pin: Pin) {
    planner.set((state) => ({ board: raised(state.board, pin.id).map((one) => (one.id === pin.id ? pin : one)) }));
  }

  function remove(pin: Pin) {
    planner.removeWithUndo('board', pin.id, t.removed);
  }

  const letGo = (event: Event) => {
    if (!(event.target as HTMLElement).closest?.('.vi')) selected = null;
  };
</script>

<svelte:window onpointerdown={letGo} />

<PageHead eyebrow={planner.t.places.vision} title={t.title} sub={!pins.length || planner.locked ? undefined : phone.current ? t.howPhone : t.how}>
  <button class="chip lg" disabled={planner.locked} onclick={() => put({ words: '' }, 'words')}><Type size={15} />{t.words}</button>
  {#if pins.length}<button class="btn" disabled={planner.locked} onclick={() => picker.click()}><ImagePlus size={16} />{t.photo}</button>{/if}
  <input bind:this={picker} type="file" accept="image/*" hidden aria-label={t.choosePhoto} onchange={(event) => addPhoto(event.currentTarget)} />
</PageHead>

{#if pins.length}
  <section class="card vb" bind:this={board} bind:clientWidth={width} style:height="{boardHeight(shown, fold)}px">
    {#each shown as pin (pin.id)}
      <PinCard
        {pin}
        {fold}
        boardWidth={width}
        held={held?.id === pin.id}
        selected={selected === pin.id}
        writing={writing === pin.id}
        onselect={() => (selected = pin.id)}
        onhold={hold}
        onsave={save}
        onwrite={(on) => (writing = on ? pin.id : null)}
        onremove={() => remove(pin)}
      />
    {/each}
  </section>
{:else}
  <Empty line={t.empty}>
    {#snippet drawing()}<Polaroid art="sea" />{/snippet}
    <button class="btn" disabled={planner.locked} onclick={() => picker.click()}><ImagePlus size={16} />{t.pinPhoto}</button>
  </Empty>
{/if}

<style>
  .vb.vb {
    touch-action: auto;
  }
</style>
