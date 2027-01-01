<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { PUMPKINS } from "./faces";

  interface Props {
    type: FlowerId;
    color: string;
    /** How much of it is done, 0 to 1. */
    growth: number;
    /** Done: ripe, carved and lit from inside. */
    lit: boolean;
    /** Seconds before it comes up; it also sets its place in the flicker. */
    delay: number;
  }
  /** One habit: a small unripe pumpkin on its vine; once done a jack-o'-lantern whose fire has the habit's colour. */
  let { type, color, growth, lit, delay }: Props = $props();
  const id = $props.id();
  const { wide, tall, face } = $derived(PUMPKINS[type]);
</script>

<g class={["pumpkin", { lit }]} style:--g={0.42 + growth * 0.42} style:--d="{delay}s" style:--c={color}>
  <defs>
    <radialGradient id="{id}-halo">
      <stop stop-color={color} stop-opacity=".62" />
      <stop offset=".5" stop-color={color} stop-opacity=".2" />
      <stop offset="1" stop-color={color} stop-opacity="0" />
    </radialGradient>
    <radialGradient id="{id}-flame" gradientUnits="userSpaceOnUse" cx="0" cy="-19" r="29">
      <stop stop-color="#fffbe0" />
      <stop offset=".3" stop-color="color-mix(in srgb, {color}, #fff6d8 56%)" />
      <stop offset="1" stop-color="color-mix(in srgb, {color} 90%, #fff)" />
    </radialGradient>
    <linearGradient id="{id}-dusk" gradientUnits="userSpaceOnUse" y1="-58" y2="0">
      <stop stop-color="#12061c" stop-opacity="0" />
      <stop offset=".5" stop-color="#12061c" stop-opacity=".1" />
      <stop offset="1" stop-color="#12061c" stop-opacity=".6" />
    </linearGradient>
    <clipPath id="{id}-cut"><path d={face} /></clipPath>
  </defs>
  <g class="hp-grow">
    <g class="hp-aura around">
      <circle cy="-30" r="86" fill="url(#{id}-halo)" />
      <ellipse cy="5" rx="80" ry="13" fill="url(#{id}-halo)" />
    </g>
    <ellipse cy="1" rx={44 * wide} ry="6" fill="#07030e" opacity=".5" />
    <path class="hp-vine around" d="M36 1Q52 5 60 -2Q67 -9 60 -13Q54 -14 55 -8M-38 1Q-52 6 -64 1Q-72 -3 -70 -10" fill="none" />
    <path class="hp-leaf around" d="M-62 3Q-74 -2 -76 -14Q-67 -15 -63 -20Q-58 -14 -50 -15Q-50 -4 -62 3Z" />
    <g transform="scale({wide} {tall})">
      <path class="hp-back" d="M-18 -50Q-9 -57 0 -53Q9 -57 18 -50Q14 -44 0 -44Q-14 -44 -18 -50Z" />
      <path class="hp-side" d="M-22 -49C-36 -51 -43 -38 -42 -25C-41 -10 -33 -1 -22 -1ZM22 -49C36 -51 43 -38 42 -25C41 -10 33 -1 22 -1Z" />
      <path class="hp-flank" d="M-10 -52C-25 -56 -34 -42 -33 -25C-32 -8 -24 0 -10 0ZM10 -52C25 -56 34 -42 33 -25C32 -8 24 0 10 0Z" />
      <path class="hp-rib" d="M-4 -52C-16 -56 -21 -42 -20.500 -25C-20 -8 -14 1 -4 1ZM4 -52C16 -56 21 -42 20.500 -25C20 -8 14 1 4 1Z" />
      <path class="hp-belly" d="M0 -52C-9 -54 -10.500 -40 -10.500 -26C-10.500 -9 -8 1.500 0 1.500C8 1.500 10.500 -9 10.500 -26C10.500 -40 9 -54 0 -52Z" />
      <path d="M-22 -49C-36 -51 -43 -38 -42 -25C-41 -8 -32 0 -18 0Q-8 2 0 1.500Q8 2 18 0C32 0 41 -8 42 -25C43 -38 36 -51 22 -49Q12 -56 0 -52Q-12 -56 -22 -49Z" fill="url(#{id}-dusk)" />
      <path d="M24 -47Q33 -45 36.500 -34M12.500 -50Q18 -49 21 -42M-1.500 -49Q1.500 -50 4 -45" fill="none" class="hp-shine" />
      <g class="hp-face">
        <path d={face} fill="#2c0b0a" stroke="#2c0b0a" stroke-width="3.200" stroke-linejoin="round" />
        <!-- The thick flesh of the cut catches the fire: it shows on the side away from the middle -->
        <path d={face} fill="color-mix(in srgb, {color}, #b8420f 48%)" />
        <g clip-path="url(#{id}-cut)"><path class="hp-flame" d={face} fill="url(#{id}-flame)" transform="translate(0 2.200) scale(.95 .97)" /></g>
      </g>
      <path class="hp-snow" d="M-28 -46Q-15 -58 0 -54Q15 -58 28 -46Q22 -40 15 -45Q8 -39 0 -44Q-8 -39 -15 -44Q-22 -39 -28 -46Z" />
      <path d="M-6 -50Q-3 -54 -4 -61Q-6 -68 -13 -71L-8 -76Q3 -71 4 -61Q4 -54 8 -50Q0 -46 -6 -50Z" class="hp-stalk" />
      <path d="M1 -51Q1.500 -62 -7 -71" fill="none" class="hp-shine" opacity=".6" />
    </g>
  </g>
