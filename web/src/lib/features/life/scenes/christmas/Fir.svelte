<script lang="ts">
  import type { FlowerId } from "../../../../life/domain/types";
  import { FIRS } from "./firs";

  interface Props {
    type: FlowerId;
    color: string;
    /** How much of it is done, 0 to 1. */
    growth: number;
    /** Done: the lights are on. */
    lit: boolean;
    /** Seconds before it comes up from the snow. */
    delay: number;
  }
  /** One habit: a small fir under snow; once done it is dressed in lights of the habit's colour. It stands on 0,0. */
  let { type, color, growth, lit, delay }: Props = $props();
  const id = $props.id();

  const { shape, ornament, star } = $derived(FIRS[type]);
  const dots = (odd: number) =>
    shape.lights
      .filter((_, i) => i % 2 === odd)
      .map(({ x, y }) => `M${x} ${y}h0`)
      .join("");
  const hung = (gold: boolean) =>
    shape.baubles
      .filter((_, i) => (i % 3 === 1) === gold)
      .map(({ x, y }) => `M${x} ${y}${ornament}`)
      .join("");
</script>

<g class={["fir", { lit }]} style:--g={0.44 + growth * 0.56} style:--d="{delay}s">
  <defs>
    <radialGradient id="{id}-halo">
      <stop stop-color={color} stop-opacity=".62" />
      <stop offset=".45" stop-color={color} stop-opacity=".24" />
      <stop offset="1" stop-color={color} stop-opacity="0" />
    </radialGradient>
  </defs>
  <g class="grow">
    <path class="cast around" d={shape.body} fill="var(--shade)" />
    <g class="aura around">
      <ellipse cy="3" rx="74" ry="15" fill="url(#{id}-halo)" />
      <circle cy="-52" r="82" fill="url(#{id}-halo)" />
    </g>
    <path d="M-4 2V-13H4V2Z" fill="#5b4136" />
    <path class="needles" d={shape.body} />
    <path d={shape.shade} fill="#04211f" opacity=".3" />
    <path class="snow" d={shape.snow} />
    <ellipse cy="2" rx="17" ry="4.4" fill="var(--h3)" />
    <g class="dress">
      <path d={shape.garlands} fill="none" stroke="#f6d58c" stroke-width="1.1" opacity=".75" />
      <path class="bulbs" d={dots(0)} stroke="#fff3c9" />
      <path class="bulbs late" d={dots(1)} stroke="color-mix(in srgb, {color}, #fff 45%)" />
      <path d={hung(false)} fill="color-mix(in srgb, {color}, #fff 8%)" />
      <path d={hung(true)} fill="#f2c766" />
      <path d={shape.baubles.map(({ x, y }) => `M${x - 1.5} ${y + 4}h0`).join("")} stroke="#fff" stroke-width="2.400" stroke-linecap="round" opacity=".8" />
    </g>
    <g transform="translate(0 {-shape.height - 3})">
      <g class="top">
        <circle r="17" fill="url(#{id}-halo)" />
        <path d={star} fill="color-mix(in srgb, {color}, #ffe9a8 62%)" stroke="#fff6d8" stroke-width=".8" stroke-linejoin="round" />
      </g>
    </g>
  </g>
</g>

<style>
  .fir {
    animation: pp-sprout 1.4s var(--sp) var(--d) backwards;
  }
  .grow {
    transform: scale(var(--g));
    transition: transform 1.1s var(--sp);
  }
  .cast {
    transform: matrix(1, 0, var(--lean), -0.24, 0, 0);
    opacity: calc(0.62 - var(--n) * 0.34);
  }
  .needles {
    fill: color-mix(in srgb, #2f6b57, var(--f2) calc(18% + var(--n) * 34%));
    transition: fill 0.8s;
  }
  .lit .needles {
    fill: color-mix(in srgb, #2a7a58, #0d3f36 calc(var(--n) * 45%));
  }
  .snow {
    fill: color-mix(in srgb, #fff, var(--h2) calc(16% + var(--n) * 40%));
    transition: opacity 0.9s;
  }
  .lit .snow {
    opacity: 0.34;
  }
  .aura,
  .dress {
    opacity: 0;
    transition: opacity 0.7s;
  }
  .lit .aura {
    opacity: calc(0.42 + var(--n) * 0.5);
  }
  .lit .dress {
    opacity: 1;
    transition-delay: 0.35s;
  }
  .top {
    transform: scale(0) rotate(-140deg);
    transition: transform 0.4s ease-in;
  }
  .lit .top {
    transform: none;
    transition: transform 0.9s var(--sp) 0.5s;
  }
  .bulbs {
    stroke-width: 3.8;
    stroke-linecap: round;
    animation: twinkle 1.9s ease-in-out infinite alternate;
  }
  .late {
    animation-delay: -1.9s;
  }
  :global(.spot:hover) .grow {
    transform: scale(calc(var(--g) * 1.05));
  }
  :global([data-resting]) .bulbs {
    animation-play-state: paused;
  }
  @keyframes twinkle {
    from {
      opacity: 0.45;
    }
    to {
      opacity: 1;
    }
  }
</style>
