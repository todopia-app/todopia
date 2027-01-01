import { expect, it } from 'vitest';
import { pale } from './colour';

it('pales a colour, also one that a theme names', () => {
  expect(pale('#cc6f55')).toBe('color-mix(in srgb, #cc6f55, #fff 78%)');
  expect(pale('var(--pop-blue-ink)')).toContain('var(--pop-blue-ink)');
});
