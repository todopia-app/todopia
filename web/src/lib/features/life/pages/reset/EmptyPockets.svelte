<script lang="ts">
  import Circle from '@lucide/svelte/icons/circle';
  import { usePlanner } from '../../../../life/planner.svelte';

  let { text = $bindable() }: { text: string } = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.checkIn);
  const waiting = $derived(planner.plan.later);

  function finish(id: string) {
    planner.plan.toggle(id);
  }
</script>

<p class="ld">{t.pockets}</p>
<textarea rows="9" aria-label={t.pocketsLabel} placeholder={t.pocketsExample} bind:value={text}></textarea>
{#each waiting as task (task.id)}
  <button class="later" aria-label={planner.t.tasks.done(task.t)} onclick={() => finish(task.id)}><Circle size={14} />{task.t}</button>
{/each}

<style>
  .later {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 5px 4px;
    text-align: left;
  }
  @media (max-width: 767px) {
    .later {
      min-height: 44px;
      padding: 6px 4px;
    }
  }
</style>
