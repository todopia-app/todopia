<script module lang="ts">
  import { flushSync } from "svelte";

  interface Candidate {
    box: () => HTMLLabelElement | undefined;
    start: () => void;
  }

  /** Checkboxes whose completion rose in the current turn, resolved together before the next paint. */
  const pending: Candidate[] = [];
  let clickedBox: HTMLLabelElement | undefined;

  function flushMoments(): void {
    if (pending.length === 0) return;
    const items = pending.splice(0);
    const clicked = clickedBox;
    clickedBox = undefined;

    const modalOpen = document.querySelector('[aria-modal="true"]') !== null;
    const eligible = items.filter((item) => {
      const el = item.box();
      return !!el?.isConnected && (!modalOpen || el.closest('[aria-modal="true"]') !== null);
    });
    if (eligible.length === 0) return;

    const inOverlay = eligible.filter((item) => item.box()!.closest('[data-popover], [aria-modal="true"]') !== null);
    const winners =
      inOverlay.length > 0
        ? inOverlay
        : clicked && eligible.some((item) => item.box() === clicked)
          ? eligible.filter((item) => item.box() === clicked)
          : eligible;

    flushSync(() => {
      for (const item of winners) item.start();
    });
  }
</script>

<script lang="ts">
  // `label` is the accessible name only (a task row shows its own title next to the box).
  // Controlled: the box always shows `checked`, so a refused change snaps back. `tone` colours the
  // unchecked border (a priority: softened to 65% at rest, full on hover); the checked box is always the primary fill. `mark="cross"` (a won't-do task, Won't do
  // 2026-11-22, spec §5.4): checked, the box keeps its resting surface and corner and shows a ✕ in the muted ink, drawn in
  // the check's place (so it takes every shape a theme gives the box); it never plays the completion moment.
  import { untrack } from "svelte";
  import { loadedMoments, loadMoments } from "./moments-chunk";
  import { COMPLETE_MS } from "./motion";

  let {
    checked,
    label,
    tone,
    tabindex,
    flash,
    mark = "check",
    onchange,
  }: {
    checked: boolean;
    label: string;
    tone?: "red" | "amber" | "blue";
    /** `-1` takes the box out of the Tab order (the calendar's off-screen days). */
    tabindex?: -1;
    /**
     * Its rising edge (false or undefined -> true) plays the completion once, also on a box that
     * stays unchecked (a series' occurrence completed: the box shows filled and checked for the
     * moment, then unchecked again) and on a box that mounts with it true.
     */
    flash?: boolean;
    /** What a checked box shows: the check (done) or the ✕ (won't do). The input carries it as `data-mark`. */
    mark?: "check" | "cross";
    onchange: (checked: boolean) => void;
  } = $props();

  function onChange(e: Event & { currentTarget: HTMLInputElement }) {
    const input = e.currentTarget;
    const pressed = box;
    clickedBox = pressed;
    setTimeout(() => {
      if (clickedBox === pressed) clickedBox = undefined;
    }, 0);
    onchange(input.checked);
    input.checked = checked;
  }

  /** The eight rays, offset 22.5 deg from the axes. */
  const RAYS = Array.from({ length: 8 }, (_, i) => 22.5 + 45 * i);

  // The completion moment ("Sparks", spec 2026-11-18-completion-moment §1) plays for `COMPLETE_MS`
  // on the unchecked -> checked change of a mounted box (never on a box that mounts checked, never on
  // un-checking, which stops it) and on `flash`'s rising edge. Both in one update play once, and a
  // rise while it plays does not restart it. A cross box never plays (a won't do is no completion).
  let completing = $state(false);
  /** The moment's name, read from the theme's `--moment` when one starts: `rays` (the default) is the box's own; any
   * other is a theme's (`moments.ts`), drawn over the page instead of the rays and the spring. */
  let moment = $state("rays");
  let box: HTMLLabelElement | undefined;
  let wasChecked: boolean | undefined; // undefined until the first run: a box that mounts checked is not completing
  let wasFlash = false; // a box that mounts with `flash` plays it
  let timer: ReturnType<typeof setTimeout> | undefined;
  function startMoment() {
    if (untrack(() => completing)) return;
    moment = (box && getComputedStyle(box).getPropertyValue("--moment").trim()) || "rays";
    completing = true;
    timer = setTimeout(() => (completing = false), COMPLETE_MS);
  }

  $effect.pre(() => {
    const on = checked;
    const flashing = flash === true;
    const rose = mark !== "cross" && ((on && wasChecked === false) || (flashing && !wasFlash));
    const unchecked = !on && wasChecked === true;
    wasChecked = on;
    wasFlash = flashing;
    if (unchecked) {
      clearTimeout(timer);
      completing = false;
    } else if (rose && !untrack(() => completing)) {
      if (pending.length === 0) queueMicrotask(flushMoments);
      pending.push({ box: () => box, start: startMoment });
    }
  });
  $effect(() => () => clearTimeout(timer));

  // A theme's moment plays from its lazy chunk (preloaded at idle): loaded, in the flush that starts the moment, so the
  // box is never painted checked without it (a frame of the box's own fill, then the moment over it, read as two
  // completions); not yet, from the load if it lands within 150 ms (late is worse than none), and a failed load is tried
  // again next time (`moments-chunk.ts`).
  $effect(() => {
    if (!completing || !box || moment === "rays") return;
    const el = box;
    const name = moment;
    const ready = loadedMoments();
    if (ready) {
      ready.playMoment(name, el);
      return;
    }
    const at = performance.now();
    loadMoments().then(
      (m) => void (performance.now() - at < 150 && m.playMoment(name, el)),
      () => {}, // the moment is dropped; the next completion loads again
    );
  });
