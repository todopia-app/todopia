<script lang="ts">
  // The top bar's 3D theme mascot (spec 2026-11-30-app-mascot-design). Small in the bar: its eyes follow the pointer,
  // a click hops it, a drag spins it (the engine's own play). A press held still for 450 ms (or a held Enter, or
  // `play()`) lifts it into the big mode: laid out once at its whole canvas and drawn small by a transform, which then
  // animates to none; going home is the reverse, with no overshoot. Layout swaps happen with transitions off. The
  // big mode closes on a press outside its play zone, Esc, or the mouse out of the zone for 600 ms. A lazy chunk
  // (`mascot-chunk.ts`); the engine (`lib/mascot`) is imported on mount.
  import { onDestroy, onMount, untrack } from "svelte";
  import { t } from "../lib/core/i18n";
  import type { MascotHandle } from "../lib/mascot/index";
  import type { MascotLightingChoice } from "../lib/model/settings";
  import { bigFrame, homeBox, inPlayZone, inTouchZone, isSpin, OVERHANG, SMALL, shrinkTransform, wideBox, type Box } from "./mascot-geometry";

  type EngineModule = typeof import("../lib/mascot/index");

  let {
    sounds,
    lighting,
    logoSrc = "/logo.webp",
    still = false,
    loadEngine = () => import("../lib/mascot/index"),
    allowSoftwareGL = false,
    onfallback,
  }: {
    sounds: boolean;
    lighting: MascotLightingChoice;
    logoSrc?: string;
    /** `logoSrc` is the small mascot's own picture, as large as its canvas (`MascotSlot`). */
    still?: boolean;
    loadEngine?: () => Promise<EngineModule>;
    /** Mount on a software WebGL too (the component tests' headless browser); the app never does. */
    allowSoftwareGL?: boolean;
    /** Called when 3D cannot mount (no WebGL, software WebGL, or failed import) and the static logo stays. */
    onfallback?: () => void;
  } = $props();

  const HOLD_MS = 450;
  const LEAVE_MS = 600;
  /** The close's end when no transition end arrives (it runs 380 ms). */
  const HOME_FALLBACK_MS = 520;
  /** Small, the stage sits on the 28 px slot: (28 − 46) / 2. */
  const SMALL_OFFSET = (28 - SMALL) / 2;

  let slot: HTMLSpanElement | undefined = $state();
  let stage: HTMLDivElement | undefined = $state();
  let engine = $state.raw<EngineModule>();
  let handle = $state.raw<MascotHandle | null>(null);
  /** The theme the mascot wears. */
  let shownTheme: string | null | undefined;
  let ready = $state(false);
  /** No WebGL or no engine: the logo alone, no stage to press (review I4). */
  let failed = $state(false);
  /** Laid out at the whole canvas (true from the lift until the close's end). */
  let big = $state(false);
  /** Shown big (the transform's target). */
  let open = $state(false);
  /** Transitions off while the layout swaps. */
  let snap = $state(false);
  /** Pressed since the pointer came over the small mascot: its sounds may play (hover never sounds in the bar). */
  let pressed = $state(false);
  let pausedByPress = $state(false);
  let pausedByFrame = $state(false);
  let home = $state<Box>({ x: 0, y: 0, s: SMALL });
  let view = $state({ w: 1280, h: 800 });

  const frame = $derived(bigFrame(home, view));
  const wide = $derived(wideBox(frame));
  const shrinkTo = $derived(big && !open ? shrinkTransform(home, wide, frame) : "none");

  let disposed = false;
  let reported = false;
  let holdTimer = 0;
  let closeTimer = 0;
  let homeTimer = 0;
  let swapFrame = 0;
  let downX = 0;
  let downY = 0;
  let grabbing = false;
  let returnFocus: HTMLElement | null = null;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const themeId = () => document.documentElement.dataset.theme ?? null;

  function report(what: string, cause?: unknown) {
    if (reported) return;
    reported = true;
    console.error(`mascot: ${what}`, cause);
  }

  function measure() {
    if (!slot) return;
    home = homeBox(slot.getBoundingClientRect());
    view = { w: window.innerWidth, h: window.innerHeight };
  }

  function mountEngine(m: EngineModule) {
    if (disposed || !stage) return;
    handle?.dispose();
    handle = null;
    // The new canvas is empty until its shaders are compiled: the logo covers the wait.
    ready = false;
    const h = m.mountMascot3D(stage, (shownTheme = themeId()), () => (ready = true), {
      lighting,
      compact: !open,
      idleStopMs: 2000,
      fitHeight: big ? frame.s : undefined,
      powerPreference: "low-power",
      onContextLost: () => {
        // The canvas is blank until restored: the logo shows meanwhile (review I5).
        ready = false;
        if (open) close();
        report("the WebGL context was lost: the logo shows until it is restored");
      },
      onContextRestored: () => {
        if (engine) mountEngine(engine);
      },
    });
    if (h === null) {
      failed = true;
      report("no WebGL: the logo stays");
    }
    handle = h;
  }

  onMount(() => {
    measure();
    // The mount (a WebGL context, the studio, the shaders) is one long task: it waits for an idle period of its own,
    // not the import's callback (review I9).
    const idle = (cb: () => void) =>
      window.requestIdleCallback ? window.requestIdleCallback(cb, { timeout: 2000 }) : window.setTimeout(cb, 300);
    loadEngine().then(
      async (m) => {
        // No GPU (a CPU rasterizer): the mount would freeze the app for a second and every frame would be slow.
        // The logo stays, quietly: a capability, not a failure.
        if (!allowSoftwareGL && m.isSoftwareWebGL()) {
          failed = true;
          return;
        }
        // Its theme first: mounted before that, it would show as the default's mascot and change.
        await m.loadMascotTheme(themeId() ?? "").catch((e: unknown) => report("its theme did not load: the default's shows", e));
        idle(() => {
          if (!disposed) engine = m;
        });
      },
      (e: unknown) => {
        failed = true;
        report("the engine did not load: the logo stays", e);
      },
    );
    // Building a theme's mascot can hold a frame: while the landing glides to the framed demo (`data-moving` on the frame,
    // same origin) it waits for the end.
    const themes = new MutationObserver(() => {
      if (window.frameElement?.hasAttribute("data-moving")) return;
      if (handle && themeId() !== shownTheme) handle.setTheme((shownTheme = themeId()));
    });
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    if (window.frameElement) themes.observe(window.frameElement, { attributes: true, attributeFilter: ["data-moving"] });
    // In the landing's framed demo: paused while the frame is out of the landing's view (same origin).
    let frameSeen: IntersectionObserver | undefined;
    const host = window.frameElement;
    if (host) {
      frameSeen = new IntersectionObserver((entries) => (pausedByFrame = !(entries.at(-1)?.isIntersecting ?? true)));
      frameSeen.observe(host);
    }
    return () => {
      themes.disconnect();
      frameSeen?.disconnect();
    };
  });

  // The engine, and again on a lighting change (a re-mount: the engine takes its lighting at mount).
  $effect(() => {
    const m = engine;
    void lighting;
    if (m) untrack(() => mountEngine(m));
  });
  $effect(() => handle?.setMusicAllowed(open));
  $effect(() => handle?.setSoundAllowed(sounds && (open || pressed)));
  $effect(() => handle?.setFitHeight(big ? frame.s : null));
  $effect(() => handle?.setCompact(!open));
  $effect(() => handle?.setPaused(pausedByPress || pausedByFrame));
  $effect(() => {
    if (failed) onfallback?.();
  });

  onDestroy(() => {
    disposed = true;
    handle?.dispose();
    handle = null;
    clearTimeout(holdTimer);
    clearTimeout(closeTimer);
    clearTimeout(homeTimer);
    cancelAnimationFrame(swapFrame);
  });

  /** Runs `swap` with transitions off, then turns them back on once that frame is painted. */
  function swapLayout(swap: () => void, then?: () => void) {
    cancelAnimationFrame(swapFrame);
    snap = true;
    swap();
    swapFrame = requestAnimationFrame(() => {
      swapFrame = requestAnimationFrame(() => {
        swapFrame = 0;
        if (!reducedMotion.matches) snap = false;
        then?.();
      });
    });
  }

  function lift() {
    clearTimeout(homeTimer);
    holdTimer = 0;
    measure();
    swapLayout(
      () => (big = true),
      () => (open = true),
    );
  }

  function stay() {
    clearTimeout(closeTimer);
    closeTimer = 0;
  }

  function goHome() {
    clearTimeout(homeTimer);
    if (!open && big) swapLayout(() => (big = false));
  }

  function close(restoreFocus = true) {
    stay();
    // Pressed belongs to the small mascot under the pointer: after a big session the bar is quiet again (review I2).
    pressed = false;
    if (!big) return;
    // A close before the lift's frames ran cancels the lift (its `then` would open it again).
    cancelAnimationFrame(swapFrame);
    if (!reducedMotion.matches) snap = false;
    open = false;
    // The themes' music lingers after play on the landing: here it ends with it.
    handle?.hush();
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
    clearTimeout(homeTimer);
    if (reducedMotion.matches) goHome();
    else homeTimer = window.setTimeout(goHome, HOME_FALLBACK_MS);
  }

  function leave() {
    if (grabbing || !open || closeTimer) return;
    closeTimer = window.setTimeout(close, LEAVE_MS);
  }

  /** Opens the big mode and focuses the mascot (`mascot.play`); Esc gives the focus back. */
  export function play() {
    if (!ready || failed) return;
    const active = document.activeElement;
    returnFocus = active instanceof HTMLElement && active !== stage ? active : null;
    if (!big) lift();
    stage?.focus({ preventScroll: true });
  }

  function onStageDown(e: PointerEvent) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    // A phone has no leaving and the canvas covers most of it: a tap off the frame closes the big mode (review I7).
    if (open && e.pointerType !== "mouse" && !inTouchZone({ x: e.clientX, y: e.clientY }, frame)) {
      close();
      return;
    }
    pressed = true;
    grabbing = true;
    stay();
    if (!big && ready) {
      downX = e.clientX;
      downY = e.clientY;
      clearTimeout(holdTimer);
      holdTimer = window.setTimeout(liftByHold, HOLD_MS);
    }
  }

  /** The long press opens the big mode and nothing else (owner 2026-11-30): its release is no click, no hop, no sound. */
  function liftByHold() {
    handle?.cancelPress();
    lift();
  }

  function onStageLeave() {
    if (big) return;
    pressed = false;
    // In the bar the theme's music ends as soon as the pointer leaves (a held spin: at its release).
    if (!grabbing) handle?.hush();
  }

  function onWindowMove(e: PointerEvent) {
    // Let go where the page did not hear it (the engine does the same).
    if (grabbing && e.pointerType === "mouse" && !(e.buttons & 1)) onWindowUp(e);
    if (holdTimer && isSpin(e.clientX - downX, e.clientY - downY)) {
      clearTimeout(holdTimer);
      holdTimer = 0;
    }
    // Nothing "leaves" on touch: a tap outside or Esc closes it there.
    if (open && !grabbing && e.pointerType === "mouse") {
      if (inPlayZone({ x: e.clientX, y: e.clientY }, frame)) stay();
      else leave();
    }
  }

  function onWindowUp(e: PointerEvent) {
    clearTimeout(holdTimer);
    holdTimer = 0;
    const wasGrabbing = grabbing;
    grabbing = false;
    pausedByPress = false;
    // A release off the small mascot ends its sound; a click on it keeps it until the pointer leaves (review I1).
    const r = stage?.getBoundingClientRect();
    const onIt = r !== undefined && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (wasGrabbing && !big && !onIt) {
      pressed = false;
      handle?.hush();
    }
    // The long press's release is a user gesture: let the big mode's music resume its audio context.
    if (wasGrabbing && open) handle?.setMusicAllowed(true);
  }

  function onWindowDownCapture(e: PointerEvent) {
    // A press elsewhere while small is a gesture of the app (a calendar drag): the mascot holds still until release.
    if (!big && stage && !stage.contains(e.target as Node)) pausedByPress = true;
  }

  function onScrimDown(e: PointerEvent) {
    // A press inside the zone is play (a prop, a spin's start), not a close; on touch the zone is the frame.
    const p = { x: e.clientX, y: e.clientY };
    if (e.pointerType === "mouse" ? !inPlayZone(p, frame) : !inTouchZone(p, frame)) close();
  }

  function onWindowFocusIn(e: FocusEvent) {
    // The focus moving elsewhere (a dialog, ⌘K, the sidebar) closes the big mode, keeping that focus (review C1).
    if (open && stage && !stage.contains(e.target as Node)) close(false);
  }

  function onStageKeyDown(e: KeyboardEvent) {
    // The engine hops on Enter / Space itself; a held Enter lifts the mascot.
    if (e.key === "Enter" && !e.repeat && !big && ready) {
      clearTimeout(holdTimer);
      holdTimer = window.setTimeout(() => {
        returnFocus = null;
        lift();
      }, HOLD_MS);
    }
  }

  function onStageKeyUp(e: KeyboardEvent) {
    if (e.key === "Enter") {
      clearTimeout(holdTimer);
      holdTimer = 0;
    }
  }

  function onWindowKey(e: KeyboardEvent) {
    // In the capture phase on window: prevented before the shell's own Esc (a panel, the selection) sees it (review I3).
    if (e.key === "Escape" && open) {
      close();
      e.preventDefault();
    }
  }

  function onTransitionEnd(e: TransitionEvent) {
    // The glow (::before) runs its own transform transition: only the stage's own counts.
    if (e.target === stage && !e.pseudoElement && e.propertyName === "transform") goHome();
  }
