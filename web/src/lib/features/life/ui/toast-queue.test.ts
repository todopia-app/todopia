import { expect, it } from 'vitest';
import type { ToastMessage } from '../../../life/planner.svelte';
import { nextUp, queue } from './toast-queue';

const say = (title: string): ToastMessage => ({ icon: 'heart', title });
const undo = (title: string): ToastMessage => ({ ...say(title), action: { label: 'Undo', run: () => {} } });
const titles = (messages: ToastMessage[]) => messages.map(({ title }) => title);
const all = (...messages: ToastMessage[]) => messages.reduce<ToastMessage[]>(queue, []);

it('the first is shown and the others wait their turn', () => {
  const waiting = all(say('One'), say('Two'), say('Three'));
  expect(titles(waiting)).toEqual(['One', 'Two', 'Three']);
  expect(titles(nextUp(waiting))).toEqual(['Two', 'Three']);
  expect(nextUp([])).toEqual([]);
});
it('an undo cannot wait, and only the newest one makes sense', () => {
  expect(titles(all(say('One'), say('Two'), undo('Gone')))).toEqual(['Gone', 'Two']);
  expect(titles(all(undo('Gone'), say('One'), undo('Gone too')))).toEqual(['Gone too', 'One']);
});
it('nothing is said twice in a row', () => {
  expect(titles(all(say('One'), say('One'), say('Two'), say('One')))).toEqual(['One', 'Two']);
});
