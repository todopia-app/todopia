<script lang="ts">
  // The left side of the sign-in screens: the surf's picture at once, the game over it when it is loaded and drawn. Where
  // the machine cannot play it (`surf/gate.ts`), the picture is all there is and nothing more is fetched.
  import { onMount, type Component } from "svelte";
  import { canPlay, whenFree } from "../../surf/gate";
  import { isDark, leaveSplash, poster, splashShown } from "../../surf/splash";

  type Game = Component<{ ready: (on: boolean) => void }>;
  let {
    can = canPlay,
    load = () => import("./Surf.svelte"),
  }: {
    can?: () => boolean;
    load?: () => Promise<{ default: Game }>;
  } = $props();

  /** The page's own picture is still above this one (a load of the page, not a sign-out). */
  const shown = splashShown();
  let splash = $state(shown);
  const SPLASH_MS = 900;
  /** Over the page's picture, which then leaves, the game need not fade in. */
  const fades = !shown;
  let Surf = $state.raw<Game>();
  let live = $state(false);

  onMount(() => {
    let gone = false;
    const cancel = whenFree(() => {
      if (!can()) return;
      load().then(
        (m) => !gone && (Surf = m.default),
        (e: unknown) => console.warn("surf: not loaded", e), // the picture stays
      );
    });
    return () => {
      gone = true;
      cancel();
      leaveSplash();
    };
  });

  function ready(on: boolean) {
    live = on;
    if (!on || !splash) return;
    splash = false;
    leaveSplash(SPLASH_MS);
  }
</script>

<section class="stage" aria-label="Surf, a small game" data-testid="surf">
  {#if !splash}<img src={poster(isDark())} alt="" />{/if}
  {#if Surf}<div class="game" class:fades class:live><Surf {ready} /></div>{/if}
</section>

<style>
  .stage {
    position: relative;
    overflow: hidden;
    border-radius: 0.875rem;
    background: #1d5c7c;
    user-select: none;
  }
  img,
  .game {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  img {
    max-width: none;
    object-fit: cover;
  }
  .game {
    opacity: 0;
  }
  .game.fades {
    transition: opacity 900ms ease;
  }
  .game.live {
    opacity: 1;
  }
</style>
