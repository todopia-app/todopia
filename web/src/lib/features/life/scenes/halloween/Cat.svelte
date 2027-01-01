<script lang="ts">
  import { limb } from "../limb";

  /** The cat of the manor on the graveyard's wall. Two rigs of the same bones take turns: one walks and never stops, the
      other stands, sits and looks. They change places in the middle of a step, where both stand alike. */
  interface Leg {
    isFore: boolean;
    isFar: boolean;
    /** Where in the step this leg is when a walk begins, in seconds: hind, fore, hind, fore. */
    late: number;
    /** Upper and lower bone at that moment, and when it stands. */
    step: readonly [number, number];
    stand: readonly [number, number];
  }
  let { glow }: { glow: string } = $props();

  const STEP = 1.2;
  const LEGS: Leg[] = [
    { isFore: false, isFar: true, late: 0, step: [-38.4, 46.2], stand: [-24.6, 52.4] },
    { isFore: true, isFar: true, late: -STEP / 4, step: [4.7, -23.3], stand: [4.9, -23.5] },
    { isFore: false, isFar: false, late: -STEP / 2, step: [1.5, 34.6], stand: [-12.2, 46.4] },
    { isFore: true, isFar: false, late: (-STEP * 3) / 4, step: [44.7, -71.6], stand: [16, -26.5] },
  ];
  /** How the bones lie when it sits: the forelegs straight, the hind ones folded under it. */
  const SITS = { fore: [0, 0], hind: [-116, 106.7] } as const;
  const angles = ({ isFore, step, stand }: Leg, bone: 0 | 1) => `--step:${step[bone]}deg;--stand:${stand[bone]}deg;--sit:${SITS[isFore ? "fore" : "hind"][bone]}deg`;

  const TAIL = [limb([0, 0, 5.6], [-7, 1, 5], [-14, 1.5, 4.6]), limb([1, 0, 4.7], [-6, 0.5, 4.4], [-12, -1, 4]), limb([1, 0, 4.1], [-6, -1.5, 3.8], [-11, -6, 3.2], [-13, -11, 1.6])];
</script>

