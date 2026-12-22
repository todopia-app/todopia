<script lang="ts">
  // The sign-in screen's game with its words (a lazy chunk with three.js, `SurfStage.svelte`): the score, what a trick was
  // called, and why the run ended. The game itself is `lib/surf`.
  import { onMount } from "svelte";
  import { startSurf, type StartSurf, type Surf } from "../../surf/game";
  import { deviceStore, keepBest, readBest } from "./surf-best";

  let {
    ready,
    start = startSurf,
  }: {
    /** The game is drawn from now on (true), or no longer (false). */
    ready: (on: boolean) => void;
    start?: StartSurf;
  } = $props();

  /** The fall is seen before the panel covers it. */
  const FALL_MS = 200;
  const NAME_MS = 1800;

  const store = deviceStore();
  let live = $state(false);
  let score = $state(0);
  let best = $state(readBest(store));
  let played = $state(false);
  /** Why the run ended; null while it goes on. */
  let ended = $state<string | null>(null);
  let names = $state<{ id: number; title: string }[]>([]);
  let ground: HTMLElement;
  let game: Surf | undefined;

  onMount(() => {
    let gone = false;
    const later = (ms: number, run: () => void) => setTimeout(() => !gone && run(), ms);
    let nameId = 0;
    game = start(ground, {
      score(points) {
        score = points;
        if (points > 0) played = true;
        best = keepBest(store, best, points);
      },
      over: (why) => later(FALL_MS, () => (ended = why)),
      ready(on) {
        live = on;
        if (!on) ended = null;
        ready(on);
      },
      done(title) {
        const id = ++nameId;
        names = [...names.slice(-2), { id, title }];
        later(NAME_MS, () => (names = names.filter((n) => n.id !== id)));
      },
    });
    return () => {
      gone = true;
      game?.dispose();
    };
  });

  const again = () => {
    ended = null;
    game?.restart();
  };
  // The email field has the focus from the start: while it is empty, Space and Enter mean "Play again". What someone is
  // typing is never interrupted.
  const takeFocus = (el: HTMLElement) => {
    const at = document.activeElement;
    if (!(at instanceof HTMLInputElement) || !at.value) el.focus({ preventScroll: true });
  };
</script>

<div class="ground" bind:this={ground} aria-hidden="true" data-testid="surf-game"></div>
{#if live}
  <div class="score" class:quiet={!played}><b data-testid="surf-score">{score}</b>{#if best > 0}<small>Best {best}</small>{/if}</div>
  <div class="names">
    {#each names as n (n.id)}<span>{n.title}</span>{/each}
  </div>
  {#if ended !== null}
    <div class="over" role="group" aria-label="Surf: the run ended">
      <p class="why">{ended}</p>
      <b>{score}</b>
      <p>{score >= best && score > 0 ? "Your best yet" : `Best ${best}`}</p>
      <button type="button" onclick={again} {@attach takeFocus}>Play again</button>
    </div>
  {:else if !played}
    <p class="hint">Cross the waves where they are still open. In the air, hold and drag to flip, spin and grab</p>
  {/if}
{/if}

<style>
  .ground {
    position: absolute;
    inset: 0;
    touch-action: none;
    cursor: var(--cursor-hand, pointer);
  }
  /* Over a bright picture the words are white, on every theme. */
  .score,
  .names,
  .hint {
    position: absolute;
    color: #fff;
    text-shadow: 0 1px 14px oklch(0.25 0.06 230 / 0.5);
    pointer-events: none;
  }
  .score {
    top: 1.5rem;
    left: 1.75rem;
    display: grid;
    transition: opacity 300ms;
  }
  .score.quiet {
    opacity: 0;
  }
  .score b {
    font-size: 2.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    letter-spacing: -0.03em;
  }
  .score small {
    margin-top: 0.375rem;
    font-size: 0.8125rem;
  }
  .names {
    top: 1.75rem;
    right: 1.75rem;
    display: grid;
    gap: 0.5rem;
    justify-items: end;
    font-size: 0.875rem;
  }
  .names span {
    animation: name 1.8s var(--ease-out) both;
  }
  @keyframes name {
    0% {
      opacity: 0;
      translate: 0 0.5rem;
    }
    15%,
    70% {
      opacity: 1;
      translate: 0 0;
    }
    100% {
      opacity: 0;
    }
  }
  .hint {
    bottom: 2rem;
    left: 0;
    width: 100%;
    font-size: 0.9375rem;
    text-align: center;
  }
  .over {
    position: absolute;
    inset: 0;
    display: grid;
    align-content: center;
    justify-items: center;
    background: oklch(0.2 0.045 230 / 0.62);
    color: #fff;
    backdrop-filter: blur(14px);
    animation: appear 300ms;
  }
  .over p {
    margin: 0.5rem 0 1.75rem;
    color: oklch(1 0 0 / 0.7);
  }
  .over .why {
    margin: 0 0 1rem;
    color: #fff;
    font-size: 1.0625rem;
    font-weight: 600;
  }
  .over b {
    font-size: 4.5rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    letter-spacing: -0.04em;
  }
  .over button {
    padding: 0.625rem 1.25rem;
    border-radius: 0.625rem;
    background: #fff;
    color: oklch(0.25 0.04 230);
    font-size: 0.9375rem;
    font-weight: 600;
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
