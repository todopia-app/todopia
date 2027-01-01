import { clamp } from '../../../../life/domain/misc';
import type { Pin } from '../../../../life/domain/types';

/** The width a board is arranged for. A pin keeps x and w in percent of the board and y in pixels of this board. */
const BOARD_WIDTH = 1340;
const GAP = 30;
/** A folded pin stops here, so its tilted corner stays on the board. */
const FOLDED_EDGE = 97;
const MIN_WIDTH = 9;
const MAX_WIDTH = 46;
const TALL_ART = ['sea', 'town', 'plant'];

/** Where a pin is on the screen: x and w in percent of what is shown, y in pixels. */
export interface Spot {
  x: number;
  y: number;
  w: number;
}

/**
 * On a phone the board is folded once: its right half hangs under the left one and everything is twice as wide.
 * A move on the folded board is still a move on the whole one, so both devices keep one board.
 */
export interface Fold {
  scale: number;
  /** Pixels from the top where the right half begins. */
  at: number;
}

export const ratioOf = (pin: Pin): number => pin.ar || (TALL_ART.includes(pin.art ?? '') ? 0.8 : 1.4);

const isRight = (pin: Pin): boolean => pin.x + pin.w / 2 >= 50;

/** Close enough to leave room for it; the real height depends on how the caption wraps. */
const heightOf = (pin: Pin): number => (pin.words === undefined ? (BOARD_WIDTH * pin.w) / 100 / ratioOf(pin) + 62 : 110);

export function foldFor(pins: Pin[], shownWidth: number): Fold {
  const scale = (shownWidth * 2) / BOARD_WIDTH;
  const bottoms = pins.filter((pin) => !isRight(pin)).map((pin) => pin.y * scale + heightOf(pin) * scale + GAP);
  return { scale, at: Math.max(0, ...bottoms) };
}

export function spotOf(pin: Pin, fold: Fold | null): Spot {
  if (!fold) return { x: pin.x, y: pin.y, w: pin.w };
  const w = pin.w * 2;
  const right = isRight(pin);
  return {
    x: clamp((pin.x - (right ? 50 : 0)) * 2, -2, Math.max(-2, FOLDED_EDGE - w)),
    y: pin.y * fold.scale + (right ? fold.at : 0),
    w
  };
}

/** The way back from the screen to the board, inside its edges. */
export function placeOf(spot: Spot, fold: Fold | null): Spot {
  if (!fold) return { x: clamp(spot.x, -2, 100 - spot.w * 0.6), y: Math.max(0, spot.y), w: spot.w };
  const x = clamp(spot.x, -2, Math.max(-2, FOLDED_EDGE - spot.w));
  const y = Math.max(0, spot.y);
  const right = y >= fold.at;
  return { x: x / 2 + (right ? 50 : 0), y: (y - (right ? fold.at : 0)) / fold.scale, w: spot.w / 2 };
}

/** `by` in percent of what is shown. */
export const widened = (pin: Pin, by: number, fold: Fold | null): number => clamp(pin.w + (fold ? by / 2 : by), MIN_WIDTH, MAX_WIDTH);

export function boardHeight(pins: Pin[], fold: Fold | null): number {
  if (!fold) return Math.max(660, ...pins.map((pin) => pin.y + 300));
  return Math.max(420, ...pins.map((pin) => spotOf(pin, fold).y + heightOf(pin) * fold.scale + GAP * 2));
}

/** The pin touched last lies on top. */
export const raised = (pins: Pin[], id: string): Pin[] => (pins.at(-1)?.id === id ? pins : [...pins.filter((pin) => pin.id !== id), ...pins.filter((pin) => pin.id === id)]);

/** Somewhere in the upper middle, never exactly on top of the last one. */
export const droppedPin = (id: string, content: Partial<Pin>, random: () => number): Pin => ({
  id,
  x: 14 + random() * 14,
  y: 60 + random() * 60,
  w: 20,
  r: random() * 6 - 3,
  ...content
});
