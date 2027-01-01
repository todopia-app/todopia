<script lang="ts">
  import { onMount } from "svelte";
  import { t } from "../../core/i18n";
  import type { Joy } from "./joy";

  // The celebration of a passed milestone or the reached goal (goals spec §6.5): a card in the middle with the
  // mascot (the theme's icon; `mascot` undefined draws a dot in the goal's colour), three lines, and — when `motion`
  // — the mascot hopping and confetti in the goal's colour and the palette. With `joy` (`joy.ts`) the 3D mascot itself leaps
  // out over the card's top edge, turning and laughing. It closes by itself after `CLOSE_MS` or on
  // a click; closed, it is gone (it never blocks input after). Particles are styled through the CSSOM (the app's
  // CSP refuses a `style` attribute in markup).
  let {
    heading,
    value,
    detail,
    mascot,
    joy,
    motion,
    onclose,
  }: {
    heading: string;
    value: string;
    detail: string;
    mascot?: string;
    joy?: Joy;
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
      // Up and out of the mascot, then down.
      dx: `${Math.round(Math.cos(angle) * dist)}px`,
      up: `${Math.round(-90 - Math.abs(Math.sin(angle)) * dist * 0.8)}px`,
      dy: `${Math.round(120 + Math.random() * 260)}px`,
      r: `${Math.round(Math.random() * 720 - 360)}deg`,
      delay: `${Math.round(Math.random() * 120)}ms`,
    };
  });

  const onstage = (node: HTMLElement) => {
    if (!joy) return;
    node.append(joy.element);
    joy.celebrate();
  };

  // It leaves as it came: the mascot dives back into the card, the card sinks and the screen clears. Input passes through
  // at once; without motion it is simply gone.
  const LEAVE_MS = 800;
  let leaving = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  function leave() {
    if (leaving) return;
    clearTimeout(timer);
    if (!motion) return onclose();
    leaving = true;
    timer = setTimeout(onclose, LEAVE_MS);
  }

  onMount(() => {
    timer = setTimeout(leave, CLOSE_MS);
    return () => clearTimeout(timer);
  });
</script>

<!-- A click anywhere closes it; it is a passing note (`role="status"`), not a dialog, so it holds no focus. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<div class="celebration" class:leaving role="status" aria-label={t("Celebration")} onclick={leave}>
  {#if motion}
    <div class="confetti" data-confetti aria-hidden="true">
      {#each confetti as c, i (i)}
        <i style:background={c.color} style:--dx={c.dx} style:--up={c.up} style:--dy={c.dy} style:--r={c.r} style:animation-delay={c.delay}></i>
      {/each}
    </div>
  {/if}
  <div class="card" class:leapt={joy !== undefined}>
    {#if joy}
      <div class="joy" aria-hidden="true" use:onstage></div>
    {:else if mascot}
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
    animation: fade 0.28s ease-out;
  }
  /* The order of the leave: the mascot first, then the card, the dimmed screen under them last. */
  .celebration.leaving {
    pointer-events: none;
    animation: clear 0.46s ease-in-out 0.34s both;
  }
  @keyframes clear {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }
  .leaving .card {
    animation: sink 0.4s cubic-bezier(0.45, 0, 0.7, 0.4) 0.16s both;
  }
  @keyframes sink {
    from {
      transform: none;
    }
    to {
      transform: translateY(18px) scale(0.92);
      opacity: 0;
    }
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
  /* The 3D mascot stands on the card's top edge, as wide as its canvas needs, over the confetti. */
  .card.leapt {
    margin-top: 6rem;
    padding-top: 0;
  }
  .joy {
    position: relative;
    display: grid;
    justify-content: center;
    height: 5.25rem;
    margin-inline: -4rem;
  }
  .joy :global([data-joy]) {
    position: absolute;
    left: 50%;
    bottom: -1.875rem;
    translate: -50% 0;
  }
  .joy :global([data-joy]) {
    animation: leap 0.62s cubic-bezier(0.22, 0.9, 0.3, 1) both;
    transform-origin: 50% 85%;
  }
  /* Out of the card, past its place, and down onto it. */
  @keyframes leap {
    0% {
      transform: translateY(72px) scale(0.35);
      opacity: 0;
    }
    25% {
      opacity: 1;
    }
    62% {
      transform: translateY(-30px) scale(1.06);
      animation-timing-function: cubic-bezier(0.5, 0, 0.7, 1);
    }
    100% {
      transform: none;
    }
  }
  .leaving .joy :global([data-joy]) {
    animation: dive 0.46s both;
  }
  @keyframes dive {
    0% {
      transform: none;
      animation-timing-function: cubic-bezier(0.3, 0, 0.4, 1);
    }
    34% {
      transform: translateY(-16px) scale(1.03);
      opacity: 1;
      animation-timing-function: cubic-bezier(0.55, 0, 0.85, 0.5);
    }
    100% {
      transform: translateY(78px) scale(0.3);
      opacity: 0;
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
    animation: fly 2.1s forwards;
  }
  @keyframes fly {
    0% {
      animation-timing-function: cubic-bezier(0.1, 0.7, 0.4, 1);
    }
    38% {
      transform: translate(calc(var(--dx) * 0.72), var(--up)) rotate(calc(var(--r) * 0.5));
      opacity: 1;
      animation-timing-function: cubic-bezier(0.5, 0, 0.8, 0.6);
    }
    100% {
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
