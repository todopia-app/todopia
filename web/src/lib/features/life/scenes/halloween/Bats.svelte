<script lang="ts">
  /** A few bats out of the manor's roof. A wing folds as a real one does: the forearm swings from the shoulder, and on the
      way up the hand closes along the fifth finger, so that the skin between them never tears. */
  interface Bat {
    /** The middle of its hunting ground. */
    x: number;
    y: number;
    scale: number;
    /** Seconds to cross the ground, to rise and fall over it, and for one round of beats and glides. */
    across: number;
    rise: number;
    beats: number;
    way: "wide" | "near";
    isFar?: boolean;
  }
  const BATS: Bat[] = [
    { x: 1010, y: 150, scale: 0.74, across: 23, rise: 14.6, beats: 3.5, way: "wide" },
    { x: 930, y: 96, scale: 0.5, across: 31, rise: 11.8, beats: 3, way: "near" },
    { x: 1120, y: 120, scale: 0.3, across: 41, rise: 17, beats: 2.7, way: "wide", isFar: true },
    { x: 1070, y: 176, scale: 0.24, across: 37, rise: 13, beats: 2.8, way: "near", isFar: true },
  ];
  const SIDES = [1, -1];
</script>

{#each BATS as { x, y, scale, across, rise, beats, way, isFar }, i (i)}
  <g transform="translate({x} {y})" style:--beats="{beats}s" style:--late="{-i * 7.3 - 2}s">
    <g class={["bt-across", way]} style:animation-duration="{across}s">
      <g class={["bt-rise", way]} style:animation-duration="{rise}s">
        <g class="bt-bob" fill="var(--bat)" transform-origin="0 0">
          <g transform="scale({scale})">
            {#each SIDES as side (side)}
              <g transform="scale({side} 1)">
                <g class="bt-arm">
                  <path d="M1 -6Q8 -9 13 -5Q19 -14 24 -17L25 -20L26.500 -16.500L25 14Q19 6 12 8.500Q7 8 2 13Z" />
                  <g transform="translate(25 -16)">
                    <g class="bt-hand">
                      <path d="M-1 -1Q12 -5 24 -1Q34 3 41 13Q33 9 26 14Q20 19 19 27Q12 20 6 22Q1 24 -1 31Z" />
                      {#if !isFar}<path d="M0 0Q14 2 26 14M0 0Q10 10 19 26M-.3 1L-.7 29" fill="none" stroke="var(--bone)" stroke-width="1.100" stroke-linecap="round" />{/if}
                    </g>
                  </g>
                  {#if !isFar}<path d="M2 -4L13 -4L24.500 -16" fill="none" stroke="var(--bone)" stroke-width="1.300" stroke-linecap="round" stroke-linejoin="round" />{/if}
                </g>
              </g>
            {/each}
            <path d="M-5.500 -7Q-6.500 -13 -5.500 -19Q-2.500 -16.500 -1.600 -13.500H1.600Q2.500 -16.500 5.500 -19Q6.500 -13 5.500 -7Q7 2 3.500 10L4 15L1.500 12.500L0 15L-1.500 12.500L-4 15L-3.500 10Q-7 2 -5.500 -7Z" />
          </g>
        </g>
      </g>
    </g>
  </g>
{/each}

<style>
  .bt-across,
  .bt-rise {
    animation: bt-wide 23s ease-in-out var(--late) infinite;
  }
  .bt-across.near {
    animation-name: bt-near;
  }
  .bt-rise {
    animation-name: bt-swoop;
  }
  .bt-rise.near {
    animation-name: bt-climb;
  }
  .bt-arm {
    transform: skewY(-8deg);
    animation: bt-arm var(--beats) ease-in-out var(--late) infinite;
  }
  .bt-hand {
    animation: bt-hand var(--beats) ease-in-out var(--late) infinite;
  }
  .bt-bob {
    animation: bt-bob var(--beats) ease-in-out var(--late) infinite;
  }
  :global([data-resting]) :is(.bt-across, .bt-rise, .bt-arm, .bt-hand, .bt-bob) {
    animation-play-state: paused;
  }

  /* It leans into its turns: the turn is where it slows down on one side and hurries back. */
  @keyframes bt-wide {
    0%,
    100% {
      transform: translateX(-150px) rotate(0);
    }
    8% {
      transform: translateX(-128px) rotate(13deg);
    }
    34% {
      transform: translateX(66px) rotate(4deg);
    }
    46% {
      transform: translateX(128px) rotate(-3deg);
    }
    55% {
      transform: translateX(104px) rotate(-15deg);
    }
    76% {
      transform: translateX(-40px) rotate(-5deg);
    }
  }
  @keyframes bt-near {
    0%,
    100% {
      transform: translateX(96px) rotate(0);
    }
    12% {
      transform: translateX(62px) rotate(-14deg);
    }
    38% {
      transform: translateX(-88px) rotate(-2deg);
    }
    47% {
      transform: translateX(-70px) rotate(12deg);
    }
    63% {
      transform: translateX(14px) rotate(2deg);
    }
    74% {
      transform: translateX(-10px) rotate(-8deg);
    }
    86% {
      transform: translateX(48px) rotate(9deg);
    }
  }
  @keyframes bt-swoop {
    0%,
    100% {
      transform: translateY(-34px);
    }
    22% {
      transform: translateY(30px);
    }
    41% {
      transform: translateY(-8px);
    }
    58% {
      transform: translateY(44px);
    }
    80% {
      transform: translateY(-46px);
    }
  }
  @keyframes bt-climb {
    0%,
    100% {
      transform: translateY(22px);
    }
    31% {
      transform: translateY(-30px);
    }
    52% {
      transform: translateY(12px);
    }
    71% {
      transform: translateY(-16px);
    }
  }

  /* Six beats, a glide, four beats, a longer glide; a beat is a twentieth of the round. Top, bottom, folded on the way up. */
  @keyframes bt-arm {
    0%,
    5%,
    10%,
    15%,
    20%,
    25%,
    45%,
    50%,
    55%,
    60%,
    100% {
      transform: skewY(-34deg);
    }
    2%,
    7%,
    12%,
    17%,
    22%,
    27%,
    47%,
    52%,
    57%,
    62% {
      transform: skewY(27deg);
    }
    3.6%,
    8.6%,
    13.6%,
    18.6%,
    23.6%,
    48.6%,
    53.6%,
    58.6% {
      transform: skewY(-2deg) scaleX(0.8);
    }
    31%,
    66% {
      transform: skewY(-13deg);
    }
    41%,
    94% {
      transform: skewY(-7deg);
    }
  }
  @keyframes bt-hand {
    0%,
    5%,
    10%,
    15%,
    20%,
    25%,
    45%,
    50%,
    55%,
    60%,
    100% {
      transform: skewY(-8deg) scaleX(0.94);
    }
    1%,
    6%,
    11%,
    16%,
    21%,
    26%,
    46%,
    51%,
    56%,
    61% {
      transform: skewY(-24deg);
    }
    2%,
    7%,
    12%,
    17%,
    22%,
    27%,
    47%,
    52%,
    57%,
    62% {
      transform: skewY(8deg);
    }
    3.6%,
    8.6%,
    13.6%,
    18.6%,
    23.6%,
    48.6%,
    53.6%,
    58.6% {
      transform: skewY(48deg) scaleX(0.42);
    }
    31%,
    41%,
    66%,
    94% {
      transform: skewY(6deg);
    }
  }
  @keyframes bt-bob {
    0%,
    5%,
    10%,
    15%,
    20%,
    25%,
    45%,
    50%,
    55%,
    60%,
    100% {
      transform: translateY(2px);
    }
    2%,
    7%,
    12%,
    17%,
    22%,
    27%,
    47%,
    52%,
    57%,
    62% {
      transform: translateY(-3px);
    }
    43%,
    97% {
      transform: translateY(5px);
    }
  }
</style>
