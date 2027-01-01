<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import Minus from '@lucide/svelte/icons/minus';
  import Plus from '@lucide/svelte/icons/plus';
  import { tick } from 'svelte';
  import { usePlanner } from '../../../life/planner.svelte';
  import { giveBack, isByKeys } from '../ui/give-back';
  import Pieces from '../ui/Pieces.svelte';
  import { readGlasses } from './water';

  /** `3 of 8 glasses today`, and a way to choose how many a day is. */
  let { glasses, goal, onchange }: { glasses: number; goal: number; onchange?: (goal: number) => void } = $props();
  const planner = usePlanner();
  const t = $derived(planner.t.water);

  /** What is typed; null while nothing is being changed. */
  let draft = $state<string | null>(null);
  let opener = $state<HTMLButtonElement>();
  let byKeys = true;

  function change() {
    byKeys = isByKeys();
    draft = String(goal);
  }

  async function close() {
    draft = null;
    await tick();
    giveBack(opener, byKeys);
  }
  function save(event: SubmitEvent) {
    event.preventDefault();
    onchange?.(readGlasses(draft ?? '', goal));
    void close();
  }
  const step = (by: number) => (draft = String(readGlasses(String(readGlasses(draft ?? '', goal) + by), 1)));
</script>

{#if draft === null}
  <p><Pieces text={t.today(glasses, goal)} /></p>
  {#if onchange}
    <button type="button" class="wset" aria-label={t.changeGoal} title={t.changeGoal} bind:this={opener} onclick={change}><Ellipsis size={18} /></button>
  {/if}
{:else}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <form class="wedit" onsubmit={save} onkeydown={(event) => event.key === 'Escape' && close()}>
    <button type="button" aria-label={t.lower} onclick={() => step(-1)}><Minus size={14} /></button>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      autofocus
      inputmode="numeric"
      aria-label={t.aDayLabel}
      value={draft}
      onfocus={(event) => event.currentTarget.select()}
      oninput={(event) => (draft = event.currentTarget.value = event.currentTarget.value.replace(/\D/g, '').slice(0, 2))}
    />
    <button type="button" aria-label={t.raise} onclick={() => step(1)}><Plus size={14} /></button>
    <span>{t.aDay(readGlasses(draft, goal))}</span>
    <button class="wset" aria-label={planner.t.common.save}><Check size={18} strokeWidth={2.2} /></button>
  </form>
{/if}
