<script lang="ts">
  import { FACES } from '../../../life/domain/journal';
  import { usePlanner } from '../../../life/planner.svelte';

  const planner = usePlanner();
  const today = $derived(planner.s.today);

  function pick(mood: number) {
    planner.setMood(mood);
  }
</script>

<div class={['moods', { has: today.mood !== null }]} role="group" aria-label={planner.t.mood.title}>
  {#each FACES as face, mood (mood)}
    <button type="button" class={{ on: today.mood === mood }} aria-pressed={today.mood === mood} disabled={planner.locked} onclick={() => pick(mood)}><i aria-hidden="true">{face}</i>{planner.t.moods[mood]}</button>
  {/each}
</div>
