<script module lang="ts">
  type EngineModule = typeof import("../lib/mascot/index");
  let enginePromise: Promise<EngineModule> | undefined;
  const loadEngine = () =>
    (enginePromise ??= import("../lib/mascot/index").catch((e: unknown) => {
      enginePromise = undefined;
      throw e;
    }));
</script>

<script lang="ts">
  // Live mascot showcase for Settings → Appearance: sits beside the Mascot controls in a recessed stage,
  // showing the interactive 3D mascot when Mascot is on (following theme try-ons, lighting and sounds)
  // and the static 2D theme icon when off (without loading Three.js).
  import { onDestroy, onMount, untrack } from "svelte";
  import type { MascotHandle } from "../lib/mascot/index";
  import type { MascotLightingChoice } from "../lib/model/settings";
  import type { AppIconStyle } from "../lib/ui/theme-icon";
  import { themeMascotIconUrl } from "../lib/ui/themes/catalog";

  let {
    on,
    sounds,
    lighting,
    iconStyle = "plastic",
  }: {
    on: boolean;
    sounds: boolean;
    lighting: MascotLightingChoice;
    iconStyle?: AppIconStyle;
  } = $props();

  let stage = $state<HTMLDivElement | undefined>();
  let engine = $state.raw<EngineModule>();
  let handle = $state.raw<MascotHandle | null>(null);
  let ready = $state(false);
  let fallback = $state(false);
  let theme = $state(document.documentElement.dataset.theme ?? "light");
  let disposed = false;

  const logoSrc = $derived(themeMascotIconUrl(theme, iconStyle));

  function disposeHandle() {
    handle?.dispose();
    handle = null;
    ready = false;
  }

  function mount3d(m: EngineModule) {
    if (disposed || !stage || !on) return;
    disposeHandle();
    const h = m.mountMascot3D(stage, theme, () => (ready = true), {
      lighting,
      compact: true,
      idleStopMs: 2000,
      powerPreference: "low-power",
      onContextLost: () => {
        ready = false;
      },
      onContextRestored: () => {
        if (engine && on) mount3d(engine);
      },
    });
    if (h === null) {
      fallback = true;
      return;
    }
    h.setMusicAllowed(false);
    h.setSoundAllowed(sounds);
    handle = h;
  }

  onMount(() => {
    const obs = new MutationObserver(() => {
      const next = document.documentElement.dataset.theme ?? "light";
      if (next !== theme) {
        theme = next;
        handle?.setTheme(next);
      }
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  });

  onDestroy(() => {
    disposed = true;
    disposeHandle();
  });

  // Load the 3D engine only when Mascot is on; turning it off disposes the WebGL context.
  $effect(() => {
    if (!on) {
      disposeHandle();
      fallback = false;
      return;
    }
    if (engine || fallback) return;
    loadEngine().then(
      (m) => {
        if (disposed) return;
        if (m.isSoftwareWebGL()) {
          fallback = true;
          return;
        }
        engine = m;
      },
      (e: unknown) => {
        fallback = true;
        console.error("mascot preview: engine failed to load", e);
      },
    );
  });

  // Mount (and re-mount when lighting changes) while Mascot is on.
  $effect(() => {
    const m = engine;
    const isOn = on;
    void lighting;
    if (m && isOn && stage) untrack(() => mount3d(m));
  });

  $effect(() => {
    handle?.setSoundAllowed(sounds);
  });
</script>

<div class="mascot-preview" data-mascot-preview={on ? "on" : "off"}>
  <div class="stage-box">
    {#if on && !fallback}
      <div class="stage" class:ready bind:this={stage}></div>
    {/if}
    {#if !on || !ready || fallback}
      <img class="icon" class:muted={!on} src={logoSrc} alt="" width="44" height="44" />
    {/if}
  </div>
  <span class="hint">{on ? "Drag to spin" : "2D icon"}</span>
</div>

<style>
  .mascot-preview {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    height: 100%;
    min-height: 116px;
    padding: var(--space-3) var(--space-2);
    box-sizing: border-box;
    border-radius: var(--radius-md);
    background: var(--background);
  }
  .stage-box {
    position: relative;
    width: 80px;
    height: 80px;
    display: grid;
    place-items: center;
    overflow: visible;
  }
  .stage {
    position: absolute;
    inset: -12px;
    opacity: 0;
    cursor: var(--cursor-hand);
    touch-action: none;
    transition: opacity 0.2s ease;
  }
  .stage.ready {
    opacity: 1;
  }
  .stage :global(canvas) {
    width: 100%;
    height: 100%;
    display: block;
  }
  .icon {
    width: 44px;
    height: 44px;
    object-fit: contain;
    user-select: none;
    pointer-events: none;
  }
  .icon.muted {
    opacity: 0.72;
  }
  .hint {
    font-size: var(--text-11);
    color: color-mix(in oklch, var(--muted-foreground) 72%, transparent);
    user-select: none;
  }
</style>
