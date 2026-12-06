<script lang="ts">
  import { onMount } from "svelte";
  import type { Commands } from "../../commands";
  import { Dialog, Icon } from "../../ui";
  import { mediaSrc, SHOW_TRIAL_LINE, TOUR_CARDS, type TourCta } from "./cards";

  // The welcome tour (onboarding spec §3, the owner's "Chapters" layout): the list of every card on the left, the
  // open card on the right — its clip, title, text, buttons, "N of M", Skip tour beside Next. Any card opens by a
  // click or ← / →; every way of closing (Skip tour, Esc, the scrim, the last card's button, a card's button) runs
  // `onboarding.done` first, then `onclose`, then the button's own command or link.
  let { commands, dark, onclose }: { commands: Commands; dark: boolean; onclose: () => void } = $props();

  const titleId = $props.id();
  const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

  let index = $state(0);
  let seen = $state<ReadonlySet<string>>(new Set([TOUR_CARDS[0]!.id]));
  let nextButton = $state<HTMLButtonElement>();

  const card = $derived(TOUR_CARDS[index]!);
  const last = $derived(index === TOUR_CARDS.length - 1);
  const media = $derived(mediaSrc(card.media, dark));
  const upcoming = $derived(last ? undefined : mediaSrc(TOUR_CARDS[index + 1]!.media, dark));
  const key = $derived(card.key === undefined ? undefined : commands.keyFor(card.key));
  const parts = $derived(card.text.split("{key}"));

  function open(i: number) {
    index = Math.max(0, Math.min(TOUR_CARDS.length - 1, i));
    seen = new Set([...seen, TOUR_CARDS[index]!.id]);
  }

  function finish(then?: TourCta) {
    commands.run("onboarding.done");
    onclose();
    if (then?.kind === "command") commands.run(then.command);
    else if (then?.kind === "link" && then.href) window.open(then.href, "_blank", "noopener");
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") open(index + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") open(index - 1);
    else return;
    e.preventDefault();
  }

  // The dialog focuses its first control when it mounts (after this component's own mount): Next is where Enter
  // should go, so it takes the focus a frame later.
  onMount(() => {
    const raf = requestAnimationFrame(() => nextButton?.focus());
    return () => cancelAnimationFrame(raf);
  });
</script>

