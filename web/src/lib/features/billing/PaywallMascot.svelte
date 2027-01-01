<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { site } from "../../core/site";
  import type { SeatedMascotHandle } from "../../mascot/index";

  // The paywall's one warm touch (owner 2026-12-21): the landing's live 3D mascot, the one you can poke and spin. It
  // fades in once its first frames are drawn (never a swap that jumps); its picture, framed as the 3D one is
  // (`public/app/paywall-mascot-{dark,light}.webp`), shows only when the engine is slow to come (`STILL_AFTER_MS`), has
  // no GPU worth the name, or fails: a mascot never breaks the paywall. Silent; the loop stops once it is still.
  let {
    dark = false,
    size = 128,
    cheer = false,
    load = () => import("../../mascot/index"),
    mark = site.mark?.icon,
  }: {
    dark?: boolean;
    size?: number;
    /** Celebrates once it shows (a purchase). */
    cheer?: boolean;
    /** The engine's lazy module (`mascot-core`); a fake in tests. */
    load?: () => Promise<Pick<typeof import("../../mascot/index"), "isSoftwareWebGL" | "mountMascot3D">>;
    /** The site's own mark, in the mascot's place (ADR 0111): the mascot is todopia's. */
    mark?: string;
  } = $props();

  /** How long the space may stay empty before the picture stands in (a cold `mascot-core` chunk). */
  const STILL_AFTER_MS = 400;

  let stage = $state<HTMLDivElement>();
  let live = $state(false);
  let still = $state(false);
  let handle: SeatedMascotHandle | null = null;
  let pendingAdoring = false;
  let gone = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** The engine's ready comes with its first frame; two more frames settle its size and pose before it shows. */
  function show() {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (gone) return;
        live = true;
        if (cheer) handle?.celebrate();
        else if (pendingAdoring) handle?.setAdoring(true);
      }),
    );
  }

  /** The person's choice, answered: a happy hop for the plan we recommend, a small nod for the other. */
  export function react(kind: "hop" | "nod"): void {
    if (!live || !handle) return;
    if (kind === "hop") handle.hop();
    else handle.nudge();
  }

  /** Subtle attentive glow and sparkle catchlights while the pointer or focus rests on the primary purchase button. */
  export function setAdoring(adoring: boolean): void {
    pendingAdoring = adoring;
    if (!live || !handle) return;
    handle.setAdoring(adoring);
  }

  onMount(() => {
    if (mark) return;
    timer = setTimeout(() => !live && (still = true), STILL_AFTER_MS);
    void load().then(
      (m) => {
        if (gone || !stage) return;
        if (m.isSoftwareWebGL()) {
          still = true;
          return;
        }
        handle = m.mountMascot3D(stage, null, show, { lighting: "classic", idleStopMs: 2000, powerPreference: "low-power" });
        if (!handle) still = true;
        handle?.setSoundAllowed(false);
      },
      (e: unknown) => {
        console.warn("paywall: the mascot did not load", e);
        still = true;
      },
    );
  });

  onDestroy(() => {
    gone = true;
    clearTimeout(timer);
    handle?.dispose();
    handle = null;
  });
</script>

<div class="mascot" style:--size="{size}px">
  {#if mark}
    <img class="mark on" src={mark} alt="" width={size} height={size} />
  {:else}
  <img class="still" class:on={still && !live} src={dark ? "/app/paywall-mascot-dark.webp" : "/app/paywall-mascot-light.webp"} alt="" width={size} height={size} />
  <div class="stage" class:on={live} bind:this={stage} aria-hidden="true"></div>
  {/if}
</div>

<style>
  .mascot {
    position: relative;
    width: var(--size);
    height: var(--size);
  }
  .still,
  .stage {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    transition: opacity 280ms ease-out;
  }
  .still {
    pointer-events: none;
  }
  .mark {
    width: 72%;
    height: 72%;
    margin: 14%;
  }
  .on {
    opacity: 1;
  }
  /* The engine sizes its drawing to the canvas's box: the canvas fills the stage. */
  .stage :global(canvas) {
    width: 100%;
    height: 100%;
  }
  @media (prefers-reduced-motion: reduce) {
    .still,
    .stage {
      transition: none;
    }
  }
</style>
