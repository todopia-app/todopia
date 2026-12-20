/** No scroll for this long, and the page stands still. */
const STILL_MS = 300;

/**
 * Runs `then` once the page has stood still for a moment: work that can hold a frame (a mascot being built is up to 0.15 s)
 * never lands in a scroll. Returns what calls it off.
 */
export function whenStill(then: () => void): () => void {
  const off = new AbortController();
  let timer = 0;
  const wait = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      off.abort();
      then();
    }, STILL_MS);
  };
  window.addEventListener("scroll", wait, { passive: true, signal: off.signal });
  wait();
  return () => {
    clearTimeout(timer);
    off.abort();
  };
}
