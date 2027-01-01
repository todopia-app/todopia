import type { Book } from '../../../life/domain/types';
import { isLight } from '../art/colour';

const letterSum = (text: string): number => [...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) >>> 0, 7);

/** Every title makes a spine of its own size, the same one every time. */
export function spineSize(title: string): { width: number; height: number } {
  const sum = letterSum(title);
  return { width: 27 + (sum % 9), height: 126 + (sum % 30) };
}

export const spineInk = (color: string): { ink: string; band: string } => (isLight(color) ? { ink: '#4a3a20', band: '#d2ab54' } : { ink: '#f7ecd0', band: '#e2bd6c' });
export const coverInk = (color: string): string => (isLight(color) ? '#3b2d18' : '#fdf6e6');

/** Letters of the longest word, for a size in which it stays whole. Chinese and Japanese break anywhere, and a Korean letter is as wide as two. */
export const longestWord = (title: string): number =>
  Math.max(1, ...title.split(/[\s-]|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/u).map((word) => [...word.replace(/\p{Script=Hangul}/gu, 'mm')].length));

export const SHELVES = ['now', 'want', 'done'] as const satisfies Book['shelf'][];
