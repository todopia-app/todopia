<script module lang="ts">
  /** How the parts of a book are turned. A book comes into the hand as it stood: half open under the pointer. */
  export type Pose = Map<string, { transform: string; width: string; opacity: string }>;

  const PARTS = ['.cover', '.front', '.spine', '.sp', '.cv'];

  export function poseOf(stand: Element): Pose {
    return new Map(
      PARTS.flatMap((part) => {
        const element = stand.querySelector(part);
        if (!element) return [];
        const { transform, width, opacity } = getComputedStyle(element);
        return [[part, { transform, width, opacity }]];
      })
    );
  }

  interface Point {
    x: number;
    y: number;
  }
  const EASING = 'cubic-bezier(0.22, 0.8, 0.3, 1)';
  const LIFT_MS = 160;
</script>

<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import type { Book } from '../../../../life/domain/types';
  import Cover from '../../today/Cover.svelte';
  import Spine from '../../today/Spine.svelte';
  import type { Shelf } from './racks';

  interface Props {
    book: Book;
    /** The shelf it was taken from: a finished book is a spine in the hand, too. */
    shelf: Shelf;
    widths: Record<'now' | 'want', number>;
    /** The point of the book that was taken hold of. It stays under the pointer. */
    grip: Point;
    pose: Pose;
    /** What the shelves roll in: they may roll on while the book glides to its place. */
    scroller: HTMLElement | null;
    onlanded: () => void;
  }
  let { book, shelf, widths, grip, pose, scroller, onlanded }: Props = $props();

  let flying: HTMLElement;
  let lift: HTMLElement;
  let shade: HTMLElement;
  let inHand: HTMLElement;
  /** The shelf it goes to, once it was let go. */
  let landing = $state<Shelf>();
  /** It looks otherwise there. */
  let settled = $state<HTMLElement>();

  let at: Point = { x: 0, y: 0 };
  let gliding: Animation | undefined;
  let following = new AbortController();
  onDestroy(() => following.abort());

  const isStill = () => prefersReducedMotion.current;

  let wide = 0;
  /** How wide the book is in the hand. */
  export const width = (): number => wide;

  onMount(() => {
    wide = (inHand.firstElementChild as HTMLElement).offsetWidth;
    if (isStill()) return;
    lift.animate({ transform: ['none', getComputedStyle(lift).transform] }, { duration: LIFT_MS, easing: EASING });
    shade.animate({ opacity: [0, 1] }, LIFT_MS);
    for (const [part, { transform, width, opacity }] of pose) {
      inHand.querySelector(part)?.animate([{ transform, width, opacity }, {}], { duration: LIFT_MS, easing: EASING });
    }
  });

  /** Only this moves while the book is carried. In the window, as everything here. */
  export function moveTo(x: number, y: number): void {
    at = { x, y };
    flying.style.transform = `translate(${x}px, ${y}px)`;
  }

  /** The book was let go: it glides to `place` and turns into what it is on that shelf. */
  export async function land(to: Shelf, place: Point): Promise<void> {
    landing = to;
    await tick();
    const duration = isStill() ? 0 : Math.min(300, 180 + Math.hypot(place.x - at.x, place.y - at.y) * 0.25);
    const how: KeyframeAnimationOptions = { duration, easing: EASING, fill: 'forwards' };
    flying.style.setProperty('--glide', `${duration}ms`);
    lift.animate({ transform: [getComputedStyle(lift).transform, 'none'] }, how);
    shade.animate({ opacity: [getComputedStyle(shade).opacity, '0'] }, how);
    if (settled) {
      // Both looks fill one box all the way; the new one comes over the old one.
      const [a, b] = [inHand, settled].map((look) => look.firstElementChild as HTMLElement) as [HTMLElement, HTMLElement];
      const across = b.offsetWidth / a.offsetWidth;
      const down = b.offsetHeight / a.offsetHeight;
      inHand.animate({ transform: ['none', `scale(${across}, ${down})`] }, how);
      inHand.animate({ opacity: [1, 1, 0], offset: [0, 0.3, 1] }, how);
      settled.animate({ transform: [`scale(${1 / across}, ${1 / down})`, 'none'] }, how);
      settled.animate({ opacity: [0, 1, 1], offset: [0, 0.3, 1] }, how);
    }
    glide(place, duration);
  }

  /** The place it glides to has moved. */
  export function aim(place: Point): void {
    if (!gliding || (place.x === at.x && place.y === at.y)) return;
    glide(place, Number(gliding.effect!.getTiming().duration));
  }

  function glide(place: Point, duration: number): void {
    following.abort();
    following = new AbortController();
    const from = getComputedStyle(flying);
    const start = { transform: from.transform, translate: from.translate };
    gliding?.cancel();
    moveTo(place.x, place.y);
    flying.style.translate = '';
    gliding = flying.animate([start, {}], { duration, easing: EASING });
    gliding.onfinish = onlanded;
    const top = scroller?.scrollTop ?? 0;
    scroller?.addEventListener('scroll', () => (flying.style.translate = `0 ${top - scroller.scrollTop}px`), { signal: following.signal });
  }
</script>

{#snippet look(shelf: Shelf)}
  {#if shelf === 'done'}<Spine {book} onclick={() => {}} />{:else}<Cover {book} width={widths[shelf]} />{/if}
{/snippet}

<div class="flying" aria-hidden="true" inert bind:this={flying}>
  <div class="lift" style:transform-origin="{grip.x}px {grip.y}px" bind:this={lift}>
    <div class="shade" bind:this={shade}></div>
    <div class={['look', { picked: shelf === 'done' && landing !== 'done' }]} bind:this={inHand}>{@render look(shelf)}</div>
    {#if landing && landing !== shelf}<div class="look settled" bind:this={settled}>{@render look(landing)}</div>{/if}
  </div>
</div>

<style>
  .flying {
    position: fixed;
    z-index: 40;
    left: 0;
    top: 0;
    pointer-events: none;
    will-change: transform;
  }
  .lift {
    position: relative;
    transform: rotate(-2deg) scale(1.03);
  }
  .shade {
    position: absolute;
    inset: 4px;
    border-radius: 6px;
    box-shadow: 0 16px 22px -2px rgb(20 8 0 / 0.38);
  }
  .look {
    position: relative;
    width: max-content;
    transform-origin: 0 0;
  }
  .settled {
    position: absolute;
    left: 0;
    top: 0;
  }
  /* With less motion the app turns every transition into a very short one, and the book would follow the hand a frame late. */
  .flying,
  .lift,
  .shade,
  .look {
    transition-property: none !important;
  }
  /* A spine that was open in the hand closes while it glides. */
  .look :global(:is(.cover, .front, .spine, .sp, .cv)) {
    animation: none;
    transition-duration: var(--glide, 0s);
  }
</style>
