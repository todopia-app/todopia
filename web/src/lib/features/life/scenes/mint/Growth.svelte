<script module lang="ts">
  import type { Coral } from "./reef";

  // The corals of the reef; each stands on x, y.
  export { coral, mound, plates, tubes };
</script>

{#snippet coral(one: Coral, x: number, y: number, scale: number, colour: string, turn = 0)}
  <g transform="translate({x} {y}) rotate({turn}) scale({scale})" fill="none" stroke={colour} stroke-linecap="round">{#each one.branches as { d, width }, i (i)}<path {d} stroke-width={width} />{/each}</g>
{/snippet}

<!-- A brain coral -->
{#snippet mound(x: number, y: number, r: number, colour: string)}
  <g transform="translate({x} {y}) scale({r / 24})">
    <path d="M-25 3C-27 -12 -16 -20 -2 -20C14 -21 26 -12 25 3Z" fill={colour} />
    <path d="M8 -20C20 -17 26 -9 25 3H4C14 -2 15 -12 8 -20Z" fill="var(--arch3)" opacity=".34" />
    <path d="M-19 0C-20 -8 -14 -13 -8 -12S0 -8 -4 -4S-12 -3 -12 0M-1 -16C6 -17 11 -13 9 -9S2 -6 4 -1M15 -11C20 -8 20 -3 18 0" fill="none" stroke="var(--arch1)" stroke-width="2" stroke-linecap="round" opacity=".7" />
  </g>
{/snippet}

<!-- Plates that grow over each other -->
{#snippet plates(x: number, y: number, scale: number, colour: string)}
  <g transform="translate({x} {y}) scale({scale})">
    {#each [[-14, -2, 0.8], [12, -13, 0.72], [-4, -24, 0.94]] as [px, py, size] (py)}
      <g transform="translate({px} {py}) scale({size})"><path d="M-6 9L-9 -2H9L6 9Z" fill="var(--arch3)" /><path d="M-34 -5C-26 4 24 5 35 -4C30 -12 -28 -13 -34 -5Z" fill="var(--arch3)" /><path d="M-34 -5C-28 -13 30 -12 35 -4C22 0 -22 0 -34 -5Z" fill={colour} /><path d="M-34 -5C-28 -13 6 -12 14 -10C-4 -10 -24 -9 -34 -5Z" fill="var(--arch1)" opacity=".6" /></g>
    {/each}
  </g>
{/snippet}

<!-- A tube sponge -->
{#snippet tubes(x: number, y: number, scale: number, colour: string)}
  <g transform="translate({x} {y}) scale({scale})">
    <path d="M-14 2C-17 -14 -18 -24 -21 -34H-8C-7 -22 -6 -10 -3 2ZM-6 2C-7 -20 -6 -36 -7 -50H8C7 -34 7 -16 6 2ZM4 2C8 -10 10 -18 11 -27H24C21 -16 18 -8 15 2Z" fill={colour} />
    <path d="M-11 -34H-8C-7 -22 -6 -10 -3 2H-7C-8 -12 -9 -24 -11 -34ZM3 -50H8C7 -34 7 -16 6 2H2C3 -18 4 -34 3 -50ZM19 -27H24C21 -16 18 -8 15 2H10C14 -8 17 -18 19 -27Z" fill="var(--arch3)" opacity=".4" />
    <path d="M-21 -34a6.500 2.400 0 0 1 13 0a6.500 2.400 0 0 1 -13 0ZM-7 -50a7.500 2.800 0 0 1 15 0a7.500 2.800 0 0 1 -15 0ZM11 -27a6.500 2.300 0 0 1 13 0a6.500 2.300 0 0 1 -13 0Z" fill="var(--arch3)" opacity=".85" />
  </g>
{/snippet}
