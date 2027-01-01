<script lang="ts">
  import type { FlowerId } from '../../../../life/domain/types';
  import { mix, SHADE, WHITE } from '../../art/colour';
  import { ART, PLANTS, type PlantId, type Stroke, type Tint } from './plants';

  interface Props {
    type: FlowerId;
    color: string;
    /** How much of the habit is done, 0 to 1; at 1 it is in flower. */
    progress: number;
    /** Seconds by which it moves in the wind after the others. */
    delay?: number;
    /** The id of the light behind it, if the picture has one. */
    glow?: string;
  }
  /** A plant of the lavender field on 0,0: green buds until the habit is done, then in full flower in its colour. */
  let { type, color, progress, delay = 0, glow }: Props = $props();

  const plant = $derived(PLANTS[type]);
  const { green, bud, bloom, middle } = $derived(ART[plant]);
  const isOpen = $derived(progress >= 1);

  /** How big it stands before it flowers; a zinc pot does not grow. */
  const slim = $derived(plant === 'bunch' ? 0.84 : 0.62);
  /** The colour the plant has in nature: a little of it keeps every habit's colour believable. */
  const NATURE: Readonly<Record<PlantId, string>> = { lavender: '#8a68d8', stoechas: '#9a4fc0', bunch: '#8a68d8', clary: '#c49be0', poppy: '#e5482f', sunflower: '#f5b02e', rosemary: '#8c9fe6' };
  const petal = $derived(mix(color, NATURE[plant], 0.12));
  const tints = $derived<Record<Tint, string>>({
    stem: '#7f9566', leafDark: '#5c7458', leaf: '#7d966c', leafLight: '#a9bd90',
    deep: mix(petal, SHADE, 0.3), petal, bright: mix(petal, WHITE, 0.34), pale: mix(petal, WHITE, 0.6),
    straw: '#ecc979', strawDark: '#b98f4b', brown: '#7a4a28', dark: '#3a2130'
  });
  /** Everything in front takes on the evening. */
  const dusk = (tint: Tint) => `color-mix(in srgb, ${tints[tint]}, #221a50 calc(var(--n) * ${tint === 'leaf' || tint === 'leafDark' || tint === 'stem' || tint === 'leafLight' ? 52 : 26}%))`;
</script>

{#snippet strokes(list: Stroke[])}
  {#each list as { d, tint, width }, i (i)}
    {#if width}<path {d} fill="none" stroke={dusk(tint)} stroke-width={width} stroke-linecap="round" />{:else}<path {d} fill={dusk(tint)} />{/if}
  {/each}
{/snippet}

<g class={['plant', { open: isOpen }]} style:--size={isOpen ? 1 : slim + 0.14 * progress} style:--d="{delay}s">
  {#if glow}<circle class="halo around" cy={middle} r="66" fill="url(#{glow})" style:color={petal} />{/if}
  <g class="rise">
    <g class="wind">
      {@render strokes(green)}
      <g class="buds">{@render strokes(bud)}</g>
      <g class="flowers" style:transform-origin="0 {middle}px">{@render strokes(bloom)}</g>
    </g>
    {#if plant === 'bunch'}
      <!-- The ribbon and the zinc pot -->
      <path d="M-6 -57Q0 -54 6 -57L5.500 -49Q0 -46.500 -5.500 -49Z" fill={dusk('pale')} /><path d="M4 -53C10 -61 17 -58 14 -53C12 -49 7 -50 4 -53ZM4 -52C9 -48 11 -42 9 -37L5 -40C5 -45 4 -49 3 -51Z" fill={dusk('pale')} /><path d="M4 -53C8 -56 12 -56 13 -54M5 -50Q8 -46 8 -40" fill="none" stroke={dusk('deep')} stroke-width=".8" opacity=".6" />
      <path d="M-18 -32H18L14 -2Q0 3 -14 -2Z" fill="color-mix(in srgb, #a9b2bd, #221a50 calc(var(--n) * 50%))" />
      <path d="M-18 -32H-8L-6 0.400Q-11 0 -14 -2Z" fill="#3a4258" opacity=".3" /><path d="M5 -32H12L9.500 -0.600L4 0.300Z" fill="#fff" opacity=".42" />
      <path d="M-16.800 -23Q0 -19 16.800 -23M-15.200 -11Q0 -7 15.200 -11" fill="none" stroke="#4a5368" stroke-width="1.100" opacity=".55" /><path d="M-16.700 -21.800Q0 -17.800 16.700 -21.800M-15 -9.800Q0 -5.800 15 -9.800" fill="none" stroke="#fff" stroke-width=".9" opacity=".5" />
      <ellipse cy="-32" rx="19" ry="4.200" fill="color-mix(in srgb, #c8d0d9, #221a50 calc(var(--n) * 50%))" /><ellipse cy="-31.800" rx="16.500" ry="3" fill="#3a4258" opacity=".7" />
      <path d="M-7 -31.500Q-3 -40 -4 -48M7 -31.500Q3 -40 4 -48M0 -31V-48M-3.500 -31L-2 -48M3.500 -31L2 -48" fill="none" stroke={dusk('stem')} stroke-width="1.600" />
    {/if}
  </g>
</g>

<style>
  /* It opens at once and is done in less than half a second. */
  .rise {
    transform: scale(var(--size));
    transition: transform 0.4s cubic-bezier(0.2, 0.9, 0.3, 1.06);
  }
  .flowers {
    transform: scale(0.72);
    opacity: 0;
    transition: transform 0.4s cubic-bezier(0.2, 0.8, 0.3, 1), opacity 0.2s;
  }
  .open .flowers {
    transform: none;
    opacity: 1;
  }
  .buds {
    transition: opacity 0.2s;
  }
  .open .buds {
    opacity: 0;
  }
  .halo {
    opacity: 0;
    transition: opacity 0.4s;
  }
  .open .halo {
    opacity: 1;
  }
  .wind {
    transform-origin: 0 0;
    animation: lav-wind 7.7s ease-in-out var(--d) infinite;
  }
  /* A gust bends it, it comes back in two steps and stands. */
  @keyframes lav-wind {
    0%,
    100% {
      transform: rotate(-0.5deg);
    }
    22% {
      transform: rotate(2.6deg);
    }
    40% {
      transform: rotate(0.2deg);
    }
    54% {
      transform: rotate(1.4deg);
    }
    76% {
      transform: rotate(-0.7deg);
    }
  }
  :global([data-resting]) .wind {
    animation-play-state: paused;
  }
  @media (prefers-reduced-motion: reduce) {
    .wind {
      animation: none;
    }
    .rise,
    .flowers {
      transition: none;
    }
  }
</style>
