<!--
The Money page for the welcome tour of Chill Planner (`tour-money.ts`), as `features/life/LifePage.svelte` shows it. Only to be looked at.
-->
<script lang="ts">
  import "../lib/features/life/ui/ui.css";
  import "../lib/features/life/art/art.css";
  import "../lib/features/life/today/today.css";
  import "../lib/features/life/planner.css";
  import { untrack, type Component } from "svelte";
  import { provideGo } from "../lib/features/life/go";
  import { provideLook } from "../lib/features/life/look.svelte";
  import { providePlanner, type Planner } from "../lib/life/planner.svelte";

  let { planner, Page, theme }: { planner: Planner; Page: Component<Record<string, never>>; theme: string } = $props();
  providePlanner(untrack(() => planner));
  // There are no other pages here.
  provideGo(() => {});
  const look = provideLook(() => theme);
</script>

<div class="pp app" data-scheme={look.scheme} data-page="money"><div class="page"><Page /></div></div>

<style>
  /* Its stage has no scroll bar. */
  .app {
    overflow: hidden;
  }
</style>
