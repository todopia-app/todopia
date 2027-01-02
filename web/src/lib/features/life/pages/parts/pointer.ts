const HOLD_MS = 260;
/** A mouse has to travel this far before a click becomes a drag. */
const MOUSE_SLACK = 4;
/** A finger that travels this far before the hold is over wants to scroll. */
const TOUCH_SLACK = 8;

export interface Drag {
  /** `hold`: a finger holds first, so the page can still scroll. `now`: for handles that do nothing else. */
  start: 'hold' | 'now';
  onstart?: () => void;
  onmove: (dx: number, dy: number, event: PointerEvent) => void;
  /** The pointer was let go after a drag. */
  ondrop: () => void;
  /** Escape, or the browser took the pointer away. */
  oncancel: () => void;
}

/** Call it from `pointerdown`. A press that never becomes a drag stays an ordinary click. */
export function dragFrom(down: PointerEvent, drag: Drag): void {
  if (down.button !== 0) return;
  const element = down.currentTarget as HTMLElement;
  const byFinger = down.pointerType !== 'mouse';
  const listening = new AbortController();
  let live = false;
  let hold: ReturnType<typeof setTimeout> | undefined;

  const begin = () => {
    live = true;
    element.setPointerCapture?.(down.pointerId);
    if (byFinger && drag.start === 'hold') navigator.vibrate?.(8);
    drag.onstart?.();
  };
  const stop = () => {
    clearTimeout(hold);
    listening.abort();
  };
  const cancel = () => {
    stop();
    if (live) drag.oncancel();
  };

  const move = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    const dx = event.clientX - down.clientX;
    const dy = event.clientY - down.clientY;
    if (!live) {
      const distance = Math.hypot(dx, dy);
      if (byFinger) {
        if (distance > TOUCH_SLACK) stop();
        return;
      }
      if (distance < MOUSE_SLACK) return;
      begin();
    }
    drag.onmove(dx, dy, event);
  };
  const up = (event: PointerEvent) => {
    if (event.pointerId !== down.pointerId) return;
    stop();
    if (!live) return;
    swallowClick();
    drag.ondrop();
  };

  const { signal } = listening;
  window.addEventListener('pointermove', move, { signal });
  window.addEventListener('pointerup', up, { signal });
  window.addEventListener('pointercancel', cancel, { signal });
  window.addEventListener('keydown', (event) => event.key === 'Escape' && cancel(), { signal });
  element.addEventListener('touchmove', (event) => live && event.preventDefault(), { signal, passive: false });
  element.addEventListener('contextmenu', (event) => live && event.preventDefault(), { signal });

  if (drag.start === 'now') begin();
  else if (byFinger) hold = setTimeout(begin, HOLD_MS);
}

/** Call it from `pointerdown`: a finger that holds still asks for what the right button does. */
export function holdFrom(down: PointerEvent, onhold: (at: { x: number; y: number }) => void): void {
  if (down.pointerType === 'mouse') return;
  const nothing = () => {};
  dragFrom(down, { start: 'hold', onstart: () => onhold({ x: down.clientX, y: down.clientY }), onmove: nothing, ondrop: nothing, oncancel: nothing });
}

/** Where a menu opens that a key asked for: under the element. Undefined for every other key. */
export function menuKeyAt(event: KeyboardEvent): { x: number; y: number } | undefined {
  if (event.isComposing || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return undefined;
  const { left, bottom } = (event.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: left, y: bottom };
}

/** Letting go of a drag also sends a click, which must not open what was dragged. The click of a new press is not that one. */
function swallowClick(): void {
  const listening = new AbortController();
  const stop = () => listening.abort();
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
    stop();
  };
  const early = { capture: true, signal: listening.signal };
  window.addEventListener('click', swallow, early);
  window.addEventListener('pointerdown', stop, early);
  setTimeout(stop, 60);
}
