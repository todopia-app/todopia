<script lang="ts">
  import { below } from "./worlds";

  /** The gas giant with its rings, far away. `sunward`: where the sun is, in degrees clockwise from the right. */
  let { sunward }: { sunward: number } = $props();
  const id = $props.id();

  const R = 98;
  /** It is seen from a little above its equator, and leans. */
  const TILT = 0.24;
  const LEAN = -19;
  const RING = R * 2.28;
  const FLAT = Math.sin(TILT);
  const ringHalf = (sweep: 0 | 1) => `M${-RING} 0A${RING} ${RING * FLAT} 0 0 ${sweep} ${RING} 0H${R * 1.2}A${R * 1.2} ${R * 1.2 * FLAT} 0 0 ${sweep ? 0 : 1} ${-R * 1.2} 0Z`;

  /** Cream, ochre and rust from pole to pole; the steps between them are drawn as many thin parallels, so none has an edge. */
  const BELTS = [
    { at: 90, colour: [122, 116, 112] },
    { at: 66, colour: [150, 138, 126] },
    { at: 52, colour: [186, 166, 142] },
    { at: 43, colour: [160, 132, 106] },
    { at: 36, colour: [206, 184, 154] },
    { at: 27, colour: [216, 197, 168] },
    { at: 20, colour: [168, 124, 92] },
    { at: 12, colour: [150, 104, 76] },
    { at: 7, colour: [214, 192, 162] },
    { at: 0, colour: [232, 216, 190] },
    { at: -7, colour: [222, 202, 172] },
    { at: -11, colour: [158, 112, 82] },
    { at: -19, colour: [176, 134, 102] },
    { at: -25, colour: [220, 200, 170] },
    { at: -36, colour: [192, 166, 138] },
    { at: -48, colour: [164, 142, 122] },
    { at: -64, colour: [138, 124, 114] },
    { at: -90, colour: [108, 102, 100] },
  ];
  /** The way the shadow falls over the plane of the ring: away from the sun, and always behind the planet. */
  const cast = $derived.by(() => {
    const angle = ((sunward - LEAN) * Math.PI) / 180;
    return (Math.atan2(-Math.max(0.62, Math.abs(Math.sin(angle))), -Math.cos(angle)) * 180) / Math.PI;
  });
  const STEP = 2.6;
  const parallels = Array.from({ length: Math.floor(156 / STEP) }, (_, i) => {
    const latitude = 78 - i * STEP;
    const next = BELTS.findIndex(({ at }) => at <= latitude);
    const [a, b] = [BELTS[next - 1]!, BELTS[next]!];
    const share = (a.at - latitude) / (a.at - b.at);
    // Thin streaks inside a belt.
    const streak = 1 + 0.05 * Math.sin(i * 2.4) + 0.035 * Math.sin(i * 5.1);
    return { d: below(latitude, R, TILT), fill: `rgb(${a.colour.map((from, k) => Math.round((from + (b.colour[k]! - from) * share) * streak)).join(" ")})` };
  });
</script>