</script>

<svelte:window
  onpointermove={onWindowMove}
  onpointerup={onWindowUp}
  onpointercancel={onWindowUp}
  onpointerdowncapture={onWindowDownCapture}
  onkeydowncapture={onWindowKey}
  onfocusincapture={onWindowFocusIn}
  onresize={measure}
/>

<span class="slot" bind:this={slot}>
  <img class="logo" class:still class:faded={ready} data-mascot-logo src={logoSrc} alt="" width="20" height="20" />
</span>
{#if !failed}
<div class="scrim" class:open data-mascot-scrim onpointerdown={onScrimDown} aria-hidden="true"></div>
<div
  class="stage"
  class:big
  class:open
  class:ready
  class:snap
  data-mascot-stage
  bind:this={stage}
  style:position={big ? "fixed" : "absolute"}
  style:left="{big ? wide.x : SMALL_OFFSET}px"
  style:top="{big ? wide.y : SMALL_OFFSET}px"
  style:width="{big ? wide.s : SMALL}px"
  style:height="{big ? wide.s : SMALL}px"
  style:transform={shrinkTo}
  style:--frame-inset="{big ? (OVERHANG / (1 + 2 * OVERHANG)) * 100 : -OVERHANG * 100}%"
  role="button"
  tabindex="0"
  aria-label={t("Play with mascot")}
  onpointerdown={onStageDown}
  onpointerleave={onStageLeave}
  onkeydown={onStageKeyDown}
  onkeyup={onStageKeyUp}
  oncontextmenu={(e) => e.preventDefault()}
  ontransitionend={onTransitionEnd}
></div>
{/if}

<style>
  .slot {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    pointer-events: none;
  }
  .logo {
    width: 20px;
    height: 20px;
    transition: opacity 240ms ease;
  }
  .logo.faded {
    opacity: 0;
  }
  /* The canvas's own box below. It goes only once the live one is there, so the two never thin out together. */
  .logo.still {
    position: absolute;
    left: -27.4px;
    top: -27.4px;
    width: 82.8px;
    height: 82.8px;
    max-width: none;
    transition: opacity 120ms ease 320ms;
  }

  /* Small, the stage makes no layer: dialogs, menus and toasts cover it (review C1). Big, it rises to the mascot's. */
  .stage {
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    /* No focus ring, ever (owner 2026-11-30): the mascot answers a key itself (it hops, Enter held lifts it). */
    outline: none;
    border-radius: var(--radius-control);
    transform-origin: 0 0;
    will-change: transform;
    /* Going home: no overshoot (it threw the mascot past its place), a soft settle into the logo's spot. */
    transition: transform 380ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  /* Lifting out: a little spring. */
  .stage.open {
    transition: transform 420ms cubic-bezier(0.2, 0.9, 0.25, 1.15);
  }
  .stage.big {
    z-index: calc(var(--z-mascot) + 1);
  }
  .stage.snap {
    transition: none;
  }
  /* The theme's own hand over the mascot and its props (system grab cursors would undo a theme's pointer). */
  .stage:global(.is-over-mascot),
  .stage:global(.is-over-prop),
  .stage:global(.is-grabbing) {
    cursor: var(--cursor-hand, pointer);
  }
  /* Small, the canvas overhangs the stage by 40 % per side without taking clicks; big, the stage is the canvas. */
  .stage :global(canvas) {
    position: absolute;
    left: -40%;
    top: -40%;
    width: 180%;
    height: 180%;
    display: block;
    pointer-events: none;
    opacity: 0;
    transition: opacity 320ms ease;
  }
  .stage.big :global(canvas) {
    left: 0;
    top: 0;
    width: 100%;
    height: 100%;
  }
  .stage.ready :global(canvas) {
    opacity: 1;
  }
  /* A soft light behind the frame in the theme's highlight: it lifts the mascot off the page without a card. */
  .stage::before {
    content: "";
    position: absolute;
    inset: calc(var(--frame-inset) - 9%);
    border-radius: 50%;
    background: radial-gradient(closest-side, color-mix(in oklch, var(--primary) 22%, transparent), transparent);
    opacity: 0;
    transform: scale(0.6);
    transition:
      opacity 360ms ease,
      transform 420ms ease;
    pointer-events: none;
  }
  .stage.open::before {
    opacity: 1;
    transform: scale(1);
  }

  .scrim {
    position: fixed;
    inset: 0;
    z-index: var(--z-mascot);
    background: transparent;
    pointer-events: none;
    transition: background-color 320ms ease;
  }
  .scrim.open {
    pointer-events: auto;
    background: color-mix(in oklch, var(--background) 30%, transparent);
  }
</style>
