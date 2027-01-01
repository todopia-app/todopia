<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { PlanEvent } from '../../../../life/domain/types';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { useGo } from '../../go';
  import PlanForm from '../../today/PlanForm.svelte';
  import PageHead from '../../ui/PageHead.svelte';
  import { weekTitle } from '../parts/range';
  import Editable from '../parts/Editable.svelte';
  import EmptyPockets from './EmptyPockets.svelte';
  import { linesOf } from './lines';
  import LookAround from './LookAround.svelte';
  import NextWeek from './NextWeek.svelte';
  import OneLine from './OneLine.svelte';
  import WhatsGrowing from './WhatsGrowing.svelte';

  const LAST = 4;
  const MONDAY = 1;

  const planner = usePlanner();
  const go = useGo();
  const t = $derived(planner.t.checkIn);
  let step = $state(0);
  let pockets = $state('');
  let form = $state.raw<Partial<PlanEvent> | null>(null);
  let heading = $state<HTMLElement>();

  /** Whatever way the first step is left, what was written there becomes tasks. */
  function emptyPockets() {
    const things = linesOf(pockets);
    if (!things.length) return;
    for (const thing of things) planner.plan.addLater(thing);
    planner.toast({ icon: 'sparkles', title: t.emptied(things.length) });
    pockets = '';
  }

  onDestroy(emptyPockets);

  async function turnTo(to: number) {
    if (to === step) return;
    if (step === 0) emptyPockets();
    step = to;
    await tick();
    heading?.focus();
  }

  function finish() {
    planner.finishCheckIn();
    go('today');
  }

  function plan(event: Partial<PlanEvent>) {
    form = event;
  }
</script>

<PageHead eyebrow={t.eyebrow(weekTitle(planner.now(), planner.f, MONDAY))} title={t.title} sub={t.sub} />

<div class="steps">
  {#each t.steps as name, i (i)}
    <button class={{ on: i === step, dn: i < step }} aria-current={i === step ? 'step' : undefined} aria-label={t.stepName(i + 1, name)} onclick={() => turnTo(i)}><i></i><span>{t.stepName(i + 1, name)}</span></button>
  {/each}
</div>

{#key step}
  <section class="card rs">
    <small>{t.stepOf(step + 1, LAST + 1)}</small>
    <h2 bind:this={heading} tabindex="-1">{t.steps[step]}</h2>
    <Editable>
      {#if step === 0}
        <EmptyPockets bind:text={pockets} />
      {:else if step === 1}
        <LookAround />
      {:else if step === 2}
        <WhatsGrowing />
      {:else if step === 3}
        <NextWeek onopen={plan} />
      {:else}
        <OneLine />
      {/if}
    </Editable>
    <div class="row end">
      {#if step > 0}<button class="btn ghost2" onclick={() => turnTo(step - 1)}>{t.back}</button>{/if}
      {#if step < LAST}
        <button class="btn" onclick={() => turnTo(step + 1)}>{t.next}</button>
      {:else}
        <button class="btn" disabled={planner.locked} onclick={finish}>{t.finish}</button>
      {/if}
    </div>
  </section>
{/key}

{#if form}<PlanForm event={form} onclose={() => (form = null)} />{/if}

<style>
  h2:focus {
    outline: none;
  }
  @media (max-width: 767px) {
    .steps button {
      min-height: 44px;
      align-content: start;
    }
    /* Five names do not fit; the card says where you are. */
    .steps button span {
      display: none;
    }
    .rs.card {
      padding: 20px 18px;
      min-height: 420px;
    }
  }
</style>
