import { prefersReducedMotion } from 'svelte/motion';

// The rows of a list of tasks on their way to new places: each goes from where it was seen, a finished one goes down behind
// the others, and the one that comes up rises into the free place. Rows are `[data-row]`, `[data-small]` once they are
// finished, and the small ones stand in `[data-below]`, which opens as they come, so that nothing under the list jumps.

const HOW = { duration: 320, easing: 'cubic-bezier(0.3, 0.75, 0.3, 1)' };

interface Spot {
  row: HTMLElement;
  box: DOMRect;
  isSmall: boolean;
}
export interface Stood {
  rows: Map<string, Spot>;
  below: number;
  /** The row that had the focus. */
  focus?: string;
}

const belowOf = (list: Element) => list.querySelector<HTMLElement>('[data-below]');
const rowsOf = (list: Element) => [...list.querySelectorAll<HTMLElement>('[data-row]')];

/** Before the change, with everything that still moves where it is seen. */
export function stood(list: HTMLElement): Stood {
  const rows = new Map(rowsOf(list).map((row) => [row.dataset.row!, { row, box: row.getBoundingClientRect(), isSmall: row.dataset.small !== undefined }]));
  const focus = list.contains(document.activeElement) ? document.activeElement!.closest<HTMLElement>('[data-row]')?.dataset.row : undefined;
  return { rows, below: belowOf(list)?.offsetHeight ?? 0, ...(focus !== undefined && { focus }) };
}

/** After it. */
export function shuffle(list: HTMLElement, was: Stood): void {
  const rows = rowsOf(list);
  if (was.focus !== undefined && !was.rows.get(was.focus)?.row.isConnected) {
    const row = rows.find((one) => one.dataset.row === was.focus) ?? rows[0];
    row?.querySelector<HTMLElement>('button, input')?.focus({ preventScroll: true });
  }
  if (prefersReducedMotion.current) return;
  const isSame = rows.length === was.rows.size && rows.every((row) => was.rows.get(row.dataset.row!)?.row === row);
  const below = belowOf(list);
  if (isSame && (below?.offsetHeight ?? 0) === was.below) return;

  for (const row of rows) for (const animation of row.getAnimations()) if (animation.id === 'shuffle') animation.cancel();
  // The room first: what is measured next is the list as it is at the start of the motion.
  if (below && below.offsetHeight !== was.below) below.animate({ height: [`${was.below}px`, `${below.offsetHeight}px`] }, HOW);
  /** How far the row above comes: one that is new comes after it, never over it. */
  let pace = 0;
  const ghosts: [HTMLElement, DOMRect, number][] = [];
  for (const row of rows) {
    const before = was.rows.get(row.dataset.row!);
    const box = row.getBoundingClientRect();
    const isSmall = row.dataset.small !== undefined;
    let frames: Keyframe[] | PropertyIndexedKeyframes;
    if (before && before.isSmall === isSmall) {
      const by = before.box.top - box.top;
      pace = by;
      if (Math.abs(by) < 2) continue;
      frames = { translate: [`0 ${by}px`, '0 0'] };
    } else if (before && isSmall) {
      ghosts.push([before.row, before.box, box.top - before.box.top - (before.box.height - box.height) / 2]);
      frames = { opacity: [0, 0, 1], offset: [0, 0.45, 1] };
    } else {
      frames = isSmall ? { opacity: [0, 1] } : { opacity: [0, 0.2, 1], translate: [`0 ${Math.max(18, pace)}px`, '0 0'] };
    }
    row.animate(frames, { ...HOW, id: 'shuffle' });
  }
  const from = list.getBoundingClientRect();
  for (const [row, { left, top, width, height }, by] of ghosts) {
    const ghost = row.cloneNode(true) as HTMLElement;
    for (const name of ['data-row', 'draggable']) ghost.removeAttribute(name);
    ghost.classList.add('sinking');
    ghost.inert = true;
    ghost.ariaHidden = 'true';
    Object.assign(ghost.style, { position: 'absolute', margin: '0', left: `${left - from.left}px`, top: `${top - from.top}px`, width: `${width}px`, height: `${height}px` });
    // First in the list, so that the others pass in front of it.
    list.prepend(ghost);
    ghost.animate({ translate: ['0 0', `0 ${by}px`], opacity: [1, 0, 0], offset: [0, 0.7, 1] }, { ...HOW, fill: 'forwards' }).onfinish = () => ghost.remove();
  }
}
