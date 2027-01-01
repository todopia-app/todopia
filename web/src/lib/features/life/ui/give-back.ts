import { inputMode } from '../../../ui';

const WRITES = 'input, textarea, select, [contenteditable="true"]';

/** Whether keys drive now. Asked when something opens: by the time it closes, `Esc` has said "pointer" (`ui/input-modality.ts`). */
export const isByKeys = (): boolean => !document.documentElement.hasAttribute('data-input') || inputMode() === 'keyboard';

/**
 * The focus goes back to what opened a window or a menu. What a press opened is let go at once: the next Tab still starts
 * from there, and nothing stays lit or shown on it. A field one was writing in keeps its caret.
 */
export function giveBack(element: Element | null | undefined, byKeys: boolean): void {
  if (!(element instanceof HTMLElement) || !element.isConnected) return;
  element.focus({ preventScroll: true });
  if (!byKeys && !element.matches(WRITES)) element.blur();
}
