<!--
Today alone, without the rest of the app, as a phone or a laptop shows it: the page's own pieces in their order
(`features/life/today/Today.svelte`), down to what the frame of a landing shows.
-->
<script lang="ts">
  import { untrack } from "svelte";
  import { provideGo } from "../../../lib/features/life/go";
  import { provideLook } from "../../../lib/features/life/look.svelte";
  import Habits from "../../../lib/features/life/today/Habits.svelte";
  import Hero from "../../../lib/features/life/today/Hero.svelte";
  import Moods from "../../../lib/features/life/today/Moods.svelte";
  import Top3 from "../../../lib/features/life/today/Top3.svelte";
  import { providePlanner } from "../../../lib/life/planner.svelte";
  import type { Commands } from "../../../lib/commands";
  import NavRail from "../../nav/NavRail.svelte";
  import type { Day } from "./planner.svelte";

  let { day, onbuilt }: { day: Day; onbuilt: () => void } = $props();
  const planner = providePlanner(untrack(() => day.planner));
  // There are no other pages here.
  provideGo(() => {});
  const look = provideLook(() => day.theme);
  const wide = !matchMedia("(max-width: 767px)").matches;
  const commands = { canEdit: true, title: () => "", run: () => false } as unknown as Commands;

  /** The page is built a card at a time, under its picture: no step holds a scrolling thumb for long. */
  let built = $state(0);
  $effect(() => {
    if (built === 3) return untrack(onbuilt);
    if (!look.Scene) return;
    const timer = setTimeout(() => built++, 60);
    return () => clearTimeout(timer);
  });
  /** The page's links are the app's; here they lead nowhere. */
  const stay = (event: MouseEvent) => void ((event.target as Element).closest("a") && event.preventDefault());
</script>

{#snippet mood()}
  <section class="card mood">
    <h2>{planner.t.mood.title}</h2>
    <Moods />
  </section>
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shell life" onclick={stay}>
  {#if wide}<NavRail {commands} at={{ name: "page", page: "today" }} wide={false} inSettings={false} onwide={() => {}} onnear={() => {}} />{/if}
  <main class="pp app" data-scheme={look.scheme}>
    <div class="page">
      <div class="dash">
        <Hero />
        {#if wide}
          {#if built > 1}<Habits />{/if}
          {#if built > 0}<div class="col">{@render mood()}<Top3 /></div>{/if}
        {:else}
          {#if built > 0}<div class="col"><Top3 />{@render mood()}</div>{/if}
          {#if built > 1}<Habits />{/if}
        {/if}
      </div>
    </div>
  </main>
</div>

<style>
  .shell {
    display: flex;
    height: 100vh;
    background: var(--life-page, var(--background));
    --page-top: var(--space-2);
  }
  /* As the app's own reset has it (`app.css`, which is not here). */
  .shell :global(*) {
    box-sizing: border-box;
  }
  main.app {
    flex: 1;
    min-width: 0;
    scrollbar-width: none;
    overscroll-behavior: auto;
  }
  /* What drifts for ever (clouds, swans, petals) stands still on a phone: a fifth of its time, and nobody misses it in so small a picture. The plants move. */
  @media (max-width: 767px) {
    main :global(.hero svg :not([data-habit], [data-habit] *)) {
      animation-play-state: paused;
    }
  }
  /* The slider of the hour belongs to whoever keeps one of their own; her light is the day's. */
  main :global(.scrub) {
    display: none;
  }
</style>
