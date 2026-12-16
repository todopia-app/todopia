<script lang="ts">
  import { onMount } from "svelte";

  // The celebration of a passed milestone or the reached goal (goals spec §6.5): a card in the middle with the
  // mascot (the theme's icon; `mascot` undefined draws a dot in the goal's colour), three lines, and — when `motion`
  // — the mascot hopping and confetti in the goal's colour and the palette. It closes by itself after `CLOSE_MS` or on
  // a click; closed, it is gone (it never blocks input after). Particles are styled through the CSSOM (the app's
  // CSP refuses a `style` attribute in markup).
  let {
    heading,
    value,
    detail,
    mascot,
    motion,
    onclose,
  }: {
    heading: string;
    value: string;
    detail: string;
    mascot?: string;
    motion: boolean;
    onclose: () => void;
  } = $props();

  const CLOSE_MS = 3200;
  const PIECES = 60;
  const HUES = ["goal", "amber", "blue", "purple", "green"] as const;

  const confetti = Array.from({ length: PIECES }, (_, i) => {
    const angle = Math.random() * Math.PI * 2;
    const dist = 180 + Math.random() * 320;
    return {
      color: HUES[i % HUES.length] === "goal" ? "var(--goal-ink)" : `var(--pop-${HUES[i % HUES.length]}-ink)`,
      dx: `${Math.round(Math.cos(angle) * dist)}px`,
      dy: `${Math.round(Math.sin(angle) * dist + 160)}px`,
      r: `${Math.round(Math.random() * 720 - 360)}deg`,
      delay: `${Math.round(Math.random() * 120)}ms`,
    };
  });

  onMount(() => {
    const t = setTimeout(onclose, CLOSE_MS);
    return () => clearTimeout(t);
  });
</script>

<!-- A click anywhere closes it; it is a passing note (`role="status"`), not a dialog, so it holds no focus. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="celebration" role="status" aria-label="Celebration" onclick={onclose}>
  {#if motion}
    <div class="confetti" data-confetti aria-hidden="true">
      {#each confetti as c, i (i)}
        <i style:background={c.color} style:--dx={c.dx} style:--dy={c.dy} style:--r={c.r} style:animation-delay={c.delay}></i>
      {/each}
    </div>
  {/if}
  <div class="card">
    {#if mascot}
      <img src={mascot} alt="" width="72" height="72" class:hop={motion} data-hop={motion || undefined} />
    {:else}
      <span class="dot" class:hop={motion} data-mascot="dot" data-hop={motion || undefined}></span>
    {/if}
    <p class="heading">{heading}</p>
    <p class="value">{value}</p>
    <p class="detail">{detail}</p>
  </div>
</div>

<style>
  .celebration {
    position: fixed;
    inset: 0;
    z-index: var(--z-dialog);
    display: grid;
    place-items: center;
    background: oklch(0 0 0 / 0.28);
    backdrop-filter: blur(4px);
    animation: fade 0.2s;
  }
  .confetti {
    position: fixed;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  .card {
    position: relative;
    z-index: 1;
    min-width: 15.5rem;
    padding: 1.75rem 2.25rem 1.625rem;
    border-radius: var(--radius-panel);
    background:
      radial-gradient(ellipse 85% 60% at 50% 0%, color-mix(in oklab, var(--goal-ink) 13%, transparent), transparent 72%),
      var(--card);
    box-shadow:
      inset 0 0 0 1px color-mix(in oklab, var(--goal-ink) 20%, var(--border)),
      var(--shadow-xl);
    text-align: center;
    animation: arrive 0.45s cubic-bezier(0.2, 1.4, 0.4, 1);
  }
  @keyframes arrive {
    from {
      transform: scale(0.86);
      opacity: 0;
    }
  }
  img,
  .dot {
    display: inline-block;
  }
  .dot {
    width: 2.5rem;
    height: 2.5rem;
    margin: 1rem;
    border-radius: var(--radius-full);
    background: var(--goal-ink);
  }
  .hop {
    animation: hop 0.7s cubic-bezier(0.3, 1.8, 0.5, 1) 0.2s 2;
  }
  @keyframes hop {
    50% {
      transform: translateY(-18px) rotate(-8deg);
    }
  }
  p {
    margin: 0;
  }
  .heading {
    margin-top: 0.75rem;
    color: var(--goal-ink);
    font-size: var(--text-12);
    font-weight: 500;
    letter-spacing: 0.01em;
  }
  .value {
    margin: 0.25rem 0 0.375rem;
    font-size: 2rem;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
  }
  .detail {
    color: var(--muted-foreground);
    font-size: var(--text-13);
    font-variant-numeric: tabular-nums;
  }
  .confetti i {
    position: fixed;
    top: 50%;
    left: 50%;
    width: 6px;
    height: 10px;
    border-radius: 1.5px;
    animation: fly 1.5s cubic-bezier(0.15, 0.6, 0.35, 1) forwards;
  }
  @keyframes fly {
    to {
      transform: translate(var(--dx), var(--dy)) rotate(var(--r));
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .celebration,
    .card,
    .hop {
      animation: none;
    }
  }
</style>
