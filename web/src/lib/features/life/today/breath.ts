export type BreathWord = 'In' | 'Hold' | 'Out';
export type PatternName = 'Calm' | 'Focus' | 'Sleep';

/** Seconds and what to do in them. */
export const PATTERNS: Record<PatternName, readonly (readonly [seconds: number, word: BreathWord])[]> = {
  Calm: [[4, 'In'], [6, 'Out']],
  Focus: [[4, 'In'], [4, 'Hold'], [4, 'Out'], [4, 'Hold']],
  Sleep: [[4, 'In'], [7, 'Hold'], [8, 'Out']]
};
export const PATTERN_NAMES = Object.keys(PATTERNS) as PatternName[];

/** One session, in seconds. */
export const MINUTE = 60;

export interface Phase {
  word: BreathWord;
  /** How long it lasts and what is left of it, in seconds. */
  seconds: number;
  left: number;
  /** The lungs are full or filling. */
  isFull: boolean;
}

export function phaseAt(pattern: PatternName, second: number): Phase {
  const phases = PATTERNS[pattern];
  let into = second % phases.reduce((sum, [seconds]) => sum + seconds, 0);
  let i = 0;
  while (into >= phases[i]![0]) into -= phases[i++]![0];
  const [seconds, word] = phases[i]!;
  return { word, seconds, left: seconds - into, isFull: word === 'In' || (word === 'Hold' && i === 1) };
}
