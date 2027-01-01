<!-- Today's picture and six of its habits: a tick on a card, and its plant opens in the picture. -->
<script lang="ts">
  import HabitCard from "../../lib/features/life/today/HabitCard.svelte";
  import Hero from "../../lib/features/life/today/Hero.svelte";
  import { usePlanner } from "../../lib/life/planner.svelte";

  const planner = usePlanner();
  /** Those that wait, so that the first tap does something. */
  const WAITING = ["walk", "friend", "move", "cook", "guitar", "phone"];
  const shown = $derived(WAITING.map((id) => planner.s.habits.find((habit) => habit.id === id)).filter((habit) => habit !== undefined));
</script>

<Hero />
<div class="hgrid cards">
  {#each shown as habit (habit.id)}<HabitCard {habit} onedit={() => {}} />{/each}
</div>

<style>
  .cards {
    margin-top: 15px;
  }
  @media (min-width: 900px) {
    .cards.cards {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }
</style>
