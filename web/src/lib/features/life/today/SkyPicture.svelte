<script lang="ts">
  import type { Sky } from '../../../weather';

  /** The weather as a small soft picture in its own colours: a yellow sun, a lilac moon. `--sky-cloud` is a cloud's (a scene has a `--cloud` of its own). */
  let { sky, isDay, size = 24 }: { sky: Sky; isDay: boolean; size?: number } = $props();

  const CLOUD = 'M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z';
  const MOON = 'M20 13.500A8.500 8.500 0 1 1 10.500 4a6.800 6.800 0 0 0 9.500 9.500z';
  const falls = $derived(sky === 'rain' || sky === 'drizzle' || sky === 'snow' || sky === 'thunder');
</script>

<svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
  {#if sky === 'clear' && isDay}
    <circle cx="12" cy="12" r="5.200" fill="#f6b93b" />
    <path d="M12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400" stroke="#f6b93b" stroke-width="2" stroke-linecap="round" />
  {:else if sky === 'clear'}
    <path d={MOON} fill="#a8a5dc" />
  {:else if sky === 'partly_cloudy'}
    {#if isDay}<circle cx="9" cy="9" r="5.500" fill="#f6c453" />{:else}<path transform="translate(-1 -1) scale(.68)" d={MOON} fill="#a8a5dc" />{/if}
    <path transform="translate(5 6) scale(.78)" d={CLOUD} fill="var(--sky-cloud, #b9c6dc)" />
  {:else if sky === 'fog'}
    <path d="M4 7.500h16M2.500 12h15M6.500 16.500h15" stroke="var(--sky-cloud, #b9c6dc)" stroke-width="2.600" stroke-linecap="round" />
  {:else}
    <path transform={falls ? 'translate(1 -3) scale(.92)' : undefined} d={CLOUD} fill="var(--sky-cloud, #b9c6dc)" />
    {#if sky === 'rain'}<path d="M8 18v3M12.500 19v3M17 18v3" stroke="#5f8fd6" stroke-width="2" stroke-linecap="round" />{/if}
    {#if sky === 'drizzle'}<path d="M9.500 18.500v1.500M15 18.500v1.500" stroke="#5f8fd6" stroke-width="2" stroke-linecap="round" />{/if}
    {#if sky === 'snow'}<g fill="#8fb4e4"><circle cx="8" cy="19" r="1.400" /><circle cx="12.500" cy="21.500" r="1.400" /><circle cx="17" cy="19" r="1.400" /></g>{/if}
    {#if sky === 'thunder'}<path d="M13.500 13.500l-3.500 5h3l-1.500 4.500 4.500-6h-3l1.500-3.500z" fill="#f2b233" />{/if}
  {/if}
</svg>

<style>
  svg {
    flex: none;
    display: block;
  }
</style>
