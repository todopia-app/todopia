<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { Commands } from "../../commands";
  import { Button, Dialog, Icon, IconButton } from "../../ui";
  import { APP, viewOf, type Zoom } from "./camera";
  import { TOUR_SCENES, type TourScene } from "./scenes";

  // The welcome tour (onboarding spec §3, owner 2026-12-23): the landing's window in a modal. Tabs over the real app, which plays
  // one scene after another (`/app/demo#scene=<id>` in a frame, `src/app/demo/scenes`) in the theme on screen; a picked tab plays
  // at once. It is to be watched: the frame takes no press, or a person would add tasks to a demo and lose them. Every way of
  // closing it (Start planning, ×, Esc, the scrim, a scene's button) runs `onboarding.done` first, then `onclose`, then the button's command.
  let { commands, theme, onclose }: { commands: Commands; theme: string; onclose: () => void } = $props();

  const titleId = $props.id();
  const panelId = `${titleId}-panel`;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Followed while the tour is open: a tablet turns, a window grows.
  const phone = new MediaQuery("max-width: 767.98px");
  const scenes = $derived(TOUR_SCENES.filter((s) => !phone.current || !s.wide));
  // The scenes play in the theme the tour opened in; the Shortcuts one tries another on.
  const look = untrack(() => theme);
  const other = look === "blossom" ? "nordic" : "blossom";
  const ZOOM_MS = 900;
  /** The frame before fades under the new one this long, then goes. */
  const FADE_MS = 320;

  /** A scene in its own frame: `shown` on the stage, `coming` loading behind it. */
  interface Frame {
    key: number;
    scene: TourScene;
    ready: boolean;
  }
  let frames = $state.raw<Frame[]>([]);
  let shown = $state<number>();
  let coming: number | undefined;
  const els: Record<number, HTMLIFrameElement> = {};
  let nextKey = 0;

  let scene = $state.raw(TOUR_SCENES[0]!);
  let step = $state(0);
  let playing = $state(false);
  let stage = $state<HTMLDivElement>();
  let tablist = $state<HTMLDivElement>();
  const cta = $derived(scene.cta && commands.available(scene.cta.command) ? scene.cta : undefined);
  /** The picture of the first scene, until its frame is there: recorded in the two default themes only. */
  const poster = $derived(look === "light" || look === "dark" ? `/landing/demo-${look}${phone.current ? "-phone" : ""}.webp` : undefined);

  /** What of the scene on the stage is over: the scene, and the light filling its tab. Both, and the next one comes. */
  let past = { scene: false, light: false };
  /** The stage waits for a frame: the first one, a picked one, or the next one when the last is over. */
  let waiting = true;
  let timers: ReturnType<typeof setTimeout>[] = [];

  const shownEl = () => (shown === undefined ? undefined : els[shown]);
  const tell = (what: "play" | "stop") => shownEl()?.contentWindow?.postMessage(what, location.origin);

  // The camera (`camera.ts`): where the frame stands, by its transform alone.
  let pan = 0;
  let goal = 0;
  let zoomed: Zoom | null = null;
  let gliding = 0;
  /** The styles of the scene's page; none while its document is empty (still loading). */
  const pageStyle = (el: HTMLIFrameElement) => el.contentDocument?.querySelector<HTMLElement>(":root")?.style;
  function place() {
    const el = shownEl();
    if (!el || !stage) return;
    const [w, h] = [stage.clientWidth, stage.clientHeight];
    const v = viewOf(w, h, pan, zoomed);
    let { left, top } = v;
    // The calendar's edges on whole device pixels: between two, the cards under its sticky rows and hours show as a thin line.
    const edge = el.contentDocument?.querySelector('[aria-label="Calendar"] .ribbon')?.getBoundingClientRect();
    if (edge) {
      const on = stage.getBoundingClientRect();
      const over = (px: number) => px - Math.round(px * devicePixelRatio) / devicePixelRatio;
      left += over(on.left - left + edge.left * v.scale);
      top += over(on.top - top + edge.top * v.scale);
    }
    el.style.transform = `translate(${-left}px, ${-top}px) scale(${v.scale})`;
    // The scene's keys keep their size and their place on the stage (`scenes/stage.css`).
    const keys = pageStyle(el);
    keys?.setProperty("--scene-middle", `${(left + w / 2) / v.scale}px`);
    keys?.setProperty("--scene-bottom", `${APP.height - (top + h) / v.scale}px`);
    keys?.setProperty("--scene-scale", String(1 / v.k));
  }
  function ease(ms: number) {
    const el = shownEl();
    if (!el) return;
    el.style.setProperty("--zoom-ms", `${ms}ms`);
    pageStyle(el)?.setProperty("--scene-zoom-ms", `${ms}ms`);
  }
  function zoom(to: Zoom | null) {
    if (!to && !zoomed) return;
    cancelAnimationFrame(gliding);
    gliding = 0;
    zoomed = to;
    pan = goal;
    ease(ZOOM_MS);
    place();
  }
  function glide() {
    pan += (goal - pan) * 0.14;
    place();
    gliding = Math.abs(goal - pan) > 0.5 ? requestAnimationFrame(glide) : 0;
  }
  function lookAt(x: number) {
    goal = x;
    if (zoomed) return;
    ease(0);
    if (!gliding) gliding = requestAnimationFrame(glide);
  }

  /** Loads a scene behind the one on the stage. */
  function load(s: TourScene) {
    const old = coming;
    coming = nextKey++;
    frames = [...frames.filter((f) => f.key !== old), { key: coming, scene: s, ready: false }];
  }
  /** The scene `by` tabs from this one, round the row. */
  const beside = (by: number) => scenes[(scenes.indexOf(scene) + by + scenes.length) % scenes.length]!;
  /** Puts the loaded scene on the stage, once the one there is over. */
  function show() {
    const next = frames.find((f) => f.key === coming);
    if (!waiting || !next?.ready) return;
    const last = shown;
    waiting = false;
    coming = undefined;
    shown = next.key;
    scene = next.scene;
    step = 0;
    past = { scene: false, light: false };
    cancelAnimationFrame(gliding);
    gliding = 0;
    zoomed = null;
    pan = goal;
    place();
    reveal();
    timers.push(setTimeout(() => (frames = frames.filter((f) => f.key !== last)), FADE_MS));
    if (calm) return;
    timers.push(
      setTimeout(() => {
        if (shown !== next.key || waiting) return;
        playing = true;
        tell("play");
      }, 100),
    );
  }
  function ended() {
    if (!past.scene || !past.light || waiting) return;
    waiting = true;
    playing = false;
    if (coming === undefined) load(beside(1));
    else show();
  }
  function pick(s: TourScene) {
    tell("stop");
    playing = false;
    scene = s;
    step = 0;
    waiting = true;
    load(s);
    reveal();
  }
  /** Its tab in view (a phone's row does not hold them all). */
  function reveal() {
    const tab = tabOf(scene);
    if (!tab || !tablist || tablist.scrollWidth <= tablist.clientWidth) return;
    tablist.scrollTo({ left: tab.offsetLeft - (tablist.clientWidth - tab.offsetWidth) / 2, behavior: calm ? "auto" : "smooth" });
  }
  const tabOf = (s: TourScene) => tablist?.querySelector<HTMLElement>(`[data-tour-tab="${s.id}"]`);
  const focusTab = () => tabOf(scene)?.focus({ preventScroll: true });

  /** What a scene says (`src/app/demo/scenes/index.ts`). */
  interface Said {
    ready?: true;
    closing?: true;
    done?: true;
    look?: number;
    zoom?: Zoom | null;
    step?: number;
    key?: string;
  }
  function onmessage(e: MessageEvent<Said | null>) {
    const said = e.data;
    if (e.origin !== location.origin || typeof said !== "object" || said === null) return;
    const from = frames.find((f) => els[f.key]?.contentWindow === e.source);
    if (!from) return;
    if (from.key === coming && said.ready) {
      from.ready = true;
      show();
    }
    if (from.key !== shown || waiting) return;
    if (said.look !== undefined) lookAt(said.look);
    if (said.zoom !== undefined) zoom(said.zoom);
    if (said.step !== undefined) step = said.step;
    if (said.closing && coming === undefined) load(beside(1));
    if (said.done) {
      past.scene = true;
      ended();
    }
    // A scene that types holds the focus: a key pressed meanwhile is the tour's.
    if (said.key) {
      focusTab();
      if (said.key === "Escape") finish();
      else walk(said.key);
    }
  }

  function walk(key: string): boolean {
    const by = key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0;
    if (!by) return false;
    pick(beside(by));
    focusTab();
    return true;
  }

  function finish(then?: TourScene["cta"]) {
    commands.run("onboarding.done");
    onclose();
    if (then) commands.run(then.command);
  }

  // The window turned narrow and the scene's tab went with it: no light would fill, so the show starts over.
  $effect(() => {
    if (!scenes.includes(scene)) untrack(() => pick(scenes[0]!));
  });

  onMount(() => {
    load(scene);
    const resized = new ResizeObserver(() => {
      ease(0);
      place();
    });
    resized.observe(stage!);
    // The dialog focuses its first control (×) when it mounts: the tabs take the focus a frame later. Never Start planning: the
    // Enter that ended the sign-up would close the tour unseen.
    const raf = requestAnimationFrame(focusTab);
    return () => {
      resized.disconnect();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(gliding);
      timers.forEach(clearTimeout);
    };
  });
