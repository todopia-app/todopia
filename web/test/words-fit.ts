const nameOf = (element: Element): string => {
  const classes = element.getAttribute('class')?.split(' ').filter((name) => !name.startsWith('svelte-')).join('.');
  return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ''} "${element.textContent!.trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
};
/** For browser tests: words among `among` that stick out of the page, are cut off or outgrow their button; `onPurpose` may. */
export function brokenWords(among: string, onPurpose: string): string[] {
  const width = document.documentElement.clientWidth;
  const found: string[] = [];
  if (document.documentElement.scrollWidth > width) found.push(`the page scrolls sideways: ${document.documentElement.scrollWidth} in ${width}`);
  for (const element of document.querySelectorAll(among)) {
    if (element.closest('svg') || element.closest(onPurpose) || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    // Words for those who listen: clipped away to nothing, so nobody sees them cut.
    if (getComputedStyle(element).clipPath === 'inset(50%)') continue;
    const hasWords = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
    if (!hasWords) continue;
    const range = document.createRange();
    range.selectNodeContents(element);
    const words = range.getBoundingClientRect();
    if (!words.width) continue;
    if (words.right > width + 1 || words.left < -1) found.push(`outside of the screen: ${nameOf(element)}`);
    // The nearest box that cuts, and whether the words reach over its edge.
    for (let box: Element | null = element; box && box !== document.body; box = box.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(box);
      if (overflowX === 'visible' && overflowY === 'visible') continue;
      if (overflowX === 'auto' || overflowX === 'scroll') break;
      const edge = box.getBoundingClientRect();
      if (words.right > edge.right + 1.5 || words.left < edge.left - 1.5) found.push(`cut at the side: ${nameOf(element)}`);
      else if (words.bottom > edge.bottom + 3 && overflowY !== 'auto' && overflowY !== 'scroll') found.push(`cut below: ${nameOf(element)}`);
      break;
    }
    // A button around words it does not hold.
    const button = element.closest('button, a.btn, .chip, .pill');
    if (button) {
      const edge = button.getBoundingClientRect();
      if (words.right > edge.right + 1.5 || words.left < edge.left - 1.5 || words.bottom > edge.bottom + 3) found.push(`outgrows its button: ${nameOf(element)}`);
    }
  }
  return [...new Set(found)];
}

/**
 * For browser tests: the fonts are there and every entrance is over; what moves for ever goes on. A page fades in from
 * nothing, and `brokenWords` passes over what cannot be seen: measured too early, a page has no words and no mistakes.
 * Transitions are left alone: a card that rises under a pointer on its lower edge finds no peace.
 */
export async function atRest(): Promise<void> {
  await document.fonts.ready;
  const entrances = () => document.getAnimations().filter((animation) => !(animation instanceof CSSTransition) && animation.playState !== 'finished' && animation.effect?.getComputedTiming().iterations !== Infinity);
  for (let left = entrances(); left.length; left = entrances()) for (const animation of left) animation.finish();
}
