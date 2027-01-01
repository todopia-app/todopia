<script lang="ts">
  // The top bar's 28 px logo slot (app mascot spec). While Mascot is on: a picture of the 3D mascot in its place and size,
  // and once the lazy chunk has loaded, the live one (`AppMascot`), so a reload shows one mascot from the first frame
  // (owner 2026-12-23). Mascot off, or no 3D on this device: the logo, and the chunk is never loaded or is unmounted (its
  // engine is disposed). `play()` (the `mascot.play` command) loads it first if needed.
  import { tick } from "svelte";
  import { site } from "../lib/core/site";
  import type { MascotLightingChoice } from "../lib/model/settings";
  import type { AppIconStyle } from "../lib/ui/theme-icon";
  import { themeMascotIconUrl } from "../lib/ui/themes/catalog";
  import { loadMascot } from "./mascot-chunk";
  import { preloadWhenIdle } from "./preload";

  type MascotModule = typeof import("./AppMascot.svelte");

  let {
    on,
    sounds,
    lighting,
    theme = "light",
    iconStyle = "plastic",
    still = false,
    load = loadMascot,
    loadEngine,
  }: {
    on: boolean;
    sounds: boolean;
    lighting: MascotLightingChoice;
    theme?: string;
    iconStyle?: AppIconStyle;
    /** The landing's demo: the picture stays without a GPU too, where the app shows the logo. */
    still?: boolean;
    load?: () => Promise<MascotModule>;
    loadEngine?: () => Promise<typeof import("../lib/mascot/index")>;
  } = $props();

  let Mascot = $state<MascotModule["default"]>();
  let inner = $state<{ play(): void }>();
  let fallback = $state(false);
  let reported = false;
  const is3d = $derived(on && (still || !fallback));
  const logoSrc = $derived(site.mark ? site.mark.icon : is3d ? `/landing/bar-${theme}.webp` : themeMascotIconUrl(theme, iconStyle));

  function ensure(): Promise<void> {
    return load().then(
      (m) => {
        Mascot ??= m.default;
      },
      (e: unknown) => {
        // The logo stays; reported once, at this seam.
        fallback = true;
        if (!reported) console.error("mascot: its chunk did not load", e);
        reported = true;
        throw e;
      },
    );
  }

  $effect(() => {
    if (!on) fallback = false;
  });

  $effect(() => {
    if (on && !Mascot) preloadWhenIdle(ensure);
  });

  /** Opens the big mode and focuses the mascot (loads it first); nothing while Mascot is off. */
  export async function play(): Promise<void> {
    if (!on) return;
    await ensure();
    await tick();
    inner?.play();
  }
</script>

<span class="mascot-slot" class:static={!is3d}>
  {#if on && Mascot}
    <Mascot bind:this={inner} {sounds} {lighting} {logoSrc} still={is3d} {loadEngine} onfallback={() => (fallback = true)} />
  {:else}
    <img class="logo" class:still={is3d} data-mascot-logo src={logoSrc} alt="" width="20" height="20" />
  {/if}
</span>

<style>
  /* The props and spins overhang the 3D mascot: room before the date selector (owner, spike round). */
  .mascot-slot {
    position: relative;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex: none;
    margin-inline: var(--space-1) var(--space-3);
  }
  /* Static 2D theme mascot (3D off or unavailable): no overhanging props, so keep the compact pre-mascot spacing. */
  .mascot-slot.static {
    width: 20px;
    height: 20px;
    margin-inline: 0;
  }
  .logo {
    width: 20px;
    height: 20px;
  }
  /* The picture is the small mascot's whole canvas (`AppMascot`: 46 px and its overhang). */
  .logo.still {
    position: absolute;
    left: -27.4px;
    top: -27.4px;
    width: 82.8px;
    height: 82.8px;
    max-width: none;
    pointer-events: none;
  }
</style>
