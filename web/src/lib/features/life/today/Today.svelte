<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { usePlanner } from '../../../life/planner.svelte';
  import Balance from './Balance.svelte';
  import BoardPeek from './BoardPeek.svelte';
  import Bookshelf from './Bookshelf.svelte';
  import Breathe from './Breathe.svelte';
  import CarriedTask from './CarriedTask.svelte';
  import { provideCarry } from './carry.svelte';
  import Countdown from './Countdown.svelte';
  import DaysCounted from './DaysCounted.svelte';
  import Habits from './Habits.svelte';
  import Hero from './Hero.svelte';
  import Moods from './Moods.svelte';
  import NotesPeek from './NotesPeek.svelte';
  import Schedule from './Schedule.svelte';
  import Sleep from './Sleep.svelte';
  import Top3 from './Top3.svelte';
  import Water from './Water.svelte';

  const planner = usePlanner();
  provideCarry();

  /** One card under the other; the same number is in today.css. */
  const stacked = new MediaQuery('max-width: 1080px');
  /** Mood and tasks stand beside the habits. On a phone they come before them: they are short, and habits can be many. */
  const FIRST = ['habits', 'beside'] as const;
  const order = $derived(stacked.current ? FIRST.toReversed() : FIRST);
</script>

{#snippet mood()}
  <section class="card mood">
    <h2>{planner.t.mood.title}</h2>
    <Moods />
  </section>
{/snippet}

<div class="dash">
  <Hero />
  <!-- Keyed, so that nothing half written is lost when a tablet is turned. -->
  {#each order as part (part)}
    {#if part === 'habits'}
      <Habits />
    {:else}
      <div class="col">
        <!-- A phone's first screen has room for one of the two. -->
        {#if !stacked.current}{@render mood()}{/if}
        <Top3 />
        {#if stacked.current}{@render mood()}{/if}
      </div>
    {/if}
  {/each}
  <Schedule />
  <Water />
  <Breathe />
  <Sleep />
  <Balance />
  <Bookshelf />
  <NotesPeek />
  <DaysCounted />
  <BoardPeek />
  <Countdown />
</div>
<CarriedTask />
