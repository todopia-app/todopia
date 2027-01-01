<!--
The purchase in one window over the page, in its own look: the offer first, then the seller's form in the same place (`lib/billing/buy-first.ts`,
which asks for the address; there is no account yet). Over the whole screen of a phone, a card on anything wider. It is a plain element and no
`<dialog>`: a bank's own check is added to the end of the page and would open behind the browser's top layer. The page behind is inert.
-->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { buyFirst, FRAME_TARGET } from "../../lib/billing/buy-first";
  import { pageTouch, withTouch } from "../../lib/stats";
  import cosmosAside from "../garden/cosmos-blush-aside.svg?no-inline";
  import cosmosFlower from "../garden/cosmos-blush.svg?no-inline";
  import cosmos from "../garden/cosmos.svg?no-inline";
  import daisyAside from "../garden/daisy-butter-aside.svg?no-inline";
  import daisyFlower from "../garden/daisy-butter.svg?no-inline";
  import daisy from "../garden/daisy.svg?no-inline";
  import { LEGAL, OPEN, SIGN_IN, SUPPORT } from "../links";
  import { FIRST, type PlaceId } from "../places";
  import { openStillApp } from "../still-app";
  import type { Words } from "../words/shape";

  export type SheetWords = Words["sheet"] & { price: string; once: string; refund: string; ask: string; signIn: string };
  interface Props {
    words: SheetWords;
    language: string;
    /** Where the page stands, and its pictures of Today there: for a wide screen and for a phone. */
    place: PlaceId;
    pictures: { wide: string; phone: string };
    onclose: () => void;
  }
  let { words, language, place, pictures, onclose }: Props = $props();

  type Step = "offer" | "loading" | "form" | "owned" | "failed";
  let step = $state<Step>("offer");
  const isPaying = $derived(step === "loading" || step === "form");
  let sheet: HTMLElement;
  let isOpen = true;
  /** How often a card was refused, which the till's form does not say itself; `isRetrying` once they are back in the form. */
  let declined = $state(0);
  let isRetrying = $state(false);
  /** The seller's form takes its room only once it is there; until then the page says that it comes. */
  let formHeight = $state(0);
  const isComing = $derived(step === "loading" || formHeight < 60);

  onMount(() => {
    sheet.querySelector<HTMLElement>("h2")!.focus({ preventScroll: true });
    return () => void (isOpen = false);
  });

  const WIDE = "(min-width: 900px)";
  /** Only the first place's picture has words; in another one the app stands over it, until the form needs the phone for itself. */
  function app(screen: HTMLElement) {
    if (place === FIRST || isPaying) return;
    const { leave } = openStillApp(screen, null, language, place, undefined, WIDE);
    return leave;
  }

  function bring(note: HTMLElement) {
    note.scrollIntoView({ block: "center" });
    note.focus({ preventScroll: true });
  }

  async function pay() {
    step = "loading";
    declined = 0;
    const problem = await buyFirst({
      frame: async () => {
        step = "form";
        await tick();
      },
      onpaid: () => location.assign(withTouch(SIGN_IN, pageTouch())),
      onclosed: () => isOpen && (step = "offer"),
      ondeclined: () => {
        declined++;
        isRetrying = false;
      },
      dark: false,
      locale: language,
    });
    if (!isOpen || !problem) return;
    step = problem;
    await tick();
    sheet.querySelector<HTMLElement>("[role=alert]")?.focus({ preventScroll: true });
  }
</script>

<!-- The form is a frame of another site: that somebody is back in it is only told by the focus leaving this page. -->
<svelte:window onkeydown={(event) => event.key === "Escape" && onclose()} onblur={() => (isRetrying = true)} />

