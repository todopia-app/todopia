<script lang="ts">
  import { usePlanner } from '../../../life/planner.svelte';
  import { wantsLessMotion, whileVisible } from '../art/pause';
  import { BUBBLES, GlassWater, JUG_X, marksFor, surfaceAt, type Surface } from './glass';

  /** A glass with a line for every glass of the day; a jug tops it up while `pouring`. */
  let { glasses, goal, pouring = false }: { glasses: number; goal: number; pouring?: boolean } = $props();
  const t = $derived(usePlanner().t.water);
  const id = $props.id();

  const level = $derived(Math.min(1, glasses / goal));
  const marks = $derived(marksFor(goal));

  const GLASS = 'M80 62L107 268Q109 283 124 284H236Q251 283 253 268L280 62';
  const JUG = 'M0 0L19 -46Q48 -34 80 -34Q92 -29 88 -16L74 19Q70 27 60 24C38 17 30 -8 15 -8C8 -8 5 -4 0 0Z';
  const JUG_DOTS = [
    { x: 42, y: -8 },
    { x: 62, y: -4 },
    { x: 54, y: 10 },
    { x: 72, y: -14 },
    { x: 34, y: -20 }
  ];
  const DROPS = [-12, -5, 5, 12];

  let body: SVGPathElement;
  let top: SVGEllipseElement;
  let stream: SVGRectElement;
  let splash: SVGGElement;
  let bubbles: SVGGElement;

  /** Runs on every frame, past Svelte. */
  function paint(surface: Surface) {
    body.setAttribute('d', surface.body);
    top.setAttribute('cy', surface.top.y.toFixed(2));
    top.setAttribute('rx', surface.top.width.toFixed(1));
    top.setAttribute('ry', surface.top.height.toFixed(2));
    stream.setAttribute('height', Math.max(0, surface.y - 16).toFixed(1));
    splash.setAttribute('transform', `translate(${JUG_X} ${surface.y.toFixed(1)})`);
    surface.bubbles.forEach((bubble, i) => {
      const circle = bubbles.children[i]!;
      if (!bubble) return circle.setAttribute('r', '0');
      circle.setAttribute('cx', bubble.x.toFixed(1));
      circle.setAttribute('cy', bubble.y.toFixed(1));
      circle.setAttribute('r', bubble.r.toFixed(1));
    });
  }

  function live(svg: SVGSVGElement) {
    const water = new GlassWater();
    if (wantsLessMotion()) {
      $effect(() => paint(water.still(level)));
      return;
    }
    // Calm water looks the same at half the frames.
    let skipped = 0;
    return whileVisible(svg, (seconds) => {
      skipped += seconds;
      if (!pouring && water.isCalm(level) && skipped < 1 / 32) return;
      paint(water.step(skipped, level, pouring));
      skipped = 0;
    });
  }
</script>

<div class="glass">
  <svg viewBox="0 -48 360 340" role="img" aria-label={t.label(glasses, goal)} {@attach live}>
    <defs>
      <linearGradient id="{id}-water" x2="0" y2="1"><stop stop-color="#86b9e2" /><stop offset="1" stop-color="#3f7bb2" /></linearGradient>
      <radialGradient id="{id}-light" cx=".62" cy=".62" r=".5"><stop stop-color="#b9dcf4" stop-opacity=".55" /><stop offset="1" stop-color="#b9dcf4" stop-opacity="0" /></radialGradient>
      <linearGradient id="{id}-glass" x2="1">
        <stop stop-color="#fff" stop-opacity=".5" />
        <stop offset=".25" stop-color="#fff" stop-opacity=".1" />
        <stop offset=".8" stop-color="#fff" stop-opacity=".07" />
        <stop offset="1" stop-color="#fff" stop-opacity=".42" />
      </linearGradient>
      <linearGradient id="{id}-stream" x2="1"><stop stop-color="#a5cdec" /><stop offset=".45" stop-color="#e6f4fd" /><stop offset="1" stop-color="#8bbbe2" /></linearGradient>
    </defs>
    <ellipse cx="180" cy="287" rx="88" ry="7" fill="#3f6f9f" opacity=".14" />
    <path d="{GLASS}Z" fill="url(#{id}-glass)" />
    <ellipse cx="180" cy="62" rx="100" ry="13" fill="#fff" opacity=".16" />

    <g style:opacity={glasses > 0 ? 1 : 0} class="inside">
      <path bind:this={body} fill="url(#{id}-water)" />
      <rect x="112" y="150" width="136" height="116" fill="url(#{id}-light)" />
      <ellipse bind:this={top} cx="180" fill="#a9d2ef" opacity=".85" stroke="#e8f5fd" stroke-width="1.3" />
      <g bind:this={bubbles} fill="#fff" fill-opacity=".28" stroke="#fff" stroke-opacity=".75" stroke-width=".8">
        {#each { length: BUBBLES }, i (i)}<circle r="0" />{/each}
      </g>
    </g>
    <g class={['stream', { on: pouring }]}><rect bind:this={stream} x="192" y="16" width="8.5" rx="4" fill="url(#{id}-stream)" /></g>
    <g bind:this={splash}>
      <g class={['splash', { on: pouring }]}>
        <ellipse rx="15" ry="4" fill="#fff" opacity=".6" />
        {#if pouring}
          {#each DROPS as x, i (x)}<circle cx={x} r="2.3" fill="#e3f2fc" style:animation-delay="{i * 0.11}s" />{/each}
        {/if}
      </g>
    </g>

    <path d={GLASS} fill="none" stroke="#86a6c8" stroke-width="1.7" />
    <ellipse cx="180" cy="62" rx="100" ry="13" fill="none" stroke="#8fadcc" stroke-width="1.5" />
    <path d="M82 66Q180 84 278 66" stroke="#fff" stroke-width="1.5" fill="none" opacity=".8" />
    <path d="M96 92L112 228M116 240L118 256" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity=".62" />
    <g stroke-width="1.7" stroke-linecap="round" opacity=".85">
      {#each marks as { d, y } (y)}<path {d} stroke={surfaceAt(level) <= y + 0.5 ? '#fff' : '#8aa7c5'} />{/each}
    </g>
    <g transform="translate({JUG_X} 15)">
      <g class={['jug', { on: pouring }]}>
        <path d="M62 -36C96 -58 112 -26 84 -4" fill="none" stroke="#4f78a8" stroke-width="8" stroke-linecap="round" />
        <path d={JUG} fill="#6f9bcb" />
        <path d="M19 -46Q48 -34 80 -34Q90 -30 88 -20Q50 -20 14 -34Z" fill="#fff" opacity=".9" />
        {#each JUG_DOTS as { x, y } (x)}<circle cx={x} cy={y} r="2.6" fill="#fff" opacity=".85" />{/each}
      </g>
    </g>
  </svg>
</div>
