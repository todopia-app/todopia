import { expect, it } from 'vitest';
import { isEnter } from './keys';

it('sends on Enter, but not on the one that picks a word', () => {
  expect(isEnter({ key: 'Enter', isComposing: false, keyCode: 13 })).toBe(true);
  expect(isEnter({ key: 'Enter', isComposing: true, keyCode: 229 })).toBe(false);
  // Safari: the composition is over before the key is reported.
  expect(isEnter({ key: 'Enter', isComposing: false, keyCode: 229 })).toBe(false);
  expect(isEnter({ key: 'a', isComposing: false, keyCode: 65 })).toBe(false);
});
