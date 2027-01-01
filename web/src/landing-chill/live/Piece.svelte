<!-- A piece of the app on the page: it finds here what it would find in the app (`features/life/LifePage.svelte`). -->
<script lang="ts">
  import { untrack, type Component } from "svelte";
  import { provideGo } from "../../lib/features/life/go";
  import { provideLook } from "../../lib/features/life/look.svelte";
  import { providePlanner } from "../../lib/life/planner.svelte";
  import type { World } from "./world.svelte";

  let { world, piece: Inside, props, onready }: { world: World; piece: Component<Record<string, unknown>>; props: Record<string, unknown>; onready: () => void } = $props();
  providePlanner(untrack(() => world.planner));
  // There are no other pages here.
  provideGo(() => {});
  const look = provideLook(() => world.theme);
  $effect(() => {
    if (look.Scene) untrack(onready);
  });
  /** The pieces link to the app's pages; on this page they lead nowhere. */
  function stay(event: MouseEvent) {
    if ((event.target as Element).closest("a")) event.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="pp" data-scheme={look.scheme} onclick={stay}><Inside {...props} /></div>
