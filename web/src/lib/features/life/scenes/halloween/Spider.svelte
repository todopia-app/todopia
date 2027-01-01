<script lang="ts">
  /** She hangs head down from her branch, drops, stops with a jerk, waits, draws her legs in and climbs back. */
  interface Leg {
    /** Where it leaves the body, which way the thigh points (0 = straight down) and how far the knee bends back. */
    x: number;
    y: number;
    thigh: number;
    knee: number;
    long: number;
    /** Legs move in pairs across the body: the first with the third of the other side. */
    isEven: boolean;
  }
  const LEGS: Leg[] = [
    { x: 2.4, y: 13, thigh: -52, knee: 78, long: 1.12, isEven: true },
    { x: 3.4, y: 11, thigh: -84, knee: 82, long: 0.96, isEven: false },
    { x: 3.4, y: 9, thigh: -116, knee: 62, long: 0.72, isEven: true },
    { x: 2.6, y: 7, thigh: -146, knee: -46, long: 1.04, isEven: false },
  ];
  const SIDES = [1, -1];
</script>

<path class="sp-thread" d="M0 0V100" stroke="#e6def2" stroke-width="1" opacity=".6" />
<g class="sp-way">
  <g class="sp-turn">
    {#each SIDES as side (side)}
      <g transform="scale({side} 1)">
        {#each LEGS as { x, y, thigh, knee, long, isEven } (thigh)}
          <g transform="translate({x} {y}) rotate({thigh}) scale({long})">
            <g class={["sp-leg", { pair: isEven === side > 0 }]}>
              <path d="M-1.300 -1Q-1.800 8 -.8 17H.9Q1.800 8 1.300 -1Z" />
              <g transform="translate(0 16.500) rotate({knee})">
                <g class={["sp-shin", { back: knee < 0 }]}><path d="M-1.100 -1.200Q-1.300 9 0 24Q1.200 9 1.100 -1.200Z" /></g>
              </g>
            </g>
          </g>
        {/each}
      </g>
    {/each}
    <!-- Abdomen up, on the thread; the small head below -->
    <path d="M0 -15C9 -15 12 -6 11 0C10 6 5 9 0 9C-5 9 -10 6 -11 0C-12 -6 -9 -15 0 -15Z" />
    <path d="M-8.600 -3Q-8 -10 -2.500 -12.500" fill="none" stroke="var(--rim)" stroke-width="1.800" stroke-linecap="round" opacity=".8" />
    <path d="M-3.600 -8H3.600L.8 -3L3.600 2H-3.600L-.8 -3Z" fill="#d8361f" />
    <path d="M0 6.500C4.500 6.500 5.500 10 4.600 13C4 16 2 17.500 0 17.500C-2 17.500 -4 16 -4.600 13C-5.500 10 -4.500 6.500 0 6.500Z" />
    <path d="M-1.700 16.500L-2 20M1.700 16.500L2 20" stroke="#0a0610" stroke-width="1.700" stroke-linecap="round" />
    <path class="sp-eyes" d="M-2.400 14.600h0M2.400 14.600h0M-.9 13h0M.9 13h0" stroke="#ff8a5c" stroke-width="1.200" stroke-linecap="round" />
  </g>
</g>

<style>
  .sp-way {
    fill: #0a0610;
    transform: translateY(66px);
    animation: sp-way 43s linear infinite;
  }
  .sp-thread {
    transform: scaleY(0.52);
    animation: sp-thread 43s linear infinite;
  }
  .sp-turn {
    animation: sp-turn 7.9s ease-in-out infinite alternate;
  }
  .sp-leg {
    animation: sp-draw 43s ease-in-out infinite;
  }
  .sp-shin {
    animation: sp-bend 43s ease-in-out infinite;
  }
  .sp-shin.back {
    animation-name: sp-unbend;
  }
  .sp-leg.pair,
  .pair .sp-shin {
    animation-delay: -0.35s;
  }
  :global([data-resting]) :is(.sp-way, .sp-thread, .sp-turn, .sp-leg, .sp-shin) {
    animation-play-state: paused;
  }
  /* The thread is as long as she is low: the same steps, 14 units shorter for the abdomen. */
  @keyframes sp-way {
    0%,
    22% {
      transform: translateY(26px);
    }
    23.3% {
      transform: translateY(63px);
    }
    23.7% {
      transform: translateY(57px);
    }
    24.1%,
    31% {
      transform: translateY(60px);
    }
    32.6% {
      transform: translateY(112px);
    }
    33% {
      transform: translateY(103px);
    }
    33.5% {
      transform: translateY(108px);
    }
    34%,
    66% {
      transform: translateY(106px);
    }
    68%,
    69% {
      transform: translateY(92px);
    }
    71%,
    72% {
      transform: translateY(77px);
    }
    74%,
    75.5% {
      transform: translateY(63px);
    }
    77.5%,
    78.5% {
      transform: translateY(49px);
    }
    80.5%,
    81.5% {
      transform: translateY(37px);
    }
    83.5%,
    100% {
      transform: translateY(26px);
    }
  }
  @keyframes sp-thread {
    0%,
    22% {
      transform: scaleY(0.12);
    }
    23.3% {
      transform: scaleY(0.49);
    }
    23.7% {
      transform: scaleY(0.43);
    }
    24.1%,
    31% {
      transform: scaleY(0.46);
    }
    32.6% {
      transform: scaleY(0.98);
    }
    33% {
      transform: scaleY(0.89);
    }
    33.5% {
      transform: scaleY(0.94);
    }
    34%,
    66% {
      transform: scaleY(0.92);
    }
    68%,
    69% {
      transform: scaleY(0.78);
    }
    71%,
    72% {
      transform: scaleY(0.63);
    }
    74%,
    75.5% {
      transform: scaleY(0.49);
    }
    77.5%,
    78.5% {
      transform: scaleY(0.35);
    }
    80.5%,
    81.5% {
      transform: scaleY(0.23);
    }
    83.5%,
    100% {
      transform: scaleY(0.12);
    }
  }
  @keyframes sp-turn {
    from {
      transform: rotate(-3deg);
    }
    to {
      transform: rotate(4deg);
    }
  }
  /* Gathered on the branch, thrown wide in the fall, drawn in while she waits, hand over hand on the way up. */
  @keyframes sp-draw {
    0%,
    21.8%,
    84%,
    100% {
      transform: rotate(16deg);
    }
    23.2%,
    32.4% {
      transform: rotate(-12deg);
    }
    25%,
    31%,
    35% {
      transform: none;
    }
    46% {
      transform: rotate(4deg);
    }
    49%,
    58% {
      transform: rotate(26deg);
    }
    63%,
    68%,
    71%,
    74%,
    77.5%,
    80.5% {
      transform: rotate(2deg);
    }
    66.5%,
    69.5%,
    72.5%,
    76%,
    79% {
      transform: rotate(-16deg);
    }
  }
  @keyframes sp-bend {
    0%,
    21.8%,
    84%,
    100% {
      transform: rotate(26deg);
    }
    23.2%,
    32.4% {
      transform: rotate(-26deg);
    }
    25%,
    31%,
    35%,
    46%,
    63% {
      transform: none;
    }
    49%,
    58% {
      transform: rotate(38deg);
    }
  }
  @keyframes sp-unbend {
    0%,
    21.8%,
    84%,
    100% {
      transform: rotate(-34deg);
    }
    23.2%,
    32.4% {
      transform: rotate(16deg);
    }
    25%,
    31%,
    35%,
    46%,
    63% {
      transform: none;
    }
    49%,
    58% {
      transform: rotate(-44deg);
    }
  }
</style>
