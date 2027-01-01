<script lang="ts">
  import { seeded } from "../../../../life/domain/misc";
  import { limb } from "../limb";

  // The oldest tree of the wood. A tawny owl sleeps in its hollow by day and looks out at night; the brackets on its bark
  // are foxfire and shine when it is dark. Its foot stands on 0,0; the light comes from the left.
  let { night }: { night: number } = $props();
  const id = $props.id();

  const LIMBS = [
    limb([-50, -330, 54], [-104, -352, 34], [-160, -346, 25], [-206, -362, 17], [-252, -356, 10], [-296, -372, 5], [-318, -368, 1]),
    limb([-150, -346, 14], [-176, -322, 9], [-206, -312, 6], [-228, -296, 3], [-240, -298, 0.6]),
    limb([-232, -360, 8], [-246, -336, 5], [-270, -326, 3], [-280, -312, 0.6]),
    limb([60, -330, 46], [120, -362, 34], [190, -378, 24], [250, -400, 14]),
  ].join("");
  const random = seeded(23);
  /** Deep furrows that follow the trunk down into the roots. */
  const FURROWS = Array.from({ length: 26 }, (_, i) => {
    const across = -0.9 + (i / 25) * 1.8 + (random() - 0.5) * 0.05;
    const at = (y: number) => across * (62 + ((y + 200) / 200) ** 2 * 9 + Math.max(0, y + 70) * 0.42) + 3;
    const from = -400 + random() * 250;
    const to = Math.min(-8, from + 90 + random() * 190);
    const step = (to - from) / 3;
    const wobble = () => (random() - 0.5) * 6;
    return `M${at(from).toFixed(1)} ${from.toFixed(1)}C${(at(from + step) + wobble()).toFixed(1)} ${(from + step).toFixed(1)} ${(at(from + 2 * step) + wobble()).toFixed(1)} ${(from + 2 * step).toFixed(1)} ${at(to).toFixed(1)} ${to.toFixed(1)}`;
  }).join("");
  const BRACKETS = [
    { x: -60, y: -132, r: 22 },
    { x: -58, y: -108, r: 15 },
    { x: -68, y: -90, r: 19 },
    { x: -54, y: -156, r: 12 },
  ];
</script>

<defs>
  <linearGradient id="{id}-bark" gradientUnits="userSpaceOnUse" x1="-92" x2="104"><stop stop-color="color-mix(in srgb, var(--rim) 46%, var(--bark))" /><stop offset=".16" stop-color="color-mix(in srgb, var(--rim) 16%, var(--bark))" /><stop offset=".42" stop-color="var(--bark)" /><stop offset="1" stop-color="var(--t3)" /></linearGradient>
  <radialGradient id="{id}-fire"><stop stop-color="#8ff0c0" stop-opacity=".5" /><stop offset="1" stop-color="#8ff0c0" stop-opacity="0" /></radialGradient>
  <linearGradient id="{id}-bracket" x2="0" y2="1"><stop stop-color="color-mix(in srgb, #c9a878, var(--t2) calc(20% + var(--n) * 50%))" /><stop offset="1" stop-color="color-mix(in srgb, #7a5a3c, var(--t2) calc(20% + var(--n) * 50%))" /></linearGradient>
</defs>
<path class="fo-white" d={LIMBS} transform="translate(0 -5)" />
<path d={LIMBS} fill="var(--bark)" />
<path d="M-104 -368Q-150 -362 -204 -371M-216 -369Q-250 -362 -292 -375" fill="none" stroke="var(--rim)" stroke-width="2" stroke-linecap="round" opacity=".4" />
<!-- Trunk, and roots that grip the ground -->
<path
  d="M-196 14C-160 6 -138 2 -118 -14C-94 -34 -80 -74 -70 -122C-60 -176 -64 -240 -72 -290C-80 -340 -104 -380 -124 -430H120C96 -378 76 -330 72 -278C68 -214 72 -150 84 -98C94 -52 116 -20 148 -4C172 6 200 8 236 18C196 24 150 20 118 12C104 22 72 26 44 16C24 26 -8 26 -30 14C-52 28 -86 26 -104 14C-130 24 -164 22 -196 14Z"
  fill="url(#{id}-bark)"
/>
<path d={FURROWS} fill="none" stroke="var(--t3)" stroke-width="2.2" stroke-linecap="round" opacity=".5" />
<path d="M-112 -10C-92 -30 -78 -66 -68 -112M-60 10C-52 -18 -46 -44 -44 -70M40 12C38 -14 42 -40 46 -60M112 6C96 -14 84 -40 76 -72" fill="none" stroke="var(--t3)" stroke-width="5" stroke-linecap="round" opacity=".5" />
<!-- Moss where the light comes from -->
<path d="M-196 14C-160 6 -138 2 -118 -14C-104 -26 -94 -44 -86 -66Q-80 -58 -82 -46Q-74 -42 -80 -30Q-72 -22 -86 -14Q-84 -4 -104 0Q-110 10 -130 8Q-150 18 -196 14ZM-71 -290Q-62 -276 -66 -262Q-56 -250 -62 -232Q-54 -218 -62 -200Q-58 -186 -66 -176Q-61 -236 -71 -290ZM84 -98C94 -52 116 -20 148 -4Q128 -2 116 -12Q100 -14 98 -32Q86 -44 90 -60Q82 -76 84 -98Z" fill="var(--g2)" />
<path d="M-180 11Q-140 4 -114 -16M-84 -56Q-88 -40 -100 -26" fill="none" stroke="var(--g1)" stroke-width="2.4" stroke-linecap="round" opacity=".6" />

