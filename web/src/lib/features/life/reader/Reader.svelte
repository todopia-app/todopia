<script lang="ts">
  import './reader.css';
  import { onDestroy, tick, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { MediaQuery } from 'svelte/reactivity';
  import { t } from '../../../core/i18n';
  import { deviceStorage } from '../../../life/device';
  import { usePlanner } from '../../../life/planner.svelte';
  import { useLook } from '../look.svelte';
  import { PHONE } from '../phone';
  import { BOOK_PROBLEMS } from '../today/book-file';
  import { giveBack, isByKeys } from '../ui/give-back';
  import ChosenBar from './ChosenBar.svelte';
  import DeskFace from './DeskFace.svelte';
  import NoteCard from './NoteCard.svelte';
  import Over from './Over.svelte';
  import PhoneFace from './PhoneFace.svelte';
  import { Reading } from './reading.svelte';
  import { familyOf, paperOf } from './settings';

  // A book of the person's own, open over everything (own books spec §5). `reading.svelte.ts` reads; a phone and a computer have
  // a face of their own (`PhoneFace`, `DeskFace`), and what both share lies here: the page, its keys, its two small windows.
  interface Props {
    /** The id of a book with a file. */
    id: string;
    onclose: () => void;
  }
  let { id, onclose }: Props = $props();

  const planner = usePlanner();
  const look = useLook();
  // A tablet held upright is read like a phone.
  const phone = new MediaQuery(`(${PHONE}), (max-height: 500px), (pointer: coarse) and (max-width: 1000px)`);
  const reading = untrack(
    () =>
      new Reading({
        planner,
        id,
        storage: deviceStorage(),
        device: { phone: phone.current, still: prefersReducedMotion.current },
        edges: () => (phone.current ? { top: edge('top') + 26, bottom: edge('bottom') + 38 } : { top: 66, bottom: 56 })
      })
  );
  onDestroy(() => reading.close());
  $effect(() => reading.watch());

  let root = $state<HTMLDialogElement>();
  let face = $state<{ press(x: number): void; escape(): boolean; show(panel: 'contents' | 'search' | 'look'): void }>();

  /** The notch and the line at the bottom of a phone, in pixels. */
  function edge(side: 'top' | 'bottom'): number {
    return root ? parseFloat(getComputedStyle(root).getPropertyValue(side === 'top' ? 'padding-top' : 'padding-bottom')) || 0 : 0;
  }

  const title = $derived(reading.book?.title ?? '');
  const colours = $derived(paperOf(reading.settings, look.scheme));

  function open(dialog: HTMLDialogElement) {
    const opener = document.activeElement;
    const byKeys = isByKeys();
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.rd-stage')?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      giveBack(opener, byKeys);
    };
  }
  function page(host: HTMLElement) {
    untrack(() => void tick().then(() => reading.open(host)));
  }

  reading.onpress = (x, event) => {
    if (reading.note) return void (reading.note = null);
    if (reading.press(event)) return;
    if (reading.chosen) return reading.unchoose();
    face?.press(x);
  };

  /** One step back: the small windows, the panels, the book. */
  function escape() {
    if (reading.note) reading.note = null;
    else if (reading.chosen) reading.unchoose();
    else if (reading.isOver) reading.isOver = false;
    else if (!face?.escape()) onclose();
  }

  const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && target.matches('input:not([type=range], [type=checkbox]), textarea, select');
  /** In a layout without Latin letters, by its place on the keyboard. */
  const isLetter = ({ key, code }: KeyboardEvent, letter: string) => key.toLowerCase() === letter || (key.length === 1 && key > '\x7f' && code === `Key${letter.toUpperCase()}`);
  function keys(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing) return;
    const isCommand = (event.metaKey || event.ctrlKey) && !event.altKey;
    if (isCommand && !event.shiftKey && isLetter(event, 'f')) {
      event.preventDefault();
      return face?.show('search');
    }
    // A field has its own.
    if (isCommand && isLetter(event, 'z') && !isTyping(event.target)) {
      event.preventDefault();
      return void (event.shiftKey ? reading.redo() : reading.undo());
    }
    if (event.metaKey || event.ctrlKey || event.altKey || isTyping(event.target)) return;
    const act = KEYS[event.key] ?? KEYS[event.code];
    // A button that has the focus takes Space, a slider the arrows too.
    const taken = event.target instanceof Element ? (event.target.closest('input') ? /^( |Arrow|Home|End|Page)/ : event.target.closest('button, a') ? /^ $/ : null) : null;
    if (!act || taken?.test(event.key)) return;
    event.preventDefault();
    act(event);
  }
  const KEYS: Record<string, (event: KeyboardEvent) => void> = {
    ArrowRight: () => reading.next(),
    ArrowDown: () => reading.next(),
    PageDown: () => reading.next(),
    ' ': ({ shiftKey }) => (shiftKey ? reading.previous() : reading.next()),
    ArrowLeft: () => reading.previous(),
    ArrowUp: () => reading.previous(),
    PageUp: () => reading.previous(),
    Home: () => void reading.goToShare(0),
    End: () => void reading.goToShare(1),
    '+': () => reading.step(reading.isPdf ? 'zoom' : 'size', 1),
    '=': () => reading.step(reading.isPdf ? 'zoom' : 'size', 1),
    '-': () => reading.step(reading.isPdf ? 'zoom' : 'size', -1),
    '/': () => face?.show('search'),
    // By their place on the keyboard: the letters are the same in every layout.
    KeyB: () => reading.toggleBookmark(),
    KeyT: () => face?.show('contents'),
    KeyA: () => face?.show('look'),
    KeyL: () => reading.listen(),
    KeyF: () => void wholeScreen()
  };

  let isWhole = $state(false);
  async function wholeScreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // The browser says no; the window stays as it is.
    }
  }
