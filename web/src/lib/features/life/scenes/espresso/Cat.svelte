<script lang="ts">
  /** Asleep at the warm end of the bar, on 0,0. The lamp is above it. */
  let { id }: { id: string } = $props();
</script>

<defs>
  <linearGradient id="{id}-fur" x1=".7" x2=".3" y2="1"><stop stop-color="#d08a4e" /><stop offset=".5" stop-color="#9c5c2f" /><stop offset="1" stop-color="#5c321b" /></linearGradient>
</defs>
<ellipse cx="-6" cy="4" rx="84" ry="10" fill="url(#{id}-contact)" />
<g class="breath-in">
  <path d="M-58 2C-68 -22 -48 -48 -8 -52C36 -56 66 -36 66 -10C66 2 58 5 44 5H-44Z" fill="url(#{id}-fur)" />
  <path d="M-28 -47C4 -57 48 -50 61 -22" fill="none" stroke="#f3bf85" stroke-width="2.600" stroke-linecap="round" opacity=".7" />
  <path d="M-6 -52q5 9 1 18M12 -53q6 10 2 20M30 -49q6 9 3 19M46 -40q5 7 3 15" fill="none" stroke="#6e3d20" stroke-width="4" stroke-linecap="round" opacity=".6" />
  <path d="M16 5C2 -14 20 -36 44 -28" fill="none" stroke="#54301a" stroke-width="2.200" stroke-linecap="round" opacity=".7" />
</g>
<!-- The head on the paws, the tail around both. -->
<path d="M-76 1C-77 -5 -68 -8 -56 -7L-20 -5Q-10 5 -24 6C-40 7 -56 7 -68 6Q-75 5 -76 1Z" fill="#b87642" />
<g>
  <path d="M-73 -12C-75 -20 -72 -31 -70 -35C-64 -34 -59 -31 -56 -29Q-48 -31 -42 -29C-38 -32 -33 -34 -28 -34C-27 -29 -26 -20 -29 -12C-33 -2 -43 1 -51 1S-70 -2 -73 -12Z" fill="#c07d47" />
  <path class="ear" d="M-42 -29C-38 -32 -33 -34 -28 -34C-27 -30 -27 -25 -28 -21Z" fill="#a4632f" />
  <path d="M-68 -31C-68 -27 -69 -24 -69 -22L-61 -28Z" fill="#8a4f2b" />
  <path d="M-66 -14q4.500 3.500 9 0M-46 -14q4.500 3.500 9 0" fill="none" stroke="#3a1e10" stroke-width="1.700" stroke-linecap="round" />
  <path d="M-53.500 -8h4l-2 2.200ZM-51.500 -5.800v2.200" fill="#3a1e10" stroke="#3a1e10" stroke-width=".8" stroke-linecap="round" />
  <path d="M-52 -28v7M-57 -28q0 4 1 6M-47 -28q0 4 -1 6" stroke="#6e3d20" stroke-width="2.200" stroke-linecap="round" opacity=".7" />
</g>
<path d="M62 -8C66 8 34 6 -4 4" fill="none" stroke="#8a4f2b" stroke-width="11" stroke-linecap="round" /><path d="M63 -6C62 3 34 2 -2 1" fill="none" stroke="#c98a52" stroke-width="3" stroke-linecap="round" opacity=".6" />

<style>
  .breath-in {
    transform-origin: 0 5px;
    animation: esp-breath 5.3s ease-in-out infinite;
  }
  @keyframes esp-breath {
    0%,
    100% {
      transform: none;
    }
    42%,
    52% {
      transform: scale(1.006, 1.035);
    }
  }
  .ear {
    transform-origin: -36px -26px;
    animation: esp-ear 23s infinite;
  }
  @keyframes esp-ear {
    0%,
    91%,
    94%,
    97%,
    100% {
      transform: none;
    }
    92.5%,
    95.5% {
      transform: rotate(9deg);
    }
  }
  :global([data-resting]) :is(.breath-in, .ear) {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .breath-in,
    .ear {
      animation: none;
    }
  }
</style>
