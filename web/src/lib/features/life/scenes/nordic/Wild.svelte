<script lang="ts">
  /** What lives in the fjord: a fishing boat on its way, gulls, and far out, once in a long while, a whale. */
  let { calm }: { /** No rain and no snow: the gulls are out. */ calm: boolean } = $props();
  const id = $props.id();
  /** Where the whale turns under water. */
  const ROLL = 46;
  const GULLS = [
    { x: 900, y: 236, scale: 0.8, seconds: 53, beat: 6.1, delay: 0 },
    { x: 1010, y: 210, scale: 0.55, seconds: 67, beat: 7.3, delay: -21 },
    { x: 590, y: 292, scale: 0.48, seconds: 59, beat: 5.3, delay: -40 },
  ];
</script>

<clipPath id="{id}-air"><rect x="560" y="290" width="260" height="60" /></clipPath>
<g clip-path="url(#{id}-air)">
  <g transform="translate(672 {350 + ROLL})">
    <g class="nw-whale">
      <!-- The back with its small fin, and the tail that goes down last -->
      <path d="M-45.700 -20.300A50 50 0 0 1 32 -38.300Q34 -32 21 -29A36 36 0 0 0 -33 -16Z" fill="var(--nw-back)" />
      <path d="M-13 -47Q-16 -51 -21.500 -52Q-17 -46 -21 -44Z" fill="var(--nw-back)" />
      <path d="M-6 -34L-2.200 -56Q-4 -64 -17.500 -67.500Q-9 -72.500 0 -66.500Q9 -72.500 17.500 -67.500Q4 -64 2.200 -56L8 -36Z" transform="rotate(-80)" fill="var(--nw-back)" />
    </g>
  </g>
  <g class="nw-blow" fill="var(--cap)"><path d="M689 349Q684 334 679 331Q685 325 691 330Q698 324 703 331Q695 335 693 349Z" opacity=".7" /></g>
</g>
<g class="nw-ring" stroke="var(--cap)" stroke-width="1.400" fill="none"><path d="M634 350.500H706M648 354H690" /></g>

<!-- The fishing boat -->
<g class="nw-boat">
  <path d="M-34 1.500L-150 7M-34 3L-120 12M-30 4L-84 13" stroke="var(--cap)" stroke-width="1.200" fill="none" opacity=".5" />
  <g class="nw-pitch">
    <path d="M-30 -9L-27 2H26Q34 -5 38 -15Q24 -9 6 -9Z" fill="var(--trim)" />
    <path d="M-28.500 -3.500L-27 2H26Q30 -1.500 33 -6Q20 -3 4 -3.500Z" fill="var(--red)" />
    <path d="M-20 -9V-24H-2L1 -9Z" fill="var(--trim)" /><path d="M-2 -24H-7L-5 -9H1Z" fill="var(--a1)" /><path d="M-22.500 -24.500H-.5V-27H-22.500Z" fill="var(--roof)" />
    <path d="M-17.500 -21.500H-12.500V-16.500H-17.500ZM-10.500 -21.500H-5.500V-16.500H-10.500Z" fill="var(--nw-lamp)" />
    <path d="M12 -9V-34M12 -31L27 -12M-14 -27V-37" stroke="var(--roof)" stroke-width="1.300" fill="none" />
    <circle cx="12" cy="-34.500" r="1.500" fill="#fff" />
  </g>
</g>

