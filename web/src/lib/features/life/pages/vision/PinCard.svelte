<script lang="ts">
  import Pencil from '@lucide/svelte/icons/pencil';
  import RotateCw from '@lucide/svelte/icons/rotate-cw';
  import X from '@lucide/svelte/icons/x';
  import type { Pin } from '../../../../life/domain/types';
  import Photo from '../../art/Photo.svelte';
  import { usePlanner } from '../../../../life/planner.svelte';
  import { isEnter } from '../../ui/keys';
  import { dragFrom } from '../parts/pointer';
  import { placeOf, ratioOf, spotOf, widened, type Fold } from './board';

  interface Props {
    pin: Pin;
    fold: Fold | null;
    boardWidth: number;
    held: boolean;
    selected: boolean;
    writing: boolean;
    onselect: () => void;
    /** A drag shows the pin like this for now; null puts it back. */
    onhold: (pin: Pin | null) => void;
    onsave: (pin: Pin) => void;
    onwrite: (on: boolean) => void;
    onremove: () => void;
  }
  let { pin, fold, boardWidth, held, selected, writing, onselect, onhold, onsave, onwrite, onremove }: Props = $props();

  const planner = usePlanner();
  const t = $derived(planner.t.board);
  const isWords = $derived(pin.words !== undefined);
  const text = $derived((isWords ? pin.words : pin.cap)?.trim() ?? '');
  const invitation = $derived(isWords ? t.yourWords : t.caption);
  const spot = $derived(spotOf(pin, fold));
  /** Its own value, so that moving the pin does not load the picture again. */
  const photoId = $derived(pin.photo);
  const picture = $derived(photoId ? planner.photos.url(photoId) : null);

  let card: HTMLElement;

  function drag(down: PointerEvent, change: 'place' | 'size' | 'tilt') {
    if (writing || planner.locked) return;
    down.stopPropagation();
    const before = pin;
    const from = spot;
    const box = card.getBoundingClientRect();
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const angleTo = (event: PointerEvent) => (Math.atan2(event.clientY - centre.y, event.clientX - centre.x) * 180) / Math.PI;
    const startAngle = angleTo(down);
    let after = before;

    const moves = {
      place: (dx: number, dy: number) => ({ ...before, ...placeOf({ ...from, x: from.x + (dx / boardWidth) * 100, y: from.y + dy }, fold) }),
      size: (dx: number) => ({ ...before, w: widened(before, (dx / boardWidth) * 100, fold) }),
      tilt: (_dx: number, _dy: number, event: PointerEvent) => ({ ...before, r: before.r + angleTo(event) - startAngle })
    };
    dragFrom(down, {
      start: change === 'place' ? 'hold' : 'now',
      onstart: () => {
        onselect();
        onhold(before);
      },
      onmove: (dx, dy, event) => {
        after = moves[change](dx, dy, event);
        onhold(after);
      },
      ondrop: () => {
        if (after !== before) onsave(after);
        onhold(null);
      },
      oncancel: () => onhold(null)
    });
  }

  function byKeys(event: KeyboardEvent) {
    if (event.target !== card || planner.locked) return;
    const steps: Record<string, () => Pin> = {
      ArrowLeft: () => ({ ...pin, ...placeOf({ ...spot, x: spot.x - 1 }, fold) }),
      ArrowRight: () => ({ ...pin, ...placeOf({ ...spot, x: spot.x + 1 }, fold) }),
      ArrowUp: () => ({ ...pin, ...placeOf({ ...spot, y: spot.y - 10 }, fold) }),
      ArrowDown: () => ({ ...pin, ...placeOf({ ...spot, y: spot.y + 10 }, fold) }),
      '+': () => ({ ...pin, w: widened(pin, 2, null) }),
      '-': () => ({ ...pin, w: widened(pin, -2, null) }),
      '[': () => ({ ...pin, r: pin.r - 2 }),
      ']': () => ({ ...pin, r: pin.r + 2 })
    };
    if (event.key === 'Enter') {
      event.preventDefault();
      onwrite(true);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      onremove();
    } else if (steps[event.key]) {
      event.preventDefault();
      onsave(steps[event.key]!());
    }
  }

  function finishWriting(field: HTMLTextAreaElement) {
    if (!writing) return;
    onwrite(false);
    const written = field.value.trim();
    if (isWords && !written) return onremove();
    if (written !== text) onsave(isWords ? { ...pin, words: written } : { ...pin, cap: written });
  }
  const takeFocus = (field: HTMLTextAreaElement) => {
    field.focus();
    field.select();
  };
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
 class={['vi', { act: held, wd: isWords, selected }]}



  role="group"
  tabindex="0"
  aria-label={isWords ? t.wordsLabel(text || invitation) : t.pictureLabel(text || invitation)}
  aria-keyshortcuts="Enter Delete ArrowLeft ArrowRight ArrowUp ArrowDown + - [ ]"
  bind:this={card}
  style:left="{spot.x}%"
  style:top="{spot.y}px"
  style:width="{spot.w}%"
  style:transform="rotate({pin.r}deg)"
  onpointerdown={(event) => drag(event, 'place')}
  onfocus={onselect}
  onclick={onselect}
  ondblclick={() => planner.locked || onwrite(true)}
  onkeydown={byKeys}