</g>

<style>
  /* While it snows outside (--hw-snow). */
  .hp-snow {
    fill: color-mix(in srgb, #fff, #6f6a98 calc(8% + var(--n) * 46%));
    opacity: var(--hw-snow, 0);
  }
  .pumpkin {
    --shade: calc(14% + var(--n) * 22%);
    animation: pp-sprout 0.7s var(--ease-out, ease-out) var(--d) backwards;
  }
  .hp-grow {
    transform: scale(var(--g));
    transition: transform 0.38s cubic-bezier(0.2, 0.9, 0.3, 1);
  }
  .hp-back,
  .hp-side,
  .hp-flank,
  .hp-rib,
  .hp-belly {
    transition: fill 0.32s ease-out;
  }
  .hp-back,
  .hp-side {
    fill: color-mix(in srgb, #4d5f34, #12091f var(--shade));
  }
  .hp-flank {
    fill: color-mix(in srgb, #647a40, #12091f var(--shade));
  }
  .hp-rib {
    fill: color-mix(in srgb, #7a9049, #12091f var(--shade));
  }
  .hp-belly {
    fill: color-mix(in srgb, #8ea455, #12091f var(--shade));
  }
  .lit :is(.hp-back, .hp-side) {
    fill: color-mix(in srgb, #a63c12, #2b0a1c var(--shade));
  }
  .lit .hp-flank {
    fill: color-mix(in srgb, #c85317, #3a0f1e var(--shade));
  }
  .lit .hp-rib {
    fill: color-mix(in srgb, #dd661c, #3f1220 var(--shade));
  }
  .lit .hp-belly {
    fill: color-mix(in srgb, #ee7a26, #47151f var(--shade));
  }
  .hp-vine {
    stroke: color-mix(in srgb, #5f7a3c, #12091f var(--shade));
    stroke-width: 3;
    stroke-linecap: round;
  }
  .hp-leaf {
    fill: color-mix(in srgb, #5f7a3c, #12091f var(--shade));
  }
  .hp-stalk {
    fill: color-mix(in srgb, #6c7040, #12091f var(--shade));
  }
  .hp-shine {
    stroke: #ffeccb;
    stroke-width: 1.8;
    stroke-linecap: round;
    opacity: 0.34;
  }
  .hp-aura,
  .hp-face {
    opacity: 0;
    transition: opacity 0.3s ease-out;
  }
  .lit .hp-aura {
    opacity: calc(0.4 + var(--n) * 0.6);
  }
  .lit .hp-face {
    opacity: 1;
    transition: opacity 0.3s ease-out 0.08s;
  }
  .hp-flame {
    animation: hp-flicker 3.1s linear calc(var(--d) * -5) infinite;
  }
  :global(.spot:hover) .hp-grow {
    transform: scale(calc(var(--g) * 1.05));
  }
  :global([data-resting]) .hp-flame {
    animation-play-state: paused;
  }
  @keyframes hp-flicker {
    0%,
    34%,
    100% {
      opacity: 1;
    }
    38% {
      opacity: 0.72;
    }
    42%,
    58% {
      opacity: 0.94;
    }
    63% {
      opacity: 0.8;
    }
    69% {
      opacity: 1;
    }
    84% {
      opacity: 0.86;
    }
  }
</style>