{#snippet halfRing(sweep: 0 | 1)}
  <path d={ringHalf(sweep)} fill="url(#{id}-ring)" />
{/snippet}

<defs>
  <!-- What shades the ball reaches a hair over it, so that no lit edge is left in the dark. -->
  <clipPath id="{id}-ball"><circle r={R - 0.5} /></clipPath>
  <clipPath id="{id}-back"><path d={ringHalf(1)} transform="rotate({LEAN})" /></clipPath>
  <!-- From the planet outwards: a veil, the bright ring, the gap, the outer ring with its thin gap -->
  <radialGradient id="{id}-ring" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={RING} gradientTransform="scale(1 {FLAT})">
    <stop offset=".53" stop-color="#8a8078" stop-opacity="0" />
    <stop offset=".56" stop-color="#8a8078" stop-opacity=".16" />
    <stop offset=".62" stop-color="#9a8e80" stop-opacity=".24" />
    <stop offset=".645" stop-color="#b5a590" stop-opacity=".34" />
    <stop offset=".655" stop-color="#cdbca2" stop-opacity=".68" />
    <stop offset=".69" stop-color="#d8c8ae" stop-opacity=".62" />
    <stop offset=".7" stop-color="#e6d8c0" stop-opacity=".84" />
    <stop offset=".74" stop-color="#dccdb4" stop-opacity=".76" />
    <stop offset=".75" stop-color="#efe3cd" stop-opacity=".95" />
    <stop offset=".8" stop-color="#e6d8bf" stop-opacity=".88" />
    <stop offset=".808" stop-color="#f4e9d5" stop-opacity=".96" />
    <stop offset=".848" stop-color="#e2d4bc" stop-opacity=".84" />
    <stop offset=".856" stop-color="#6b6258" stop-opacity=".08" />
    <stop offset=".885" stop-color="#6b6258" stop-opacity=".05" />
    <stop offset=".893" stop-color="#cfc2ae" stop-opacity=".6" />
    <stop offset=".95" stop-color="#c2b5a2" stop-opacity=".5" />
    <stop offset=".956" stop-color="#c2b5a2" stop-opacity=".08" />
    <stop offset=".963" stop-color="#c2b5a2" stop-opacity=".48" />
    <stop offset=".99" stop-color="#b3a694" stop-opacity=".36" />
    <stop offset="1" stop-color="#b3a694" stop-opacity="0" />
  </radialGradient>
  <radialGradient id="{id}-night" gradientUnits="userSpaceOnUse" cx={R * 0.74} cy="0" r={R * 1.78}>
    <stop stop-color="#fff6e4" stop-opacity=".16" />
    <stop offset=".24" stop-color="#000" stop-opacity="0" />
    <stop offset=".42" stop-color="#000" stop-opacity=".2" />
    <stop offset=".6" stop-color="#000" stop-opacity=".66" />
    <stop offset=".74" stop-color="#000" stop-opacity=".93" />
    <stop offset=".9" stop-color="#000" />
  </radialGradient>
  <radialGradient id="{id}-limb" gradientUnits="userSpaceOnUse" cx="0" cy="0" r={R}>
    <stop offset=".7" stop-color="#000" stop-opacity="0" />
    <stop offset=".93" stop-color="#000" stop-opacity=".3" />
    <stop offset="1" stop-color="#000" stop-opacity=".62" />
  </radialGradient>
  <linearGradient id="{id}-cast" x1="0" x2="0" y1="0" y2="1">
    <stop stop-color="#000" stop-opacity="0" />
    <stop offset=".1" stop-color="#000" stop-opacity=".94" />
    <stop offset=".9" stop-color="#000" stop-opacity=".94" />
    <stop offset="1" stop-color="#000" stop-opacity="0" />
  </linearGradient>
</defs>

<g transform="rotate({LEAN})">{@render halfRing(1)}</g>
<!-- The planet's shadow lies across the ring behind it -->
<g clip-path="url(#{id}-back)"><rect y={-R} width={RING * 1.1} height={R * 2} transform="rotate({LEAN}) scale(1 {FLAT}) rotate({cast})" fill="url(#{id}-cast)" /></g>
<g clip-path="url(#{id}-ball)">
  <g transform="rotate({LEAN})">
    <circle r={R * 1.1} fill="#7a7470" />
    {#each parallels as { d, fill } (d)}<path {d} {fill} />{/each}
    <g opacity=".5">
      <ellipse cx="34" cy="28" rx="13" ry="5" fill="#eadcc4" />
      <ellipse cx="34" cy="28" rx="10" ry="3.500" fill="#a8623e" />
      <path d="M-60 6Q-40 13 -20 11T14 15T50 12M-70 -20Q-48 -12 -26 -15T20 -10T60 -14" fill="none" stroke="#f3e8d4" stroke-width="1.200" opacity=".6" />
    </g>
    <!-- The ring's own shadow on the clouds, with the gap in it -->
    <g fill="none" stroke="#000" transform="translate(0 {-R * 0.1})">
      <path d="M{-R} 0A{R} {R * 0.2} 0 0 0 {R} 0" stroke-width="9" opacity=".5" />
      <path d="M{-R} 0A{R} {R * 0.2} 0 0 0 {R} 0" stroke-width="2.600" opacity=".34" transform="translate(0 8)" />
    </g>
  </g>
</g>
<circle r={R + 0.5} fill="url(#{id}-limb)" />
<circle r={R + 0.5} fill="url(#{id}-night)" transform="rotate({sunward})" />
<g transform="rotate({LEAN})">{@render halfRing(0)}</g>
