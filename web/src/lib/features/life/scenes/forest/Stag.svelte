<script lang="ts">
  import { limb } from "../limb";

  /** A stag at the edge of the light: he grazes, lifts his head, listens, and grazes again. He stands on 0,0 and looks to
      the right; the light is behind him, so that only his edge has it. */
  const LEGS = {
    near: [limb([19, -46, 15], [20.5, -34, 8], [21, -21, 5.4], [20.4, -10, 3.4], [21, -4, 4], [22.6, 0, 4.6]), limb([-23, -50, 24], [-19, -38, 14], [-26, -24, 6.6], [-25.4, -12, 3.8], [-25, -4, 4.2], [-23.4, 0, 4.6])].join(""),
    far: [limb([13, -44, 12], [13.5, -32, 7], [12, -20, 5], [12.4, -9, 3.2], [12, -3.5, 3.8], [13.6, -0.5, 4.4]), limb([-16, -46, 18], [-12, -36, 11], [-18.5, -23, 5.8], [-16.6, -11, 3.6], [-16.8, -4, 4], [-15.2, -0.5, 4.4])].join(""),
  };
  const antler = (lean: number) =>
    [
      limb([39, -97, 3.6], [32 + lean, -110, 3.2], [28 + lean, -124, 2.8], [34 + lean, -138, 2.2], [40 + lean, -147, 0.5]),
      limb([37.500, -99.500, 2.8], [45 + lean * 0.4, -105, 2], [52 + lean * 0.4, -114, 0.5]),
      limb([31 + lean, -112, 2.6], [40 + lean, -117, 1.9], [46 + lean, -126, 0.5]),
      limb([29.500 + lean, -128, 2.6], [24 + lean, -137, 1.8], [25 + lean, -148, 0.5]),
      limb([33 + lean, -137, 2], [32 + lean, -145, 1.4], [34 + lean, -153, 0.4]),
    ].join("");
  const ANTLERS = { near: antler(0), far: antler(-9) };
</script>

<g class="st">
  <path d={LEGS.far} fill="var(--st-far)" />
  <g class="st-neck">
    <path d={ANTLERS.far} fill="var(--st-far)" />
    <path d="M34 -93C26 -98 20 -97 17.500 -94C21 -89 28 -87 35 -89Z" fill="var(--st-far)" />
    <path d="M8 -62C18 -68 24 -80 31 -92C35 -98 43 -98 47 -93L61 -83.500C64 -81 63 -77.500 59.500 -77.500L49 -78C45 -76 43 -72 42.500 -67C42 -58 38 -48 29 -40C20 -36 10 -44 8 -62Z" fill="var(--st)" />
    <path d="M42.500 -67C42 -58 38 -48 29 -40Q32 -52 30 -58Q35 -60 36 -66Q40 -66 42.500 -67Z" fill="var(--st-far)" opacity=".6" />
    <path d={ANTLERS.near} fill="var(--st-horn)" />
    <path class="st-ear" d="M36 -95C29 -103 22 -103 19 -100.500C22 -94 29 -90 36 -91Z" fill="var(--st)" />
    <path d="M47.500 -88.500h0" stroke="#0d0a08" stroke-width="2.600" stroke-linecap="round" />
    <path d="M60 -83.500Q63.500 -82 62.500 -79" stroke="#0d0a08" stroke-width="2.200" stroke-linecap="round" fill="none" />
    <path d="M10 -65C19 -70 25 -82 31.500 -92.500M37 -97Q43 -98 47 -93L59 -85" fill="none" stroke="var(--st-rim)" stroke-width="1.500" stroke-linecap="round" />
  </g>
  <path d="M-34 -54C-34 -64 -26 -67 -16 -65C-6 -63 4 -62.500 11 -65.500C18 -68.500 27 -62 31 -54C33 -47 30 -39 22 -36.500C12 -33 0 -34 -9 -37C-14 -38 -18 -36 -24 -38C-31 -41 -34.500 -47 -34 -54Z" fill="var(--st)" />
  <path d="M-9 -37C0 -34 12 -33 22 -36.500Q26 -38 28.500 -41Q18 -39 8 -40T-9 -37Z" fill="var(--st-far)" opacity=".7" />
  <path d="M-33 -58C-38 -58 -38.500 -51 -36.500 -47Q-32 -46 -32.500 -54Z" fill="var(--st-pale)" />
  <path d={LEGS.near} fill="var(--st)" />
  <path d="M-34 -55C-34 -64 -26 -67 -16 -65C-6 -63 4 -62.500 11 -65.500" fill="none" stroke="var(--st-rim)" stroke-width="1.500" stroke-linecap="round" />
</g>

<style>
  .st {
    --st: color-mix(in srgb, #8d5a36, var(--t2) calc(26% + var(--n) * 46%));
    --st-far: color-mix(in srgb, #5e3c26, var(--t2) calc(34% + var(--n) * 46%));
    --st-pale: color-mix(in srgb, #e9d8b6, var(--t2) calc(18% + var(--n) * 50%));
    --st-horn: color-mix(in srgb, #b89a6c, var(--t2) calc(18% + var(--n) * 44%));
    --st-rim: color-mix(in srgb, var(--gap), transparent 28%);
  }
  .st-neck {
    transform-origin: 17px -54px;
    animation: st-graze 41s cubic-bezier(0.45, 0, 0.3, 1) infinite;
  }
  .st-ear {
    transform-origin: 36px -93px;
    animation: st-ear 7.7s ease-in-out infinite;
  }
  :global([data-resting]) :is(.st-neck, .st-ear) {
    animation-play-state: paused;
  }
  @keyframes st-graze {
    0%,
    34%,
    100% {
      transform: none;
    }
    12%,
    15% {
      transform: rotate(-5deg);
    }
    42%,
    55% {
      transform: rotate(98deg);
    }
    48% {
      transform: rotate(94deg);
    }
    61%,
    64% {
      transform: rotate(38deg);
    }
    70%,
    86% {
      transform: rotate(97deg);
    }
    78% {
      transform: rotate(101deg);
    }
    94% {
      transform: rotate(-3deg);
    }
  }
  @keyframes st-ear {
    0%,
    62%,
    70%,
    78%,
    100% {
      transform: none;
    }
    66%,
    74% {
      transform: rotate(-20deg);
    }
  }
</style>
