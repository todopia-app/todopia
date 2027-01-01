<script lang="ts">
  import Cabin from './photos/Cabin.svelte';
  import Desk from './photos/Desk.svelte';
  import Peaks from './photos/Peaks.svelte';
  import Plant from './photos/Plant.svelte';
  import Race from './photos/Race.svelte';
  import Sea from './photos/Sea.svelte';
  import Town from './photos/Town.svelte';

  /** A pinboard picture by its name; it fills whatever it is put into. */
  let { art }: { art?: string } = $props();

  const PHOTOS = { cabin: Cabin, desk: Desk, peaks: Peaks, plant: Plant, race: Race, sea: Sea, town: Town };
  const Picture = $derived(PHOTOS[art as keyof typeof PHOTOS] ?? Desk);
</script>

<Picture />