<div class="lp layer" lang={language === "sr" ? "sr-Latn" : language}>
  <button type="button" class="veil" tabindex="-1" aria-hidden="true" onclick={onclose}></button>
  <div class={["sheet", { paying: isPaying }]} role="dialog" aria-modal="true" aria-labelledby="sheet-title" data-step={step} bind:this={sheet}>
    <div class="view" aria-hidden="true">
      <span class="lp-device device"><span class="screen" {@attach app}><picture><source media={WIDE} srcset={pictures.wide} /><img src={pictures.phone} alt="" /></picture></span></span>
      <span class="plant cosmos"><img src={cosmos} alt="" /><img class="one" src={cosmosFlower} alt="" /><img class="two" src={cosmosAside} alt="" /></span>
      <span class="plant daisy"><img src={daisy} alt="" /><img class="one" src={daisyFlower} alt="" /><img class="two" src={daisyAside} alt="" /></span>
    </div>
    <div class="offer">
      <h2 id="sheet-title" class="lp-title" tabindex="-1">{words.title}</h2>
      {#if step === "owned"}
        <div class="said" role="alert" tabindex="-1"><h3 class="lp-subtitle">{words.owned.title}</h3><p>{words.owned.text}</p></div>
        <a class="lp-buy" href={OPEN}>{words.owned.button}</a>
      {:else if step === "failed"}
        <div class="said" role="alert" tabindex="-1"><h3 class="lp-subtitle">{words.failed.title}</h3><p>{words.failed.text}</p></div>
        <button type="button" class="lp-buy" onclick={pay}>{words.failed.button}</button>
        <p class="small"><a href="mailto:{SUPPORT}">{SUPPORT}</a></p>
      {:else}
        <p class="deal"><strong>{words.price}</strong><span>{words.once}<small>{words.tax}</small></span></p>
        <ul>
          {#each words.reasons as reason (reason)}
            <li><svg viewBox="-12 -12 24 24" width="22" height="22" aria-hidden="true">{#each [0, 60, 120, 180, 240, 300] as turn (turn)}<ellipse cy="-6" rx="3.9" ry="4.9" transform="rotate({turn})" />{/each}<circle r="3" /></svg>{reason}</li>
          {/each}
        </ul>
        {#if step === "offer"}<button type="button" class="lp-buy" onclick={pay}>{words.toForm}</button>{/if}
      {/if}
      {#if step !== "owned"}<p class="small"><a href={LEGAL.refunds} target="_blank">{words.refund}</a> {words.provider}<br />{words.ask} <a href={SIGN_IN}>{words.signIn}</a></p>{/if}
    </div>
    {#if isPaying}
      <div class="till">
        {#if isComing}<div class="wait" role="status"><span class="lp-unseen">{words.loading}</span><i></i><i></i><i></i></div>{/if}
        {#if step === "form"}
          {#if declined > 0}
            <!-- The eye is at the button far below, so the answer is brought to it, and again for the next card. Gone, it keeps its room: the form stays under the thumb. -->
            {#key declined}<p class={["declined", { gone: isRetrying }]} role="alert" tabindex="-1" {@attach bring}>{words.declined}</p>{/key}
          {/if}
          <div class={FRAME_TARGET} bind:clientHeight={formHeight}></div>
        {/if}
      </div>
    {/if}
    <button type="button" class="close" aria-label={words.close} onclick={onclose}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11" /></svg></button>
  </div>
</div>

<style>
  .layer {
    position: fixed;
    z-index: 40;
    inset: 0;
    display: grid;
    place-items: end center;
    background: none;
  }
  .veil {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgb(48 40 66 / 0.58);
    animation: fade 0.25s both;
  }
  .sheet {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100dvh;
    overflow: hidden auto;
    overscroll-behavior: contain;
    background: #fffdfa;
    animation: rise 0.42s var(--glide) both;
  }
  h2:focus-visible,
  .said:focus-visible {
    outline: none;
  }
  .view {
    position: relative;
    flex: 1 0 clamp(172px, 30svh, 320px);
    overflow: hidden;
    background: linear-gradient(#fdf1ec, #fae3ea);
  }
  .device {
    position: absolute;
    top: max(26px + env(safe-area-inset-top), 100% - 440px);
    left: 50%;
    width: 268px;
    margin: 0;
    padding: 7px;
    border-radius: 34px;
    translate: -50%;
  }
  .screen {
    position: relative;
    display: block;
    overflow: hidden;
    border-radius: 27px;
  }
  .device img {
    display: block;
    width: 100%;
    height: auto;
    border-radius: inherit;
    opacity: 1;
    animation: none;
  }
  .plant {
    position: absolute;
    bottom: -96px;
  }
  .plant img {
    display: block;
    width: 100%;
  }
  .plant .one,
  .plant .two {
    position: absolute;
    aspect-ratio: 1;
    translate: -50% -50%;
  }
  .cosmos {
    left: -6px;
    width: 104px;
    rotate: -3deg;
  }
  .cosmos .one {
    top: 6.9%;
    left: 62.5%;
    width: 71.3%;
  }
  .cosmos .two {
    top: 25.7%;
    left: 79.8%;
    width: 44.2%;
  }
  .daisy {
    right: -10px;
    width: 128px;
    rotate: 3deg;
  }
  .daisy .one {
    top: 10.4%;
    left: 36.2%;
    width: 51.5%;
  }
  .daisy .two {
    top: 28.5%;
    left: 14.7%;
    width: 31.9%;
  }
  .offer {
    position: relative;
    display: grid;
    gap: 14px;
    margin-top: -22px;
    padding: 22px 20px calc(18px + env(safe-area-inset-bottom));
    border-radius: 26px 26px 0 0;
    background: #fffdfa;
  }
  h2 {
    font-size: min(1.9rem, 7.6vw);
  }
  .deal {
    display: flex;
    align-items: center;
    gap: 16px;
  }
  strong {
    font: 590 min(3.5rem, 13.4vw) / 1 var(--serif);
    letter-spacing: -0.045em;
  }
  .deal span {
    display: grid;
    font-weight: 600;
    line-height: 1.3;
  }
  small {
    color: var(--ink-soft);
    font-size: 1rem;
    font-weight: 450;
  }
  ul {
    display: grid;
    gap: 9px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 11px;
    line-height: 1.25;
  }
  li svg {
    flex: none;
    fill: #b4557e;
  }
  li circle {
    fill: #ffd873;
  }
  .lp-buy {
    width: 100%;
    border: 0;
    font-family: inherit;
    cursor: pointer;
    white-space: normal;
  }
  .said {
    display: grid;
    gap: 4px;
  }
  .small {
    color: var(--ink-soft);
    font-size: 1rem;
    line-height: 1.5;
    text-align: center;
  }
  .close {
    position: absolute;
    z-index: 3;
    top: calc(12px + env(safe-area-inset-top));
    right: 12px;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border: 0;
    border-radius: 50%;
    color: var(--ink);
    background: rgb(255 253 250 / 0.86);
    cursor: pointer;
  }
  .close svg {
    width: 22px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: round;
  }
  /* The seller's form has its own air, and its frame its own height (`lib/billing/dodo.ts`). */
  .till {
    padding: 64px 8px calc(20px + env(safe-area-inset-bottom));
  }
  .declined {
    margin: 0 12px 18px;
    padding: 14px 18px;
    border-radius: 16px;
    font-size: 1rem;
    line-height: 1.45;
    background: #fbeee6;
    outline: none;
    transition: opacity 0.3s;
  }
  .declined.gone {
    opacity: 0;
  }
  .wait {
    display: grid;
    gap: 16px;
    padding: 0 12px;
  }
  .wait i {
    height: 50px;
    border-radius: 14px;
    background: linear-gradient(100deg, #f0e5e6 40%, #faf4f2 50%, #f0e5e6 60%) 0 0 / 300% 100%;
    animation: gleam 1.4s linear infinite;
  }
  .wait i:nth-of-type(2) {
    height: 180px;
  }
  /* A phone gives the form all its height. */
  @media (max-width: 899px) {
    .paying .view,
    .paying .offer {
      display: none;
    }
  }
  @media (min-width: 768px) {
    .layer {
      place-items: center;
      padding: 12px;
    }
    .sheet {
      width: min(100%, 520px);
      height: auto;
      max-height: calc(100dvh - 24px);
      border-radius: 32px;
      box-shadow: 0 40px 90px -24px rgb(48 40 66 / 0.55);
    }
  }
  @media (min-width: 900px) {
    .sheet {
      display: grid;
      grid-template-columns: 440px minmax(0, 1fr);
      align-items: center;
      width: min(100%, 1000px);
      height: min(690px, 100dvh - 24px);
      overflow: hidden;
    }
    .view {
      order: 2;
      height: 100%;
    }
    .paying .view {
      display: none;
    }
    .device {
      top: 88px;
      left: 58px;
      width: 740px;
      padding: 12px;
      translate: none;
    }
    .screen {
      border-radius: 23px;
    }
    .plant {
      bottom: -150px;
    }
    .cosmos {
      left: -34px;
      width: 164px;
    }
    .daisy {
      right: 14px;
      width: 200px;
    }
    .offer {
      gap: 20px;
      margin: 0;
      padding: 0 44px;
      background: none;
    }
    h2 {
      font-size: 3rem;
    }
    .small {
      text-align: left;
    }
    .till {
      align-self: stretch;
      padding: 60px 28px 24px;
      overflow-y: auto;
      background: #fff;
    }
  }
  @keyframes fade {
    from {
      opacity: 0;
    }
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(40px);
    }
  }
  @keyframes gleam {
    from {
      background-position: 100% 0;
    }
    to {
      background-position: 0 0;
    }
  }
</style>
