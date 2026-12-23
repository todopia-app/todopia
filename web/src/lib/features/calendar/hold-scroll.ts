// A finger that has lifted a card carries it (owner 2026-12-23): from then on its touch must not scroll the calendar. Only a
// non-passive `touchmove` can stop that, and only one that was there at the touch's start, so every card and bar has one
// (`carried`), as the sidebar's rows do; the scroller has none, so a touch that starts beside the cards scrolls on the
// compositor as before. Before the hold the listener lets everything through.

let carrying = 0;

/** From the lift to the touch's end: the lifted card's touch scrolls nothing. Returns what ends it. */
export function keepScroll(): () => void {
  carrying++;
  let done = false;
  return () => {
    if (!done) carrying--;
    done = true;
  };
}

const touchmove = (e: TouchEvent) => {
  if (carrying > 0 && e.cancelable) e.preventDefault();
};

/** The listener of a card or bar (an action on its button). */
export function carried(node: HTMLElement): { destroy(): void } {
  node.addEventListener("touchmove", touchmove, { passive: false });
  return { destroy: () => node.removeEventListener("touchmove", touchmove) };
}
