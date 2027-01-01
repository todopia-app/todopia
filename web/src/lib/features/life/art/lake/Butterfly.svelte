<script lang="ts">
  import { wantsLessMotion, whileVisible } from '../pause';
  import { ButterflyFlight } from './butterfly';
  import type { Spot } from './plants';

  /** `spots` are the flowers it can sit on; it only comes while `calls` is true. */
  let { spots, calls }: { spots: Spot[]; calls: boolean } = $props();

  /** It moves on every frame, so it writes its place straight into the picture. */
  function fly(body: SVGGElement) {
    if (wantsLessMotion()) return;
    const flight = new ButterflyFlight();
    const [right, left] = body.querySelectorAll<SVGGElement>('.bw');
    return whileVisible(body.ownerSVGElement!, (seconds) => {
      const pose = flight.step(seconds, spots, calls);
      body.style.display = pose ? '' : 'none';
      if (!pose) return;
      body.style.setProperty('--bf', pose.color);
      body.setAttribute('transform', `translate(${pose.x.toFixed(1)} ${pose.y.toFixed(1)}) rotate(${pose.tilt.toFixed(1)}) scale(${pose.scale.toFixed(3)})`);
      right!.setAttribute('transform', `scale(${pose.right.toFixed(3)} 1)`);
      left!.setAttribute('transform', `scale(${(-pose.left).toFixed(3)} 1)`);
    });
  }
</script>

{#snippet wing()}
  <g class="bw">
    <path d="M1 -1C4 -15 19 -20 22 -12C24 -4 13 2 1 1Z" fill="var(--bf)" />
    <path d="M1 1C10 1 17 6 14 13C11 19 3 12 1 2Z" fill="color-mix(in srgb, var(--bf), #fff 32%)" />
    <circle cx="16" cy="-11" r="2.4" fill="#fff" opacity=".8" />
    <circle cx="10" cy="9" r="1.8" fill="#fff" opacity=".7" />
  </g>
{/snippet}

<g class="bfly" style:display="none" {@attach fly}>
  {@render wing()}
  {@render wing()}
  <path d="M0 -8V9" stroke="#4a3f52" stroke-width="2.6" stroke-linecap="round" />
  <path d="M0 -8Q-2 -14 -6 -15M0 -8Q2 -14 6 -15" stroke="#4a3f52" stroke-width="1.1" stroke-linecap="round" fill="none" />
</g>