{#snippet leg(bones: Leg)}
  {@const { isFore, isFar, late } = bones}
  <g transform={isFore ? "translate(14 -21)" : "translate(-17 -21.500)"} fill={isFar ? "var(--cat-far)" : "var(--cat)"}>
    <g class={isFore ? "ct-prop" : "ct-sink"}>
      <g class={["ct-bone", isFore ? "ct-arm" : "ct-hip"]} style="{angles(bones, 0)};--late:{late}s">
        {#if isFore}<path d="M-5 -5Q-5.500 4 -2.900 11.500H2.700Q5.500 4 4.500 -5Z" />{:else}<path d="M-7.500 -4Q-8 6 -3 12.500H2.800Q8 6 7 -4Z" />{/if}
        <g transform="translate(0 {isFore ? 10.8 : 11})">
          <g class={["ct-bone", isFore ? "ct-elbow" : "ct-shank"]} style="{angles(bones, 1)};--late:{late}s">
            {#if isFore}<path d="M-2.700 -1.200L-1.700 8.600Q-1.900 11.200 0 11.200H4.200Q5 9.200 2.200 8.200L2.500 -1.200Z" />{:else}<path d="M-3 -1.500Q-4.500 4 -5.300 7L-2.600 12.200Q-2 13.400 -.6 12.800L3.200 10.800Q3.200 8.600 .4 9L-1.400 6.600Q1.500 3 2.900 -1.500Z" />{/if}
          </g>
        </g>
      </g>
    </g>
  </g>
{/snippet}

{#snippet cat()}
  {@render leg(LEGS[0]!)}
  <g class="ct-body">
    {@render leg(LEGS[1]!)}
    <g transform="translate(-23 -25)">
      <g class="ct-tail">
        <path d={TAIL[0]} />
        <g transform="translate(-13.500 1.500)">
          <g class="ct-tail2">
            <path d={TAIL[1]} />
            <g transform="translate(-11.500 -1)"><g class="ct-tip"><path d={TAIL[2]} /></g></g>
          </g>
        </g>
      </g>
    </g>
    <!-- Rump, sagging belly, shoulder blades, chest and neck -->
    <path d="M-26 -25Q-25 -31 -17 -31.500Q-8 -31 0 -29Q7 -29 12 -32Q17 -33.500 21 -36L29 -30Q26 -24 22 -18Q19 -13 13 -13.500Q4 -14 -4 -15.500Q-10 -16 -14 -12Q-22 -11 -25 -17Q-27 -21 -26 -25Z" />
    <path d="M-24.500 -29Q-20 -31.500 -14 -31.200Q-6 -30.500 0 -29Q7 -29 12 -32L20 -35.500" class="ct-rim" />
    {@render leg(LEGS[3]!)}
    <g transform="translate(24 -32)">
      <g class="ct-head">
        <g class="ct-aside">
          <path d="M-4 2Q-6 -7 -2 -11L-1.500 -18.500L3.600 -13.500Q8.500 -13 10.200 -9.500Q13 -7.500 13.400 -5.200Q13.200 -2.600 10.400 -2.200Q9 1.500 4 3.500L0 6Z" />
          <path d="M6.400 -8.700L8.800 -7.900" stroke="var(--eye)" stroke-width="1.500" stroke-linecap="round" />
        </g>
        <g class="ct-facing">
          <g transform="translate(.8 -1) scale(.86)">
          <path d="M-4.600 -9L-5 -19L.8 -14Q4.700 -15 8.600 -14L14.400 -19L14 -9Q16 -5 13.600 -1Q10 3.500 4.700 4Q-.6 3.500 -4.200 -1Q-6.600 -5 -4.600 -9Z" />
          <circle cx="0" cy="-6.500" r="6.500" fill="url(#{glow})" opacity=".8" /><circle cx="9.400" cy="-6.500" r="6.500" fill="url(#{glow})" opacity=".8" />
          <g class="ct-eyes">
            <path d="M-2.600 -7.400Q0 -9.600 2.800 -5.200Q-.8 -4.200 -2.600 -7.400ZM12 -7.400Q9.400 -9.600 6.600 -5.200Q10.200 -4.200 12 -7.400Z" fill="var(--eye)" />
            <path d="M.4 -8V-5.200M9 -8V-5.200" stroke="#0a0610" stroke-width="1.100" stroke-linecap="round" />
          </g>
          </g>
        </g>
      </g>
    </g>
  </g>
  {@render leg(LEGS[2]!)}
{/snippet}

<g transform="translate(486 352) scale(1.14)" fill="var(--cat)" style:--stride="{STEP}s">
  <g class="ct-way">
    <g class="ct-turn">
      <g class="ct-still">{@render cat()}</g>
      <g class="ct-walks"><g class="ct-roll">{@render cat()}</g></g>
    </g>
  </g>
</g>

<style>
  .ct-rim {
    fill: none;
    stroke: var(--rim);
    stroke-width: 0.8;
    stroke-linecap: round;
    opacity: 0.42;
  }
  .ct-facing,
  .ct-walks {
    opacity: 0;
  }
  .ct-tail {
    transform: rotate(-16deg);
  }
  .ct-tail2 {
    transform: rotate(-14deg);
  }

  /* One round of the wall takes a minute: fifty steps of the rig that walks. */
  .ct-way {
    animation: ct-way 60s linear infinite;
  }
  .ct-turn {
    animation: ct-turn 60s ease-in-out infinite;
  }
  .ct-still {
    animation: ct-away 60s step-end infinite;

    .ct-bone {
      transform: rotate(var(--stand));
      animation: ct-pose 60s ease-in-out infinite;
    }
    .ct-prop {
      animation: ct-prop 60s ease-in-out infinite;
    }
    .ct-sink {
      animation: ct-sink 60s ease-in-out infinite;
    }
    .ct-body {
      transform-origin: -17px -21.5px;
      animation: ct-sit 60s ease-in-out infinite;
    }
    .ct-tail {
      animation: ct-lay 60s ease-in-out infinite;
    }
    .ct-tail2 {
      animation: ct-hang 60s ease-in-out infinite;
    }
    .ct-head {
      animation: ct-level 60s ease-in-out infinite;
    }
    .ct-aside {
      animation: ct-aside 60s linear infinite;
    }
    .ct-facing {
      animation: ct-facing 60s linear infinite;
    }
  }
  .ct-eyes {
    transform-origin: 4.7px -7px;
    animation: ct-blink 7.3s linear infinite;
  }
  .ct-tip {
    animation: ct-flick 5.7s ease-in-out infinite;
  }
  .ct-walks {
    animation: ct-here 60s step-end infinite;

    .ct-bone {
      animation: ct-hip var(--stride) linear var(--late) infinite;
    }
    .ct-shank {
      animation-name: ct-shank;
    }
    .ct-arm {
      animation-name: ct-arm;
    }
    .ct-elbow {
      animation-name: ct-elbow;
    }
    .ct-roll {
      animation: ct-roll calc(var(--stride) / 2) ease-in-out infinite alternate;
    }
    .ct-head {
      animation: ct-nod calc(var(--stride) / 2) ease-in-out infinite alternate;
    }
    .ct-tail {
      animation: ct-balance var(--stride) ease-in-out infinite alternate;
    }
  }
  :global([data-resting]) :is(.ct-way, .ct-turn, .ct-still, .ct-walks, .ct-bone, .ct-prop, .ct-sink, .ct-body, .ct-tail, .ct-tail2, .ct-tip, .ct-head, .ct-aside, .ct-facing, .ct-eyes, .ct-roll) {
    animation-play-state: paused;
  }

  @keyframes ct-hip {
    0%,
    100% {
      transform: rotate(-38.4deg);
    }
    10% {
      transform: rotate(-34.5deg);
    }
    20% {
      transform: rotate(-28.5deg);
    }
    30% {
      transform: rotate(-20.5deg);
    }
    40% {
      transform: rotate(-10.8deg);
    }
    50% {
      transform: rotate(1.5deg);
    }
    60% {
      transform: rotate(21.9deg);
    }
    70% {
      transform: rotate(-5.5deg);
    }
    80% {
      transform: rotate(-35.2deg);
    }
    90% {
      transform: rotate(-50.6deg);
    }
  }
  @keyframes ct-shank {
    0%,
    100% {
      transform: rotate(46.2deg);
    }
    10% {
      transform: rotate(51.4deg);
    }
    20% {
      transform: rotate(53.0deg);
    }
    30% {
      transform: rotate(51.1deg);
    }
    40% {
      transform: rotate(45.4deg);
    }
    50% {
      transform: rotate(34.6deg);
    }
    60% {
      transform: rotate(7.8deg);
    }
    70% {
      transform: rotate(57.7deg);
    }
    80% {
      transform: rotate(85.4deg);
    }
    90% {
      transform: rotate(79.1deg);
    }
  }
  @keyframes ct-arm {
    0%,
    100% {
      transform: rotate(-21.6deg);
    }
    10% {
      transform: rotate(-15.4deg);
    }
    20% {
      transform: rotate(-1.7deg);
    }
    30% {
      transform: rotate(9.7deg);
    }
    40% {
      transform: rotate(16.7deg);
    }
    50% {
      transform: rotate(19.1deg);
    }
    60% {
      transform: rotate(19.0deg);
    }
    70% {
      transform: rotate(43.4deg);
    }
    80% {
      transform: rotate(37.6deg);
    }
    90% {
      transform: rotate(9.1deg);
    }
  }
  @keyframes ct-elbow {
    0%,
    100% {
      transform: rotate(-3.5deg);
    }
    10% {
      transform: rotate(-3.5deg);
    }
    20% {
      transform: rotate(-17.4deg);
    }
    30% {
      transform: rotate(-26.2deg);
    }
    40% {
      transform: rotate(-26.1deg);
    }
    50% {
      transform: rotate(-16.9deg);
    }
    60% {
      transform: rotate(-3.5deg);
    }
    70% {
      transform: rotate(-55.2deg);
    }
    80% {
      transform: rotate(-77.7deg);
    }
    90% {
      transform: rotate(-57.0deg);
    }
  }
  @keyframes ct-roll {
    from {
      transform: translateY(0.3px) rotate(-0.9deg);
    }
    to {
      transform: translateY(-0.5px) rotate(0.9deg);
    }
  }
  @keyframes ct-nod {
    from {
      transform: translate(0.6px, 0.4px) rotate(3deg);
    }
    to {
      transform: translate(-0.4px, -0.3px) rotate(1deg);
    }
  }
  @keyframes ct-balance {
    from {
      transform: rotate(-20deg);
    }
    to {
      transform: rotate(-10deg);
    }
  }
  @keyframes ct-way {
    0%,
    20%,
    74%,
    100% {
      transform: none;
    }
    30%,
    64% {
      transform: translateX(130px);
    }
  }
  @keyframes ct-turn {
    0%,
    61.6%,
    77.6%,
    100% {
      transform: none;
    }
    61.95%,
    77.21% {
      transform: scaleX(0.34);
    }
    61.96%,
    77.2% {
      transform: scaleX(-0.34);
    }
    62.4%,
    76.8% {
      transform: scaleX(-1);
    }
  }
  @keyframes ct-away {
    0%,
    30%,
    74% {
      opacity: 1;
    }
    20%,
    64% {
      opacity: 0;
    }
  }
  @keyframes ct-here {
    0%,
    30%,
    74% {
      opacity: 0;
    }
    20%,
    64% {
      opacity: 1;
    }
  }
  @keyframes ct-pose {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: rotate(var(--sit));
    }
    18.5%,
    19.6%,
    31%,
    42%,
    60%,
    63.6%,
    75%,
    82% {
      transform: rotate(var(--stand));
    }
    20%,
    30%,
    64%,
    74% {
      transform: rotate(var(--step));
    }
  }
  @keyframes ct-sit {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: translateY(13.5px) rotate(-43deg);
    }
    18.5%,
    42%,
    60%,
    82% {
      transform: none;
    }
  }
  @keyframes ct-prop {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: rotate(43deg) scaleY(1.3);
    }
    18.5%,
    42%,
    60%,
    82% {
      transform: none;
    }
  }
  @keyframes ct-sink {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: translate(1px, 13.5px) scale(1.25, 1);
    }
    18.5%,
    42%,
    60%,
    82% {
      transform: none;
    }
  }
  @keyframes ct-level {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: rotate(43deg);
    }
    18.5%,
    42%,
    60%,
    82% {
      transform: none;
    }
  }
  @keyframes ct-lay {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: rotate(18deg);
    }
    18.5%,
    42%,
    60%,
    82% {
      transform: rotate(-16deg);
    }
  }
  @keyframes ct-hang {
    0%,
    15.5%,
    45.5%,
    57%,
    85%,
    100% {
      transform: rotate(-52deg);
    }
    18.5%,
    42%,
    60%,
    82% {
      transform: rotate(-14deg);
    }
  }
  @keyframes ct-facing {
    0%,
    4.1%,
    12.9%,
    33%,
    41.8%,
    89%,
    96.4%,
    100% {
      opacity: 0;
    }
    4.5%,
    12.5%,
    33.4%,
    41.4%,
    89.4%,
    96% {
      opacity: 1;
    }
  }
  @keyframes ct-aside {
    0%,
    4.1%,
    12.9%,
    33%,
    41.8%,
    89%,
    96.4%,
    100% {
      opacity: 1;
    }
    4.5%,
    12.5%,
    33.4%,
    41.4%,
    89.4%,
    96% {
      opacity: 0;
    }
  }
  @keyframes ct-blink {
    0%,
    88%,
    92.6%,
    100% {
      transform: none;
    }
    90%,
    90.6% {
      transform: scaleY(0.06);
    }
  }
  @keyframes ct-flick {
    0%,
    46%,
    100% {
      transform: rotate(-8deg);
    }
    55% {
      transform: rotate(-34deg);
    }
    63% {
      transform: rotate(16deg);
    }
    72% {
      transform: rotate(-22deg);
    }
  }
</style>