</script>

<!-- On the window: a panel that closes with the focus in it leaves it to nobody. -->
<svelte:window onkeydown={keys} />
<svelte:document onfullscreenchange={() => (isWhole = document.fullscreenElement !== null)} />

<dialog
  class="rd"
  aria-modal="true"
  aria-label={title}
  data-dark={colours.dark || undefined}
  bind:this={root}
  {@attach open}
  style:--paper={colours.paper}
  style:--ink={colours.ink}
  style:--book-font={familyOf(reading.settings.font)}
  style:--book-size="{reading.settings.size}px"
  style:--book-weight={reading.settings.weight}
  style:--book-line={reading.settings.line}
  style:--book-gap={reading.settings.gap}
  style:--book-indent={reading.settings.indent}
  style:--book-align={reading.settings.justify ? 'justify' : 'start'}
  style:--book-hyphens={reading.settings.hyphens ? 'auto' : 'manual'}
  oncancel={(event) => {
    event.preventDefault();
    event.stopPropagation();
    escape();
  }}
>
  <!-- It has the focus at first, so that the keys turn the pages and no button is lit. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="rd-stage" role="document" tabindex="0" {@attach page}></div>

  {#if reading.state.is === 'opening'}
    <div class="wait" role="status" aria-label={t('Opening the book…')}>
      <b>{title}</b>
      <i class={{ whole: reading.state.share === null }} style:--share={reading.state.share ?? 0}></i>
    </div>
  {:else if reading.state.is === 'missing' || reading.state.is === 'broken'}
    <div class="wait" role="alert">
      <b>{title}</b>
      <p>
        {#if reading.state.is === 'broken'}{BOOK_PROBLEMS[reading.state.why]}
        {:else if reading.state.why === 'offline'}{t('This book is not on this device yet. Connect to the internet to get it.')}
        {:else}{t('The file has not come from your other device yet. Open the app there and try again.')}{/if}
      </p>
      <button type="button" class="rd-btn" onclick={onclose}>{t('Back to the books')}</button>
    </div>
  {/if}

  {#if phone.current}
    <PhoneFace bind:this={face} {reading} {title} {onclose} />
  {:else}
    <DeskFace bind:this={face} {reading} {title} {onclose} {isWhole} onwhole={wholeScreen} />
  {/if}

  {#if reading.chosen}<ChosenBar {reading} low={phone.current} />{/if}
  {#if reading.note}<NoteCard {reading} />{/if}
  {#if reading.isOver}<Over {reading} {title} {onclose} />{/if}
  <div class="dim" style:opacity={(1 - reading.settings.brightness) * 0.92}></div>
</dialog>

<style>
  .rd {
    --shade: 11%;
    --shine: 30%;
    --soft: color-mix(in srgb, var(--ink) 7%, var(--paper));
    --line: color-mix(in srgb, var(--ink) 13%, transparent);
    --mut: color-mix(in srgb, var(--ink) 58%, var(--paper));
    --card: color-mix(in srgb, var(--paper) 96%, #fff);
    position: fixed;
    inset: 0;
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    margin: 0;
    /* Read by `edge`: the page keeps them free, the paper goes under them. */
    padding: env(safe-area-inset-top, 0px) 0 env(safe-area-inset-bottom, 0px);
    border: 0;
    overflow: hidden;
    color: var(--ink);
    background: var(--paper);
    font-family: var(--font-sans, system-ui, sans-serif);
    font-size: 14px;
    outline: none;
  }
  .rd[data-dark] {
    --shade: 26%;
    --shine: 6%;
    --card: color-mix(in srgb, var(--paper) 90%, #fff);
    color-scheme: dark;
  }
  .rd::backdrop {
    background: transparent;
  }
  .rd[open] {
    animation: open 0.28s ease-out;
  }
  @keyframes open {
    from {
      opacity: 0;
      transform: scale(0.985);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .rd[open] {
      animation: none;
    }
  }
  .wait {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    gap: 18px;
    align-items: center;
    justify-content: center;
    padding: 32px;
    text-align: center;
    pointer-events: none;
  }
  .wait b {
    max-width: 24em;
    font: 500 20px/1.35 var(--book-font);
  }
  .wait p {
    max-width: 30em;
    margin: 0;
    color: var(--mut);
    line-height: 1.5;
  }
  .wait :global(button) {
    pointer-events: auto;
  }
  .wait i {
    position: relative;
    width: 120px;
    height: 2px;
    overflow: hidden;
    border-radius: 2px;
    background: var(--line);
  }
  .wait i::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--ink);
    transform: scaleX(var(--share));
    transform-origin: 0 0;
  }
  .wait i.whole::after {
    width: 40%;
    transform: none;
    animation: along 1.1s ease-in-out infinite alternate;
  }
  @keyframes along {
    from {
      left: 0;
    }
    to {
      left: 60%;
    }
  }
  .dim {
    position: absolute;
    inset: 0;
    z-index: 60;
    background: #000;
    pointer-events: none;
  }
  /* The small things of both faces. */
  .rd :global(.rd-btn) {
    min-height: 38px;
    padding: 0 18px;
    border: 0;
    border-radius: 19px;
    background: var(--ink);
    color: var(--paper);
    font: 550 14px/1 inherit;
    cursor: var(--cursor-hand);
  }
  .rd :global(.rd-btn.quiet) {
    background: var(--soft);
    color: var(--ink);
  }
  .rd :global(.rd-icon) {
    display: grid;
    flex: none;
    place-items: center;
    width: 38px;
    height: 38px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: inherit;
    cursor: var(--cursor-hand);
  }
  .rd :global(.rd-icon[aria-pressed='true']),
  .rd :global(.rd-icon[aria-expanded='true']) {
    background: var(--soft);
  }
  @media (hover: hover) {
    .rd :global(.rd-icon:hover:not(:disabled)) {
      background: var(--soft);
    }
  }
  .rd :global(:is(.rd-icon, .rd-btn):disabled) {
    opacity: 0.35;
    cursor: var(--cursor-arrow);
  }
  /* For keys alone: a press leaves no frame behind, whatever is typed after it. */
  :global(:where(html:not([data-input='pointer']))) .rd :global(:is(button, a, input, [tabindex]):focus-visible) {
    outline: 2px solid color-mix(in srgb, var(--ink) 60%, transparent);
    outline-offset: 2px;
  }
  /* The app leaves fields their frame; a slider is none. */
  :global(:where(html[data-input='pointer'])) .rd :global(input[type='range']:focus-visible) {
    outline: none;
  }
</style>
