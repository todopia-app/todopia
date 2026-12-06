<script lang="ts">
  import type { WeatherStore } from "../../weather";
  import WeatherChip from "./WeatherChip.svelte";

  // One date cell's chip (weather spec §5.1): the day's forecast from the store, nothing for a day it does not cover.
  let { store, date, unit }: { store: WeatherStore; date: string; unit: "auto" | "c" | "f" } = $props();
  const day = $derived(store.day(date));
</script>

{#if day}<WeatherChip {day} {unit} />{/if}