<g class="nw-gulls" opacity={calm ? 1 : 0}>{#each GULLS as { x, y, scale, seconds, beat, delay } (x)}
  <g transform="translate({x} {y}) scale({scale})">
    <g class="nw-glide" style:animation-duration="{seconds}s" style:animation-delay="{delay}s">
      <g style:--nw-beat="{beat}s">
        <!-- Seen from behind and a little above: long narrow wings with a bend, black at their tips -->
        {#each [-1, 1] as side (side)}
          <g transform="scale({side} 1)">
            <g class="nw-arm">
              <path d="M1 -1.800L10.500 -7L12.800 -5L2.200 1.600Z" fill="var(--nw-wing)" />
              <g class="nw-hand"><path d="M10.500 -7L20 -6.200L31 -1.600L20.500 -4L12.800 -5Z" fill="var(--nw-wing)" /><path d="M23.500 -4.800L31 -1.600L23 -3.400Z" fill="var(--roof)" /></g>
            </g>
          </g>
        {/each}
        <path d="M0 -4Q2.600 -3 2.300 .4Q1.900 3.400 1.200 5.600H-1.200Q-1.900 3.400 -2.300 .4Q-2.600 -3 0 -4Z" fill="var(--nw-body)" />
      </g>
    </g>
  </g>
{/each}</g>

<style>
  .nw-gulls {
    transition: opacity 1.4s;
  }
  .nw-boat {
    animation: nw-sail 170s linear -38s infinite;
  }
  .nw-pitch {
    animation: nw-pitch 3.7s ease-in-out infinite alternate;
  }
  .nw-whale {
    opacity: 0;
    animation: nw-roll 73s linear -61s infinite;
  }
  .nw-blow {
    opacity: 0;
    transform-origin: 691px 350px;
    animation: nw-blow 73s linear -61s infinite;
  }
  .nw-ring {
    opacity: 0;
    transform-origin: 670px 350px;
    animation: nw-ring 73s linear -61s infinite;
  }
  .nw-glide {
    animation: nw-glide 53s ease-in-out infinite;
  }
  .nw-arm {
    transform-origin: 1px -0.5px;
    animation: nw-arm var(--nw-beat) ease-in-out infinite;
  }
  .nw-hand {
    transform-origin: 11.5px -6px;
    animation: nw-hand var(--nw-beat) ease-in-out infinite;
  }
  :global([data-resting]) :is(.nw-boat, .nw-pitch, .nw-whale, .nw-blow, .nw-ring, .nw-glide, .nw-arm, .nw-hand) {
    animation-play-state: paused;
  }
  @keyframes nw-sail {
    from {
      transform: translate(280px, 366px) scale(0.72);
    }
    to {
      transform: translate(1560px, 372px) scale(0.86);
    }
  }
  @keyframes nw-pitch {
    from {
      transform: rotate(-1.1deg);
    }
    to {
      transform: translateY(-0.8px) rotate(1.3deg);
    }
  }
  /* It turns like a wheel, most of it under water. */
  @keyframes nw-roll {
    0%,
    20% {
      transform: rotate(-112deg);
      opacity: 1;
    }
    29% {
      transform: rotate(150deg);
      opacity: 1;
    }
    29.1%,
    100% {
      transform: rotate(150deg);
      opacity: 0;
    }
  }
  @keyframes nw-blow {
    0%,
    22% {
      transform: scale(0.4, 0);
      opacity: 0;
    }
    22.8% {
      transform: scale(0.9, 1);
      opacity: 0.9;
    }
    25%,
    100% {
      transform: translate(-7px, -3px) scale(1.7, 1.1);
      opacity: 0;
    }
  }
  @keyframes nw-ring {
    0%,
    21.5% {
      transform: scaleX(0.4);
      opacity: 0;
    }
    24% {
      opacity: 0.8;
    }
    33%,
    100% {
      transform: scaleX(1.5);
      opacity: 0;
    }
  }
  /* A wide loop: it leans into its turns. */
  @keyframes nw-glide {
    0%,
    100% {
      transform: translate(-60px, 24px) rotate(5deg);
    }
    17% {
      transform: translate(10px, -8px) rotate(-9deg);
    }
    36% {
      transform: translate(124px, -26px) rotate(-5deg);
    }
    52% {
      transform: translate(204px, 6px) rotate(14deg);
    }
    70% {
      transform: translate(118px, 26px) rotate(8deg);
    }
    86% {
      transform: translate(10px, 34px) rotate(-3deg);
    }
  }
  /* Three heavy beats, then a long glide on still wings; the hand follows the arm. */
  @keyframes nw-arm {
    0%,
    52%,
    100% {
      transform: rotate(4deg);
    }
    26% {
      transform: rotate(1deg);
    }
    57%,
    72%,
    87% {
      transform: rotate(-25deg);
    }
    65%,
    80%,
    95% {
      transform: rotate(24deg);
    }
  }
  @keyframes nw-hand {
    0%,
    52%,
    100% {
      transform: rotate(3deg);
    }
    26% {
      transform: rotate(-2deg);
    }
    55%,
    70%,
    85% {
      transform: rotate(26deg);
    }
    60%,
    75%,
    90% {
      transform: rotate(-12deg);
    }
    66%,
    81%,
    96% {
      transform: rotate(5deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .nw-boat,
    .nw-pitch,
    .nw-whale,
    .nw-blow,
    .nw-ring,
    .nw-glide,
    .nw-arm,
    .nw-hand {
      animation: none;
    }
    .nw-boat {
      transform: translate(566px, 368px) scale(0.76);
    }
  }
</style>
