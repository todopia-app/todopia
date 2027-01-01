import type { FlowerId } from '../../../../life/domain/types';

/** What each kind of habit is on the bar. */
export type DrinkId = 'cappuccino' | 'press' | 'iced' | 'mug' | 'espresso' | 'pourover' | 'latte';
export const DRINKS: Readonly<Record<FlowerId, DrinkId>> = {
  daisy: 'cappuccino',
  tulip: 'press',
  cosmos: 'iced',
  pansy: 'mug',
  bell: 'espresso',
  poppy: 'pourover',
  spire: 'latte'
};

export interface Vessel {
  /** The outline from rim to foot. It stands on 0,0; every ellipse is seen from the same height. */
  body: string;
  /** Where one looks in: the middle of the rim and its half axes. */
  rim: { y: number; rx: number; ry: number };
  /** What touches the wood. */
  foot: { rx: number; ry: number };
  /** How far the drink rises from empty to full. */
  depth: number;
  /** For a card: the part of the drawing that is shown. */
  box: string;
}

export const VESSELS: Readonly<Record<DrinkId, Vessel>> = {
  cappuccino: {
    body: 'M-29 -41C-29 -24 -21 -12 -13 -8.500Q0 -4 13 -8.500C21 -12 29 -24 29 -41A29 10 0 0 1 -29 -41Z',
    rim: { y: -41, rx: 29, ry: 10 },
    foot: { rx: 40, ry: 13.5 },
    depth: 15,
    box: '-42 -84 88 101'
  },
  espresso: {
    body: 'M-17.500 -33C-17.500 -20 -15 -10 -10 -7Q0 -3.500 10 -7C15 -10 17.500 -20 17.500 -33A17.500 6.100 0 0 1 -17.500 -33Z',
    rim: { y: -33, rx: 17.5, ry: 6.1 },
    foot: { rx: 30, ry: 10.2 },
    depth: 11,
    box: '-33 -65 66 80'
  },
  mug: {
    body: 'M-22 -54C-23.500 -38 -23.500 -16 -20 -5C-12 2.600 12 2.600 20 -5C23.500 -16 23.500 -38 22 -54A22 7.600 0 0 1 -22 -54Z',
    rim: { y: -54, rx: 22, ry: 7.6 },
    foot: { rx: 21, ry: 6.6 },
    depth: 14,
    box: '-36 -94 80 104'
  },
  latte: {
    body: 'M-16 -88L-12.500 -6C-10 0.200 10 0.200 12.500 -6L16 -88A16 5.500 0 0 1 -16 -88Z',
    rim: { y: -88, rx: 16, ry: 5.5 },
    foot: { rx: 24, ry: 8.2 },
    depth: 80,
    box: '-36 -114 72 122'
  },
  iced: {
    body: 'M-21 -66L-16.500 -5C-12 1.400 12 1.400 16.500 -5L21 -66A21 7.200 0 0 1 -21 -66Z',
    rim: { y: -66, rx: 21, ry: 7.2 },
    foot: { rx: 25, ry: 8.6 },
    depth: 62,
    box: '-36 -98 72 107'
  },
  press: {
    body: 'M-17.500 -70V-7C-14 -0.600 14 -0.600 17.500 -7V-70A17.500 6 0 0 1 -17.500 -70Z',
    rim: { y: -70, rx: 17.5, ry: 6 },
    foot: { rx: 20, ry: 6.8 },
    depth: 54,
    box: '-34 -114 76 121'
  },
  pourover: {
    body: 'M-11 -47C-12 -38 -25 -28 -25 -14C-25 -3 -15 1.600 0 1.600C15 1.600 25 -3 25 -14C25 -28 12 -38 11 -47Z',
    rim: { y: -47, rx: 11, ry: 3.8 },
    foot: { rx: 21, ry: 7 },
    depth: 32,
    box: '-38 -112 80 118'
  }
};