</script>

<!-- A label, so a press on the extended touch area (see `.box::before`) reaches the input. The rays
     exist only while completing (no DOM at rest); `flash` holds the fill on a box that is unchecked. -->
<label bind:this={box} class="box" class:completing class:own={moment !== "rays"} class:flash={completing && !checked} style:--tone={tone ? `color-mix(in oklch, var(--pop-${tone}-ink) 65%, transparent)` : undefined} style:--tone-hover={tone ? `var(--pop-${tone}-ink)` : undefined} style:--ray={tone ? `var(--pop-${tone}-ink)` : undefined}>
  <input type="checkbox" class="check" aria-label={label} {checked} {tabindex} data-mark={mark} onchange={onChange} />
  <svg class="mark" class:cross={mark === "cross"} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    {#if mark === "cross"}<path d="M17 7 7 17M7 7l10 10" />{:else}<polyline points="20 6 9 17 4 12" pathLength="1" />{/if}
  </svg>
  {#if completing && moment === "rays"}
    <span class="rays" aria-hidden="true">
      {#each RAYS as angle, i (angle)}<span class="ray" class:alt={i % 2 === 1} style:rotate="{angle}deg"></span>{/each}
    </span>

  {/if}
</label>

<style>
  .box {
    position: relative;
    display: inline-flex;
    flex: none;
  }
  .check {
    appearance: none;
    flex: none;
    box-sizing: border-box;
    width: 1.125rem;
    height: 1.125rem;
    margin: 0;
    border: 1.25px solid var(--tone, color-mix(in oklch, var(--muted-foreground) 48%, transparent));
    /* A rounded square (Loam's --radius-sm, 1rem, would make a circle of it), or the theme's own corner. */
    border-radius: var(--radius-check);
    background: var(--input);
    cursor: var(--cursor-hand);
    transition:
      background-color var(--transition-duration-fast) var(--ease-out),
      border-color var(--transition-duration-fast) var(--ease-out);
  }
  .check:checked {
    border-color: var(--primary);
    background-color: var(--primary);
  }
  /* The check is Feather's, drawn in `--primary-foreground`; a box that is not checked hides it. */
  .mark {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    padding: 0.1875rem;
    box-sizing: border-box;
    pointer-events: none;
    color: var(--primary-foreground);
    visibility: hidden;
  }
  .mark polyline {
    /* The gap is longer than the path, so a fully hidden stroke leaves no round-cap dot at its start. */
    stroke-dasharray: 1 1.01;
    stroke-dashoffset: 0;
  }
  .check:checked + .mark {
    visibility: visible;
  }
  /* A won't-do box: not the done fill; its resting border and surface, the ✕ in the same muted ink. `--cross-ink` (inherited,
     like `--tone`) lets a surface that is not the theme's give it its own: a cover photo's light ink. */
  .check[data-mark="cross"]:checked {
    border-color: var(--cross-ink, var(--muted-foreground));
    background-color: var(--input);
  }
  .mark.cross {
    color: var(--cross-ink, var(--muted-foreground));
  }
  @media (hover: hover) and (pointer: fine) {
    .check:not(:checked):hover {
      border-color: var(--tone-hover, var(--tone, var(--foreground)));
      background-color: color-mix(in oklab, var(--tone-hover, var(--tone, var(--foreground))) 10%, var(--input));
    }
  }
  /* The flash (after the hover rule, which it beats on a tie): an unchecked box shows filled and
     checked for the moment. Not motion, so also under reduced motion. */
  .box.flash .check {
    border-color: var(--primary);
    background-color: var(--primary);
  }
  .flash .mark {
    visibility: visible;
  }
  @media (pointer: coarse) {
    .check {
      width: 1.375rem;
      height: 1.375rem;
    }
    /* A 44px touch target around the 22px box: an inset pseudo-element of the label (no layout
       shift), and a press on a label goes to its input. */
    .box::before {
      content: "";
      position: absolute;
      inset: -0.6875rem;
    }
  }
  /* The rays, centred on the box (out of flow: no layout shift). A ray at rest is its end state
     (transparent), so nothing shows between its animation's end and the class's removal. */
  .rays {
    display: none;
    position: absolute;
    top: 50%;
    left: 50%;
    pointer-events: none;
  }
  .ray {
    position: absolute;
    width: 2px;
    height: 6px;
    margin: -3px 0 0 -1px;
    border-radius: 2px;
    /* A priority's full ink (`--ray`, set with `tone`; a surface may give its own), else the border's tone. */
    background: var(--ray, var(--tone, var(--primary)));
    opacity: 0;
  }
  .ray.alt {
    background: var(--brand);
  }
  /* The coarse box is 22 px: the rays keep their distance to its edge. */
  @media (pointer: coarse) {
    .rays {
      scale: calc(22 / 18);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .check {
      transition: none;
    }
  }
  /* No layout shift: only `transform`, `opacity` and the stroke change. Reduced motion gets the end
     state. The timings are the playground's variant 4 (docs/design/completion-moment); the longest,
     a ray's 70 + 460 ms, ends within `COMPLETE_MS` (540). */
  @media (prefers-reduced-motion: no-preference) {
    /* A theme's own moment replaces the spring too (it draws over the box). */
    .completing:not(.own) {
      animation: spring 460ms ease-in-out;
    }
    .completing .mark polyline {
      animation: draw 240ms var(--ease-out) 100ms backwards;
    }
    .rays {
      display: block;
    }
    /* `rotate` (inline, per ray) applies before `transform`: each ray travels along its own angle. */
    .ray {
      animation: ray 460ms cubic-bezier(0.15, 0.75, 0.35, 1) 70ms backwards;
    }
  }
  @keyframes spring {
    0% {
      transform: scale(1);
    }
    18% {
      transform: scale(0.8);
    }
    50% {
      transform: scale(1.2);
    }
    72% {
      transform: scale(0.95);
    }
    88% {
      transform: scale(1.03);
    }
    100% {
      transform: scale(1);
    }
  }
  @keyframes draw {
    from {
      stroke-dashoffset: 1;
    }
  }
  @keyframes ray {
    from {
      transform: translateY(-10px) scaleY(1);
      opacity: 1;
    }
    to {
      transform: translateY(-21px) scaleY(0.2);
      opacity: 0;
    }
  }
</style>