</script>

<svelte:window {onmessage} />

<Dialog labelledby={titleId} width="min(72rem, calc((100dvh - 14.5rem) * 1.6))" padding="none" sheet onclose={() => finish()}>
  <div class="tour" class:playing data-tour>
    <header>
      <h2 id={titleId}>Welcome to todopia</h2>
      <IconButton label="Close" onclick={() => finish()}><Icon name="x" /></IconButton>
    </header>
    <!-- The arrows move between the tabs, whichever holds the focus. -->
    <div
      class="tabs"
      role="tablist"
      tabindex="-1"
      aria-label="Features"
      bind:this={tablist}
      onkeydown={(e) => walk(e.key) && e.preventDefault()}
      onanimationend={() => ((past.light = true), ended())}
    >
      {#each scenes as s (s.id)}
        <button
          type="button"
          role="tab"
          data-tour-tab={s.id}
          aria-selected={s === scene}
          aria-controls={panelId}
          tabindex={s === scene ? 0 : -1}
          style:--scene-ms="{s.ms}ms"
          onclick={() => pick(s)}
        >
          <Icon paths={s.icon} size={16} />{s.label}
        </button>
      {/each}
    </div>
    <div class="screen" id={panelId} role="tabpanel" aria-label={scene.label} bind:this={stage}>
      {#if poster}<img class="poster" src={poster} alt="" />{/if}
      {#each frames as f (f.key)}
        <iframe
          bind:this={() => els[f.key], (el) => (el ? (els[f.key] = el) : delete els[f.key])}
          class:on={f.key === shown}
          data-tour-frame={f.scene.id}
          title="todopia: {f.scene.label}"
          src="/app/demo#scene={f.scene.id}&theme={look}&to={other}"
          tabindex="-1"
          aria-hidden="true"
        ></iframe>
      {/each}
    </div>
    <footer>
      <p class="steps" class:calm>
        {#each scene.steps as text, i (text)}<span class:now={i === step}>{i ? " " : ""}{text}</span>{/each}
      </p>
      <div class="actions">
        {#if cta}<Button onclick={() => finish(cta)}>{cta.label}</Button>{/if}
        <Button variant="primary" onclick={() => finish()}>Start planning</Button>
      </div>
    </footer>
  </div>
</Dialog>

<style>
  .tour {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    container-type: inline-size;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--dialog-edge) var(--dialog-edge) 0 var(--dialog-pad);
  }
  h2 {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 650;
  }
  .tabs {
    position: relative;
    display: flex;
    flex: none;
    gap: 2px;
    margin: var(--space-3) 0;
    padding: 0 calc(var(--dialog-pad) - var(--space-3));
    overflow-x: auto;
    outline: none;
    scrollbar-width: none;
  }
  .tabs button {
    position: relative;
    isolation: isolate;
    display: flex;
    flex: none;
    gap: 0.375rem;
    align-items: center;
    height: 2rem;
    padding: 0 var(--space-3);
    overflow: hidden;
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: var(--text-13);
    font-weight: 500;
    white-space: nowrap;
    cursor: var(--cursor-hand, pointer);
  }
  .tabs button:hover,
  .tabs button[aria-selected="true"] {
    color: var(--foreground);
  }
  .tabs button[aria-selected="true"] {
    background: color-mix(in oklab, var(--foreground) 9%, transparent);
  }
  .tabs button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: -2px;
  }
  /* All nine in one row in a laptop's window. */
  @container (max-width: 64rem) {
    .tabs button {
      padding: 0 0.375rem;
    }
  }
  /* How long this scene still plays: light fills its tab, and the next one comes when it is full. */
  .playing .tabs button[aria-selected="true"]::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    background: color-mix(in oklab, var(--foreground) 12%, transparent);
    transform-origin: left;
    animation: tour-fill var(--scene-ms) linear both;
  }
  @keyframes tour-fill {
    from {
      transform: scaleX(0);
    }
  }
  .screen {
    position: relative;
    flex: none;
    aspect-ratio: 1200 / 750;
    margin: 0 var(--dialog-pad);
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background: var(--background);
    contain: layout style paint;
  }
  iframe {
    position: absolute;
    top: 0;
    left: 0;
    width: 1200px;
    height: 750px;
    border: 0;
    opacity: 0;
    pointer-events: none;
    transform-origin: 0 0;
    transition:
      opacity 300ms ease-out,
      transform var(--zoom-ms, 0ms) cubic-bezier(0.5, 0, 0.12, 1);
  }
  iframe.on {
    opacity: 1;
  }
  .poster {
    position: absolute;
    top: 0;
    left: 0;
    width: max(100%, 744px);
    max-width: none;
    height: auto;
  }
  footer {
    display: flex;
    gap: var(--space-4);
    align-items: center;
    justify-content: space-between;
    padding: var(--space-4) var(--dialog-pad) var(--dialog-pad);
  }
  .steps {
    margin: 0;
    color: color-mix(in oklab, var(--foreground) 45%, transparent);
    font-size: var(--text-15);
  }
  .steps span {
    transition: color 320ms ease;
  }
  .steps .now,
  .steps.calm {
    color: var(--foreground);
  }
  .actions {
    display: flex;
    flex: none;
    gap: var(--space-2);
  }

  /* A phone: the whole screen; a part of the app, which follows the scene, one step of its words, the buttons at the thumb. */
  @media (max-width: 767.98px) {
    .tabs button {
      height: 2.75rem;
      padding: 0 var(--space-3);
      font-size: var(--text-15);
    }
    .screen {
      flex: 0 1 465px; /* the app's 750 px at `MIN_SCALE` */
      min-height: 0;
      aspect-ratio: auto;
      margin: 0 var(--space-3);
    }
    footer {
      flex: 1 0 auto;
      flex-direction: column;
      align-items: stretch;
      padding-bottom: max(var(--dialog-pad), env(safe-area-inset-bottom));
    }
    .steps {
      font-size: var(--text-18);
      text-align: center;
    }
    .steps:not(.calm) span:not(.now) {
      display: none;
    }
    .actions {
      flex-direction: column;
    }
    .actions :global(.btn) {
      height: 3rem;
      font-size: var(--text-16);
    }
  }
</style>
