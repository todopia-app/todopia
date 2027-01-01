import type { HourLook } from '../../art/day.svelte';

type Part =
  /** The sky from top to horizon. */
  | 's1' | 's2' | 's3'
  /** Clouds from far to near, and the shade under them. */
  | 'c1' | 'c2' | 'c3' | 'c4' | 'shade';

const PLUM = '#4b2f49';
export const MILK = '#fff1fb';

/** Pink at every hour: peach in the morning, bubblegum at noon, sherbet in the evening, blackcurrant at night. */
export const HOURS: readonly HourLook<Part>[] = [
  { hour: 5, night: 0.3, colours: { s1: '#cdb3f0', s2: '#f8badd', s3: '#ffdcc8', c1: '#eec0e4', c2: '#f8d0e6', c3: '#fde2ee', c4: '#fff1f5', shade: '#e6aad6', ink: PLUM } },
  { hour: 8, night: 0, colours: { s1: '#f6bdf0', s2: '#fbd5f1', s3: '#fff1ee', c1: '#f9cbec', c2: '#fddcf2', c3: '#ffecf7', c4: '#fffafc', shade: '#f3b6e2', ink: PLUM } },
  { hour: 12, night: 0, colours: { s1: '#f6aeea', s2: '#fbc9ef', s3: '#ffe8f4', c1: '#f8bfe9', c2: '#fdd5f1', c3: '#ffe9f7', c4: '#fffbfd', shade: '#f2abe0', ink: PLUM } },
  { hour: 16.5, night: 0, colours: { s1: '#f8abd3', s2: '#ffc6c6', s3: '#ffe6bb', c1: '#fbb9cb', c2: '#ffd0d0', c3: '#ffe5dc', c4: '#fff7ee', shade: '#f5a3bd', ink: PLUM } },
  { hour: 18.9, night: 0.32, colours: { s1: '#c79aea', s2: '#f49bcb', s3: '#ffc4a0', c1: '#dc9bdb', c2: '#efaedb', c3: '#f9c6e0', c4: '#ffdfe9', shade: '#cf88cf', ink: PLUM } },
  { hour: 19.3, night: 0.42, colours: { s1: '#b68ce0', s2: '#e990cb', s3: '#fdb3a4', c1: '#c98cd5', c2: '#dfa0d8', c3: '#efbade', c4: '#fad5e9', shade: '#bd7dc9', ink: PLUM } },
  { hour: 19.7, night: 0.66, colours: { s1: '#5c4097', s2: '#8b52ab', s3: '#d980b7', c1: '#8b61b4', c2: '#a976c3', c3: '#c594d3', c4: '#debbe6', shade: '#8355b0', ink: MILK } },
  { hour: 20.8, night: 0.9, colours: { s1: '#37276d', s2: '#613b92', s3: '#b765ac', c1: '#644797', c2: '#8058ab', c3: '#a075c1', c4: '#c39fdb', shade: '#63459a', ink: MILK } },
  { hour: 24, night: 1, colours: { s1: '#261b55', s2: '#432e7b', s3: '#824f9f', c1: '#4a3a85', c2: '#634a9b', c3: '#8263b2', c4: '#a987cd', shade: '#4d3a8a', ink: MILK } }
];

/** The words change from plum to milk at once: halfway they would drown in the pink. */
export const wordsAt = (hour: number): string => (hour < 19.48 ? PLUM : MILK);