<!-- The hollow, and who lives there -->
<path d="M6 -318C28 -318 40 -288 38 -254C36 -226 24 -208 8 -208C-10 -208 -22 -228 -23 -256C-24 -290 -14 -318 6 -318Z" fill="color-mix(in srgb, var(--bark), var(--rim) 14%)" />
<path d="M7 -309C24 -308 32 -284 30 -254C28 -230 20 -217 8 -217C-6 -217 -14 -232 -15 -256C-16 -284 -8 -310 7 -309Z" fill="color-mix(in srgb, var(--t3), #000 45%)" />
<g transform="translate(8 -218)" style:--owl="color-mix(in srgb, #8a6a48, var(--t3) calc(12% + var(--n) * 38%))" style:--down="color-mix(in srgb, #dcc7a0, var(--t3) calc(12% + var(--n) * 34%))">
  <path d="M-19 0C-23 -18 -21 -36 -18 -44C-16 -58 -8 -64 0 -64S16 -58 18 -44C21 -36 23 -18 19 0Q0 6 -19 0Z" fill="var(--owl)" />
  <path d="M-11 1C-14 -14 -11 -28 0 -32C11 -28 14 -14 11 1Q0 4 -11 1Z" fill="var(--down)" />
  <path d="M-6 -23v6M0 -26v7M6 -23v6M-8 -13v6M-3 -15v7M3 -15v7M8 -13v6M-5 -4v4M1 -5v5M6 -4v4" stroke="var(--owl)" stroke-width="1.7" stroke-linecap="round" />
  <path d="M-18 -30Q-21 -14 -17 -1M18 -30Q21 -14 17 -1M-15 -24Q-17 -12 -14 -2M15 -24Q17 -12 14 -2" stroke="var(--t3)" stroke-width="1.5" fill="none" opacity=".6" />
  <g class="fo-face">
    <path d="M0 -56C-4 -61 -15 -59 -15.500 -47C-15.500 -37 -7 -32 0 -34C7 -32 15.500 -37 15.500 -47C15 -59 4 -61 0 -56Z" fill="var(--down)" />
    <path d="M0 -56C-4 -61 -15 -59 -15.500 -47C-15.500 -37 -7 -32 0 -34C7 -32 15.500 -37 15.500 -47C15 -59 4 -61 0 -56Z" fill="none" stroke="var(--owl)" stroke-width="1.8" />
    <path d="M0 -57L-2.200 -47Q0 -41 2.200 -47Z" fill="var(--owl)" />
    {#if night > 0.3}
      <g class="fo-lids"><path d="M-7 -47.500h0M7 -47.500h0" stroke="#0d0a08" stroke-width="8.600" stroke-linecap="round" /><path d="M-5.600 -49.500h0M8.400 -49.500h0" stroke="#fff6d8" stroke-width="2" stroke-linecap="round" /></g>
    {:else}
      <path d="M-10.500 -48.500Q-7 -46.500 -3.500 -45.500M10.500 -48.500Q7 -46.500 3.500 -45.500" stroke="#2a1c12" stroke-width="1.700" stroke-linecap="round" fill="none" />
    {/if}
    <path d="M-2 -45Q0 -46.500 2 -45L0 -38.500Z" fill="#c9a45c" />
  </g>
</g>
<path d="M-15 -232Q-4 -222 8 -222T31 -234Q28 -214 8 -210Q-12 -214 -15 -232Z" fill="color-mix(in srgb, var(--bark), var(--rim) 10%)" />

<!-- Foxfire -->
<circle cx="-70" cy="-116" r="74" fill="url(#{id}-fire)" style:opacity="calc(var(--n) * 1)" />
{#each BRACKETS as { x, y, r } (y)}
  <g transform="translate({x} {y}) scale({r / 20})">
    <path d="M12 -6C-4 -10 -20 -7 -22 -1C-20 4 -8 7 12 6Q22 0 12 -6Z" fill="url(#{id}-bracket)" />
    <path d="M10 -2C-2 -5 -14 -4 -18 -.5M10 -4C0 -7 -8 -6.500 -13 -4.500" fill="none" stroke="#5c412a" stroke-width="1" opacity=".5" />
    <path d="M-22 -1C-20 4 -8 7 12 6Q15 5 17 3C-2 5 -18 3.500 -22 -1Z" fill="color-mix(in srgb, #f0e2c2, #a9ffd4 calc(var(--n) * 100%))" />
  </g>
{/each}

<style>
  /* Snow on the limbs while it falls (--fo-snow). */
  .fo-white {
    fill: color-mix(in srgb, #fff, var(--g1) calc(10% + var(--n) * 50%));
    opacity: var(--fo-snow, 0);
  }
  .fo-face {
    transform-origin: 0 -40px;
    animation: fo-look 23s ease-in-out infinite;
  }
  .fo-lids {
    transform-origin: 0 -47px;
    animation: fo-blink 9.1s linear infinite;
  }
  :global([data-resting]) :is(.fo-face, .fo-lids) {
    animation-play-state: paused;
  }
  @keyframes fo-look {
    0%,
    30%,
    78%,
    100% {
      transform: none;
    }
    34%,
    50% {
      transform: translateX(-3.5px) rotate(-7deg);
    }
    55%,
    74% {
      transform: translateX(3px) rotate(9deg);
    }
  }
  @keyframes fo-blink {
    0%,
    93%,
    96.5%,
    100% {
      transform: none;
    }
    94.5%,
    95.5% {
      transform: scaleY(0.06);
    }
  }
</style>
