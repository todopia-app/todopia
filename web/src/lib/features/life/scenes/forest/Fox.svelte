<script lang="ts">
  /** A fox who has come to drink. It sits side-on at 0,0, listens to one side, looks at the water, and its brush lies still. */
</script>

<g class="fx">
  <path class="fx-brush" d="M16 -4C28 -10 44 -10 56 -3C62 1 60 6 52 6C38 9 22 8 10 3Z" fill="var(--fx)" />
  <path class="fx-brush" d="M46 -7Q58 -4 59 1Q59 6 50 6Q46 5 44 1Q48 -2 46 -7Z" fill="var(--fx-pale)" />
  <!-- Back, haunch, chest; the forelegs have dark stockings -->
  <path d="M-13 2L-12 -20C-14 -30 -12 -40 -5 -46L6 -42C16 -34 24 -22 24 -9C24 -2 21 3 15 4H-4Z" fill="var(--fx)" />
  <path d="M-12 -20C-15 -30 -13 -39 -6 -45Q-1 -38 -3 -29Q-5 -22 -6 -16Q-8 -12 -12 -14Z" fill="var(--fx-pale)" />
  <path d="M4 4C1 -8 7 -18 16 -19Q23 -18 24 -9C24 -2 21 3 15 4Z" fill="var(--fx-low)" opacity=".5" />
  <path d="M-13 2.500L-12 -17L-6 -16L-7 0L-10 3.500H-17Q-17 1.500 -13 2.500ZM-6 2.500L-5 -15L0 -14L-1 0L-3 3.500H-10Q-10 1.500 -6 2.500Z" fill="var(--fx-dark)" />
  <g class="fx-head">
    <path d="M-2 -57L0 -70Q5 -66 6 -58Z" fill="var(--fx-dark)" />
    <path d="M-9 -56L-6.500 -71Q-.5 -66 1 -57Z" fill="var(--fx)" />
    <path d="M-6.500 -58L-5.600 -67Q-2.500 -63 -2 -58Z" fill="var(--fx-dark)" />
    <path d="M6 -42C9 -50 6 -59 -2 -60C-8 -60.500 -11 -56 -13 -52L-26 -46.500Q-28.500 -44.500 -25.500 -43L-14 -41C-10 -37 0 -36 6 -42Z" fill="var(--fx)" />
    <path d="M-26 -45.500L-14 -47Q-8 -46 -4 -41Q-2 -38 -6 -38.500Q-11 -39 -14 -41L-25.500 -43Z" fill="var(--fx-pale)" />
    <path d="M-26.500 -45.500h0" stroke="#120c0a" stroke-width="3" stroke-linecap="round" />
    <path d="M-11.500 -50.500L-8.500 -51.500" stroke="#120c0a" stroke-width="1.900" stroke-linecap="round" />
  </g>
</g>

<style>
  .fx {
    --fx: color-mix(in srgb, #c7602a, var(--t2) calc(10% + var(--n) * 50%));
    --fx-low: color-mix(in srgb, #7e3718, var(--t2) calc(14% + var(--n) * 50%));
    --fx-dark: color-mix(in srgb, #2d1a14, var(--t3) calc(var(--n) * 50%));
    --fx-pale: color-mix(in srgb, #f3e4cb, var(--t2) calc(10% + var(--n) * 52%));
  }
  .fx-head {
    transform-origin: 0 -44px;
    animation: fx-head 29s ease-in-out infinite;
  }
  .fx-brush {
    transform-origin: 14px 0;
    animation: fx-brush 11s ease-in-out infinite;
  }
  :global([data-resting]) :is(.fx-head, .fx-brush) {
    animation-play-state: paused;
  }
  @keyframes fx-head {
    0%,
    22%,
    100% {
      transform: none;
    }
    25%,
    41% {
      transform: rotate(11deg) translateX(1px);
    }
    45%,
    58% {
      transform: rotate(-13deg);
    }
    61%,
    86% {
      transform: rotate(-3deg);
    }
  }
  @keyframes fx-brush {
    0%,
    40%,
    66%,
    100% {
      transform: none;
    }
    50% {
      transform: rotate(-7deg);
    }
    58% {
      transform: rotate(2deg);
    }
  }
</style>
