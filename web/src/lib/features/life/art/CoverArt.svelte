<script lang="ts">
  import { mix, SHADE, WHITE } from './colour';

  /** The picture on a book, drawn from the colour of its cover. An unknown one leaves the cover plain. */
  let { art, color }: { art: string; color: string } = $props();

  const light = $derived(mix(color, '#fff3d0', 0.5));
  const dark = $derived(mix(color, SHADE, 0.35));

  const ARCHES = [34, 26, 18, 10];
  const DOTS = [0, 1, 2].flatMap((column) => [0, 1, 2].map((row) => ({ x: 26 + column * 24, y: 16 + row * 24, isBig: (column + row) % 2 === 0 })));
</script>

<svg class="covart" viewBox="0 0 100 80" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
  {#if art === 'waves'}
    <path d="M0 26Q25 8 50 26T100 22V80H0Z" fill={mix(color, WHITE, 0.3)} />
    <path d="M0 40Q25 22 50 38T100 34V80H0Z" fill="#e6cd96" />
    <path d="M0 52Q25 36 50 50T100 46V80H0Z" fill={dark} />
    <path d="M0 66Q25 52 50 64T100 60V80H0Z" fill={mix(color, SHADE, 0.6)} />
  {:else if art === 'sun'}
    <circle cx="50" cy="40" r="31" fill={light} />
    <path d="M16 44H84M16 52H84M16 60H84" stroke={color} stroke-width="2.6" />
  {:else if art === 'arch'}
    {#each ARCHES as r, i (r)}
      <path d="M{50 - r} 80V46A{r} {r} 0 0 1 {50 + r} 46V80Z" fill={i % 2 ? dark : light} />
    {/each}
  {:else if art === 'hill'}
    <circle cx="70" cy="24" r="11" fill={light} />
    <path d="M0 54Q30 24 60 50T100 42V80H0Z" fill={mix(color, WHITE, 0.25)} />
    <path d="M0 66Q40 44 100 62V80H0Z" fill={dark} />
  {:else if art === 'dot'}
    {#each DOTS as { x, y, isBig } (`${x} ${y}`)}
      <circle cx={x} cy={y} r={isBig ? 9.5 : 6} fill={isBig ? light : dark} />
    {/each}
  {/if}
</svg>
