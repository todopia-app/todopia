<script lang="ts">
  import type { FlowerId } from '../../../life/domain/types';
  import { mix, SHADE, WHITE } from './colour';

  /** An open flower around 0,0. Every kind is drawn from one colour, its light and its shade. */
  let { type, color }: { type: FlowerId; color: string } = $props();

  const light = $derived(mix(color, WHITE, 0.38));
  const dark = $derived(mix(color, SHADE, 0.16));

  const around = (count: number) => Array.from({ length: count }, (_, i) => ({ i, turn: `rotate(${(360 / count) * i})`, isOdd: i % 2 === 1 }));

  const BELLS = [
    { x: -13, y: -4, turn: -16 },
    { x: 13, y: -10, turn: 16 },
    { x: -11, y: -23, turn: -12 },
    { x: 10, y: -30, turn: 14 },
    { x: 0, y: -40, turn: 0 }
  ];
  const SPIRE_ROWS = Array.from({ length: 9 }, (_, i) => ({ y: -i * 7.2, scale: 1 - i * 0.088, isOdd: i % 2 === 1 }));
</script>

{#if type === 'daisy'}
  {#each around(12) as { i, turn, isOdd } (i)}
    <path transform={turn} d="M0 -5C-7 -13 -6.5 -25 0 -29C6.5 -25 7 -13 0 -5Z" fill={isOdd ? light : color} />
  {/each}
  <circle r="7.5" fill="#f2b53a" />
  <circle r="4.4" cx="-1.2" cy="-1.4" fill="#ffd873" />
{:else if type === 'cosmos'}
  {#each around(8) as { i, turn, isOdd } (i)}
    <path transform={turn} d="M0 -3C-10 -12 -9 -26 -4 -28L0 -25.5L4 -28C9 -26 10 -12 0 -3Z" fill={isOdd ? color : light} />
  {/each}
  <circle r="6.4" fill="#eeb23c" />
  {#each around(7) as { i, turn } (i)}<circle transform={turn} cy="-6.4" r="1.3" fill="#c98322" />{/each}
{:else if type === 'pansy'}
  {#each around(5) as { i, turn, isOdd } (i)}<circle transform={turn} cy="-13.5" r="12.4" fill={isOdd ? light : color} opacity=".96" />{/each}
  {#each around(5) as { i, turn, isOdd } (i)}<circle transform={turn} cy="-11" r="7" fill={isOdd ? color : dark} opacity=".32" />{/each}
  <circle r="7.6" fill={mix(color, SHADE, 0.55)} />
  {#each around(9) as { i, turn } (i)}<circle transform={turn} cy="-10.6" r="1.15" fill="#fdf6e4" />{/each}
  <circle r="2.6" fill="#f6d58a" />
{:else if type === 'poppy'}
  {#each around(6) as { i, turn, isOdd } (i)}<ellipse transform={turn} cy="-14.5" rx="10.5" ry="13" fill={isOdd ? color : dark} />{/each}
  <g transform="rotate(30)">
    {#each around(6) as { i, turn, isOdd } (i)}<ellipse transform={turn} cy="-9" rx="7.6" ry="9.4" fill={isOdd ? light : mix(color, WHITE, 0.2)} />{/each}
  </g>
  {#each around(5) as { i, turn } (i)}<ellipse transform={turn} cy="-4.4" rx="4.6" ry="5.4" fill={mix(color, WHITE, 0.56)} />{/each}
  <circle r="4.4" fill="#f2b53a" />
{:else if type === 'bell'}
  <path d="M0 4C2 -16 -2 -26 0 -36" stroke="#4d8f58" stroke-width="3" fill="none" />
  {#each BELLS as { x, y, turn }, i (i)}
    <g transform="translate({x} {y}) rotate({turn}) scale({1 - i * 0.07})">
      <path d="M-9 9C-9 -2 -6 -11 0 -11C6 -11 9 -2 9 9L4.5 6L0 10L-4.5 6Z" fill={i % 2 ? light : color} />
      <circle cy="10" r="2" fill="#f2c25a" />
    </g>
  {/each}
{:else if type === 'tulip'}
  <path d="M-16 -25C-17 -4 -11 8 0 9C11 8 17 -4 16 -25C11 -22 9 -18 8 -13C6 -21 3 -27 0 -31C-3 -27 -6 -21 -8 -13C-9 -18 -11 -22 -16 -25Z" fill={color} />
  <path d="M0 -31C-9 -20 -10 0 0 9C10 0 9 -20 0 -31Z" fill={light} />
{:else}
  <g transform="translate(0 6)">
    {#each SPIRE_ROWS as { y, scale, isOdd } (y)}
      <g transform="translate(0 {y}) scale({scale})">
        <ellipse cx="-6" rx="6.6" ry="5.4" transform="rotate(24)" fill={isOdd ? light : color} />
        <ellipse cx="6" rx="6.6" ry="5.4" transform="rotate(-24)" fill={isOdd ? color : light} />
        <ellipse cy="1" rx="4.4" ry="5" fill={isOdd ? dark : color} opacity=".75" />
      </g>
    {/each}
    <path d="M-3 -62Q0 -74 3 -62Z" fill={light} />
  </g>
{/if}
