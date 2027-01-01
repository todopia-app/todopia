/** How long nobody touches anything before the pictures rest: a planner stays open all day, and motion costs battery. */
export const REST_AFTER_MS = 60_000;
const INPUTS = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchmove', 'focus'] as const;

const sleepers = new Set<(isAway: boolean) => void>();
let isAway = false;
let lastInput = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function tell(away: boolean): void {
  if (isAway === away) return;
  isAway = away;
  for (const sleeper of sleepers) sleeper(away);
}
function wait(ms: number): void {
  timer = setTimeout(() => {
    const left = lastInput + REST_AFTER_MS - Date.now();
    if (left > 0) return wait(left);
    timer = undefined;
    tell(true);
  }, ms);
}
function onInput(): void {
  lastInput = Date.now();
  if (timer === undefined) wait(REST_AFTER_MS);
  tell(false);
}

/** Tells when nobody has touched anything for a minute, and when somebody does again. */
function watchPresence(sleeper: (isAway: boolean) => void): () => void {
  if (!sleepers.size) {
    for (const input of INPUTS) addEventListener(input, onInput, { passive: true, capture: true });
    onInput();
  }
  sleepers.add(sleeper);
  return () => {
    sleepers.delete(sleeper);
    if (sleepers.size) return;
    for (const input of INPUTS) removeEventListener(input, onInput, { capture: true });
    clearTimeout(timer);
    timer = undefined;
  };
}

/**
 * Rests the CSS animations inside an element while it is off screen or nobody is there: `<svg {@attach pauseOffScreen}>`.
 * A hidden tab already rests by itself.
 */
export function pauseOffScreen(element: Element): () => void {
  let isSeen = true;
  let nobody = false;
  const update = () => element.toggleAttribute('data-resting', !isSeen || nobody);
  const observer = new IntersectionObserver(
    ([entry]) => {
      isSeen = entry!.isIntersecting;
      update();
    },
    { rootMargin: '80px' }
  );
  observer.observe(element);
  const leave = watchPresence((away) => {
    nobody = away;
    update();
  });
  return () => {
    observer.disconnect();
    leave();
  };
}

/** Calls `tick` on every frame while the element is on screen and somebody is there; `seconds` is the time since the last call, at most 50 ms. */
export function whileVisible(element: Element, tick: (seconds: number, now: number) => void): () => void {
  let frame = 0;
  let last = 0;
  let isSeen = false;
  let nobody = false;
  const step = (now: number) => {
    frame = requestAnimationFrame(step);
    tick(last ? Math.min(0.05, (now - last) / 1000) : 1 / 60, now);
    last = now;
  };
  const update = () => {
    cancelAnimationFrame(frame);
    last = 0;
    if (isSeen && !nobody) frame = requestAnimationFrame(step);
  };
  const observer = new IntersectionObserver(([entry]) => {
    isSeen = entry!.isIntersecting;
    update();
  });
  observer.observe(element);
  const leave = watchPresence((away) => {
    nobody = away;
    update();
  });
  return () => {
    observer.disconnect();
    leave();
    cancelAnimationFrame(frame);
  };
}

export const wantsLessMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
