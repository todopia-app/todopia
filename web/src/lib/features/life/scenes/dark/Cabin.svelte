<script lang="ts">
  /** A log cabin on 0,0 with its porch to the left. The windows go on with the evening. */
  let { rain, snowed, snow }: { rain: number; /** How much snow lies on it, 0 to 1, and its colour. */ snowed: number; snow: string } = $props();
  const id = $props.id();
  const PUFFS = [0, 1, 2, 3, 4];
  const LOGS = [-9, -18, -27, -36, -45];
</script>

<defs>
  <radialGradient id="{id}-warm">
    <stop stop-color="#ffc56b" stop-opacity=".62" />
    <stop offset=".5" stop-color="#ffb255" stop-opacity=".18" />
    <stop offset="1" stop-color="#ffb255" stop-opacity="0" />
  </radialGradient>
  <linearGradient id="{id}-pane" x2="0" y2="1">
    <stop stop-color="#ffe9b4" />
    <stop offset="1" stop-color="#ffbe62" />
  </linearGradient>
</defs>

<!-- Smoke -->
<!-- Rain presses the smoke down. -->
<g transform="translate(52 -128) rotate({rain * 26})" fill="var(--sh)">
  {#each PUFFS as puff (puff)}<circle class="smoke" r="9" style:animation-delay="{-puff * 1.8}s" />{/each}
</g>
<path d="M44 -84V-124H60V-84Z" fill="var(--m2)" />
<path d="M52 -84V-124H60V-84Z" fill="var(--f2)" opacity=".6" />
<path d="M41 -128H63V-122H41Z" fill="var(--rf)" />

<ellipse class="on" cx="-6" cy="-18" rx="150" ry="84" fill="url(#{id}-warm)" />

<!-- Walls: the gable looks at the lake, the long side at the woods -->
<path d="M10 0V-54H78V0Z" fill="var(--c2)" />
<path d="M-62 0V-54L-26 -98L10 -54V0Z" fill="var(--c1)" />
<g stroke="var(--c2)" stroke-width="1.4" opacity=".7">
  {#each LOGS as y (y)}<path d="M-62 {y}H10" />{/each}
  <path d="M-62 -54H10M-54.5 -63H2.5M-47 -72H-5M-39.5 -81H-12.5" />
</g>
<g stroke="#000" stroke-width="1.2" opacity=".2">{#each LOGS as y (y)}<path d="M10 {y}H78" />{/each}</g>
<g fill="var(--c1)">{#each LOGS as y (y)}<circle cx="-63" cy={y + 4} r="3.6" /><circle cx="11" cy={y + 4} r="3.6" />{/each}</g>

<!-- Roof -->
<path d="M-26 -106H50L90 -50H10Z" fill="var(--rf)" />
<path d="M-15 -92H60M-5 -78H70M5 -64H80" stroke="#fff" stroke-width="1" opacity=".09" />
<path d="M-70 -46L-26 -102L18 -46" fill="none" stroke="var(--rf)" stroke-width="7.5" stroke-linejoin="round" stroke-linecap="round" />
<path d="M-70 -49L-26 -105L50 -106" fill="none" stroke="var(--sh)" stroke-width="1.3" opacity=".4" stroke-linejoin="round" />

{#if snowed > 0}
  <g opacity={snowed} fill={snow}>
    <path d="M-27 -107Q12 -113 51 -107L92 -50Q84 -45 76 -50Q66 -45 56 -50Q44 -44 34 -50Q22 -45 13 -49L-25 -101L-67 -45Q-73 -44 -73 -50ZM40 -127Q52 -135 64 -127Z" />
    <path d="M-92 -41Q-76 -47 -60 -41ZM-26 -12H0V-14.500Q-13 -16 -26 -14.500ZM22 -17H42V-19.500Q32 -21 22 -19.500ZM50 -17H70V-19.500Q60 -21 50 -19.500Z" />
  </g>
{/if}

<!-- Door and windows -->
<path d="M-52 0V-31A2 2 0 0 1 -50 -33H-37A2 2 0 0 1 -35 -31V0Z" fill="var(--c2)" />
<circle cx="-38.5" cy="-15" r="1.3" fill="#e8c27a" />
<g fill="var(--f3)">
  <path d="M-24 -36H-2V-13H-24ZM24 -38H40V-18H24ZM52 -38H68V-18H52Z" />
  <circle cx="-26" cy="-69" r="7" />
</g>
<g class="on" fill="url(#{id}-pane)">
  <path d="M-24 -36H-2V-13H-24ZM24 -38H40V-18H24ZM52 -38H68V-18H52Z" />
  <circle cx="-26" cy="-69" r="7" />
  <path d="M-49 -29H-38V-20H-49Z" />
</g>
<!-- A cat sleeps on the sill -->
<path d="M-16 -13Q-16 -20 -9 -20Q-5 -20 -4 -17L-3 -20L-1.5 -17Q-1 -13 -4 -13Z" fill="#1b1512" />
<path d="M-13 -36V-13M-24 -25H-2M32 -38V-18M24 -28H40M60 -38V-18M52 -28H68M-26 -76V-62M-33 -69H-19" stroke="var(--c2)" stroke-width="1.7" />

<!-- Porch -->
<path d="M-88 0H16V5H-88Z" fill="var(--c1)" />
<path d="M-84 5V12M-60 5V12M-30 5V12M8 5V12" stroke="var(--c2)" stroke-width="4" />
<path d="M-84 0V-40M-84 -16H-64" stroke="var(--c2)" stroke-width="3" />
<path d="M-90 -40H-62" stroke="var(--rf)" stroke-width="4" stroke-linecap="round" />
<path d="M-77 -39V-34" stroke="var(--c2)" stroke-width="1.2" />
<circle class="on" cx="-77" cy="-30" r="20" fill="url(#{id}-warm)" />
<rect x="-80" y="-34" width="6" height="8" rx="2" fill="#ffe0a0" />

<style>
  .on {
    opacity: calc(var(--n) * 1.15);
  }
  .smoke {
    animation: smoke 9s linear infinite;
  }
  :global([data-resting]) .smoke {
    animation-play-state: paused;
  }
  @keyframes smoke {
    0% {
      transform: translate(0, 4px) scale(0.3);
      opacity: 0;
    }
    18% {
      opacity: 0.34;
    }
    100% {
      transform: translate(46px, -96px) scale(2.3);
      opacity: 0;
    }
  }
</style>
