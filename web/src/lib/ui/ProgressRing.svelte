<script lang="ts">
  import { untrack } from "svelte";

  // A 14 px progress ring (UX polish 2026-11-19, the calendar's day progress; UX polish 2, also a task's subtasks):
  // the share `done / total`, clockwise. All done = closed: filled with the highlight (`--brand`) and a check.
  // Drawn as a rounded square whose corner is half the theme's control corner (`--radius-control`, clamped by SVG to
  // the half side): a circle from 12 o'clock under a pill theme, a small square from its top left under a square one
  // (themes spec; Paper round 2). `pathLength` makes the share independent of the corner.
  // Closing it while mounted pops it once and calls `onclose`; one that mounts closed shows it still. Under reduced
  // motion nothing moves. `class` names the root for its owner; `label` is its accessible name (`role="img"`).
  // A theme's `--ring-cap` image sits over 12 o'clock (Christmas: a bauble's cap and hook; Halloween: a pumpkin's stem);
  // its `--ring-done` image marks a closed ring in place of the check (`--ring-check: 0`; Halloween: a carved face).
  let { done, total, label, title, class: klass = "", onclose }: { done: number; total: number; label: string; title?: string; class?: string; onclose?: () => void } = $props();

  const closed = $derived(total > 0 && done === total);
  let wasClosed = untrack(() => closed);
  let popping = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const now = closed;
    untrack(() => {
      if (now && !wasClosed) {
        popping = true;
        onclose?.();
        clearTimeout(timer);
        timer = setTimeout(() => (popping = false), 600);
      }
      wasClosed = now;
    });
  });
  $effect(() => () => clearTimeout(timer));
</script>

<span class="progress-ring {klass}" class:closed class:popping {title} role="img" aria-label={label}>
  <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true">
    <rect class="ring-track" x="1.5" y="1.5" width="11" height="11" />
    <rect class="ring-fill" x="1.5" y="1.5" width="11" height="11" pathLength="100" stroke-dasharray="100" stroke-dashoffset={100 * (1 - done / total)} />
    {#if closed}<polyline class="ring-check" points="4.4 7.2 6.3 9 9.7 5.3" />{/if}
  </svg>
</span>

<style>
  .progress-ring {
    position: relative;
    display: inline-flex;
    flex: none;
    /* Concentric with the drawn ring (its corner plus the 1.5 px margin): an owner's backdrop disc follows the shape. */
    border-radius: calc(var(--radius-control) / 2 + 1.5px);
  }
  svg {
    overflow: visible;
  }
  /* A theme's cap over 12 o'clock (`--ring-cap`: an image 14 x 5 px whose bottom 2 px overlap the ring's top; `none` here). */
  .progress-ring::before {
    content: "";
    position: absolute;
    top: -3px;
    left: 0;
    width: 14px;
    height: 5px;
    background: var(--ring-cap) center / 14px 5px no-repeat;
    pointer-events: none;
  }
  rect {
    fill: none;
    stroke-width: 1.75;
    rx: calc(var(--radius-control) / 2);
  }
  .ring-track {
    stroke: var(--border);
  }
  .ring-fill {
    stroke: var(--brand);
    /* A rect's outline starts at its top edge after the top-left corner, clockwise: 12 o'clock on a circle. */
    stroke-linecap: round;
  }
  .closed .ring-fill {
    fill: var(--brand);
  }
  /* A theme's own mark on a closed ring (`--ring-done`, an image 14 x 14 px over the filled ring; none here). */
  .closed::after {
    content: "";
    position: absolute;
    inset: 0;
    background: var(--ring-done) center / 14px 14px no-repeat;
    pointer-events: none;
  }
  .ring-check {
    opacity: var(--ring-check);
    fill: none;
    stroke: var(--brand-foreground);
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  @media (prefers-reduced-motion: no-preference) {
    .ring-fill {
      transition:
        stroke-dashoffset 400ms var(--ease-out),
        fill 200ms var(--ease-out) 300ms;
    }
    .popping {
      animation: pop 600ms var(--ease-out);
    }
    .popping .ring-check {
      stroke-dasharray: 8;
      animation: draw 300ms var(--ease-out) 300ms backwards;
    }
    .popping::after {
      animation: light 300ms var(--ease-out) 300ms backwards;
    }
  }
  @keyframes pop {
    0% {
      transform: scale(1);
    }
    45% {
      transform: scale(1.35);
    }
    100% {
      transform: scale(1);
    }
  }
  @keyframes light {
    from {
      opacity: 0;
      transform: scale(0.6);
    }
  }
  @keyframes draw {
    from {
      stroke-dashoffset: 8;
    }
    to {
      stroke-dashoffset: 0;
    }
  }
</style>
