import { expect, it } from 'vitest';
import { linesOf } from './lines';

it('turns a brain dump into tasks', () => {
  expect(linesOf('Reply to Ana\n\n  Book the dentist, fix the 1,5 mm gap \n')).toEqual(['Reply to Ana', 'Book the dentist', 'fix the 1,5 mm gap']);
  expect(linesOf(' \n ')).toEqual([]);
});