>
  {#if !isWords}
    <div class="ph" style:aspect-ratio={ratioOf(pin)}>
      {#if picture}
        {#await picture then address}{#if address}<img src={address} alt={text} draggable="false" />{/if}{/await}
      {:else if pin.art}
        <Photo art={pin.art} />
      {/if}
    </div>
  {/if}

  {#if writing}
    <textarea
      value={text}
      aria-label={invitation}
      placeholder={invitation}
      enterkeyhint="done"
      {@attach takeFocus}
      onpointerdown={(event) => event.stopPropagation()}
      onblur={(event) => finishWriting(event.currentTarget)}
      onkeydown={(event) => {
        if (isEnter(event) || event.key === 'Escape') {
          event.preventDefault();
          event.currentTarget.blur();
          card.focus();
        }
      }}
    ></textarea>
  {:else}
    <p class={{ faint: !text }}>{text || invitation}</p>
  {/if}

  {#if !planner.locked}
    <button class="vx" aria-label={planner.t.common.remove} onpointerdown={(event) => event.stopPropagation()} onclick={onremove}><X size={13} /></button>
    <button class="vr" aria-label={t.turn} tabindex="-1" onpointerdown={(event) => drag(event, 'tilt')}><RotateCw size={12} /></button>
    <button class="vs" aria-label={t.resize} tabindex="-1" onpointerdown={(event) => drag(event, 'size')}></button>
  {/if}
  {#if selected && !writing && !planner.locked}
    <button class="write" aria-label={t.write} onpointerdown={(event) => event.stopPropagation()} onclick={() => onwrite(true)}><Pencil size={13} /></button>
  {/if}
</div>

<style>
  .vi {
    -webkit-touch-callout: none;
  }
  .vi p {
    overflow-wrap: break-word;
  }
  :global([data-scheme='dark']) .vi.wd p {
    color: #322b40;
  }
  .vi .faint {
    opacity: 0.55;
  }
  .vi.selected {
    z-index: 1;
  }
  .vi.act {
    z-index: 2;
  }
  .vi.selected .vx,
  .vi.selected .vr,
  .vi.selected .vs,
  .vx:focus-visible,
  :global(:where(html:not([data-input="pointer"]))) .vi:focus-within .vx {
    opacity: 1;
  }
  .vr,
  .vs {
    touch-action: none;
  }
  .write {
    display: none;
  }

  /* Fingers need bigger handles, and hidden ones must not catch a tap. */
  @media (hover: none), (max-width: 767px) {
    .vi:not(.selected) .vx,
    .vi:not(.selected) .vr,
    .vi:not(.selected) .vs {
      opacity: 0;
      pointer-events: none;
    }
    .vi .vx,
    .vi .vr,
    .vi .write {
      width: 34px;
      height: 34px;
    }
    .vi .vx {
      right: -12px;
      top: -12px;
    }
    .vi .vr {
      left: -12px;
      top: -12px;
    }
    .vi .vs {
      right: -10px;
      bottom: -10px;
      width: 26px;
      height: 26px;
    }
    .vi .write {
      position: absolute;
      left: -12px;
      bottom: -12px;
      display: grid;
      place-items: center;
      border-radius: 50%;
      background: #fff;
      color: #4b4038;
      box-shadow: 0 3px 9px rgba(0, 0, 0, 0.2);
    }
    .vx::after,
    .vr::after,
    .vs::after,
    .write::after {
      content: '';
      position: absolute;
      inset: -9px;
    }
  }
  @media (max-width: 767px) {
    .vi.wd {
      padding: 8px 10px;
    }
    .vi.wd p,
    .vi.wd textarea {
      padding: 3px 0;
      font-size: 15px;
      min-height: 0;
    }
    .vi:not(.wd) {
      padding: 7px 7px 0;
    }
    .vi:not(.wd) p {
      padding: 7px 2px 9px;
      font-size: 14.5px;
      min-height: 34px;
    }
  }
</style>