<svelte:head>
  {#if upcoming?.video && !reducedMotion}<link rel="prefetch" href={upcoming.video} as="video" />{/if}
</svelte:head>

<Dialog labelledby={titleId} size="xl" height="min(36rem, 92vh)" padding="none" sheet onclose={() => finish()}>
  <!-- The arrows move between cards anywhere in the tour. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="tour" {onkeydown}>
    <nav aria-label="Features">
      <div class="hello">
        <h2 id={titleId}>Welcome to todopia</h2>
        <p>A minute to see what it can do</p>
      </div>
      <ol>
        {#each TOUR_CARDS as c, i (c.id)}
          <li>
            <button
              type="button"
              data-tour-step={c.id}
              data-seen={seen.has(c.id) && i !== index ? "" : undefined}
              aria-current={i === index ? "step" : undefined}
              onclick={() => open(i)}
            >
              <span class="dot" aria-hidden="true">{#if seen.has(c.id) && i !== index}<Icon name="check" size={10} />{/if}</span>
              <span class="label">{c.label}</span>
              {#if c.pro}<span class="pro" data-pro>PRO</span>{/if}
            </button>
          </li>
        {/each}
      </ol>
      {#if SHOW_TRIAL_LINE}<p class="trial">Included in your 14-day Pro trial</p>{/if}
    </nav>

    <section class="card" data-tour-card aria-live="polite">
      <div class="media">
        {#key card.id}
          {#if media.video && !reducedMotion}
            <video src={media.video} poster={media.poster} muted loop autoplay playsinline aria-hidden="true"></video>
          {:else}
            <img src={media.poster} alt="" />
          {/if}
        {/key}
      </div>
      <div class="body">
        <h3>{card.title}{#if card.pro}<span class="pro">PRO</span>{/if}</h3>
        <p class="text">
          {#each parts as part, i (i)}{part}{#if i < parts.length - 1}{#if key}<kbd>{key}</kbd>{/if}{/if}{/each}
        </p>
        {#if card.ctas}
          <div class="ctas">
            {#each card.ctas as cta (cta.label)}
              {#if cta.kind === "link" && cta.href === null}
                <span class="soon">{cta.label} · Coming soon</span>
              {:else}
                <button type="button" class="btn soft" onclick={() => finish(cta)}>
                  {cta.label}{#if cta.kind === "command" && cta.pro}<span class="pro">PRO</span>{/if}
                </button>
              {/if}
            {/each}
          </div>
        {/if}
        <div class="foot">
          <span class="count">{index + 1} of {TOUR_CARDS.length}</span>
          <span class="dots" aria-hidden="true">
            {#each TOUR_CARDS as c, i (c.id)}<i class="dot-pip" class:on={i === index}></i>{/each}
          </span>
          <div class="actions">
            <button type="button" class="btn soft" onclick={() => finish()}>Skip tour</button>
            {#if last}
              <button type="button" class="btn primary" bind:this={nextButton} onclick={() => finish()}>Start planning</button>
            {:else}
              <button type="button" class="btn primary" bind:this={nextButton} onclick={() => open(index + 1)}>Next</button>
            {/if}
          </div>
        </div>
      </div>
    </section>
  </div>
</Dialog>

<style>
  .tour {
    display: grid;
    grid-template-columns: 15.5rem 1fr;
    height: 100%;
    min-height: 0;
  }
  nav {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: var(--dialog-pad) var(--space-3);
    border-right: 1px solid var(--border);
    background: var(--muted);
  }
  .hello {
    padding: 0 var(--space-2) var(--space-4);
  }
  h2 {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 650;
  }
  .hello p {
    margin: var(--space-1) 0 0;
    color: var(--muted-foreground);
  }
  ol {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  li button {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    width: 100%;
    padding: 0.375rem var(--space-2);
    border: 0;
    border-radius: var(--radius-control);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    text-align: left;
    cursor: var(--cursor-hand, pointer);
  }
  li button:hover {
    background: var(--secondary);
    color: var(--foreground);
  }
  li button[aria-current="step"] {
    background: var(--secondary);
    color: var(--foreground);
    font-weight: 600;
  }
  .dot {
    display: grid;
    flex: none;
    place-items: center;
    width: 1rem;
    height: 1rem;
    border: 1.5px solid currentColor;
    border-radius: var(--radius-full);
    opacity: 0.7;
  }
  [data-seen] .dot {
    border-color: var(--primary);
    background: var(--primary);
    color: var(--primary-foreground);
    opacity: 1;
  }
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pro {
    flex: none;
    margin-left: var(--space-2);
    padding: 0 0.3125rem;
    border-radius: 0.3125rem;
    background: var(--pop-amber-surface);
    color: var(--pop-amber-ink);
    font-size: var(--text-12);
    font-weight: 700;
    letter-spacing: 0.03em;
    vertical-align: 0.15em;
  }
  .trial {
    margin: var(--space-3) var(--space-2) 0;
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .media {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    padding: var(--space-4) var(--dialog-pad) 0;
    background: var(--muted);
  }
  .media video,
  .media img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    object-position: center bottom;
  }
  .body {
    display: flex;
    flex: none;
    flex-direction: column;
    padding: var(--space-5) var(--dialog-pad) var(--dialog-pad);
  }
  h3 {
    margin: 0;
    font-size: var(--text-18);
    font-weight: 650;
  }
  .text {
    max-width: 34rem;
    margin: var(--space-2) 0 0;
    color: var(--muted-foreground);
  }
  kbd {
    padding: 0 0.375rem;
    border: 1px solid var(--border);
    border-bottom-width: 2px;
    border-radius: 0.375rem;
    color: var(--foreground);
    font: inherit;
    font-size: var(--text-12);
    font-weight: 600;
  }
  .ctas {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }
  .soon {
    color: var(--muted-foreground);
  }
  .foot {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    padding-top: var(--space-5);
  }
  .count {
    color: var(--muted-foreground);
    font-size: var(--text-12);
  }
  .dots {
    display: none;
  }
  .actions {
    display: flex;
    gap: var(--space-2);
    margin-left: auto;
  }
  .btn {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    height: 2.25rem;
    padding: 0 var(--space-4);
    border: 0;
    border-radius: var(--radius-control);
    font: inherit;
    font-weight: 600;
    cursor: var(--cursor-hand, pointer);
  }
  .btn.primary {
    background: var(--primary);
    color: var(--primary-foreground);
  }
  .btn.soft {
    background: var(--secondary);
    color: var(--secondary-foreground);
  }
  .btn:focus-visible,
  li button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }

  /* A phone: one column, the clip, the text, the buttons; the list gives way to dots and the counter. */
  @media (max-width: 767.98px) {
    .tour {
      grid-template-columns: 1fr;
    }
    nav {
      display: none;
    }
    .dots {
      display: flex;
      gap: 0.25rem;
    }
    .dots .dot-pip {
      width: 0.375rem;
      height: 0.375rem;
      border-radius: var(--radius-full);
      background: var(--border);
    }
    .dots .dot-pip.on {
      background: var(--foreground);
    }
    .count {
      display: none;
    }
  }
</style>
