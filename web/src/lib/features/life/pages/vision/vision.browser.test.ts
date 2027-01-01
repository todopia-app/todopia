import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { Pin } from '../../../../life/domain/types';
import { DESKTOP, openPage, PHONE } from '../../../../../../test/life-harness';

const sea: Pin = { id: 'sea', art: 'sea', cap: 'A month by the sea', x: 10, y: 40, w: 20, r: 0 };
const desk: Pin = { id: 'desk', art: 'desk', cap: 'A room', x: 70, y: 60, w: 20, r: 0 };
const pin = (name: string) => page.getByRole('group', { name });
const pointer = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType, clientX: x, clientY: y, button: 0 }));
/** Letting go after a drag. The browser's click follows, and the board swallows it; left out, the next test would lose its first tap. */
const drop = (dragged: Element, x: number, y: number, pointerType?: string) => {
  pointer(window, 'pointerup', x, y, pointerType);
  (dragged as HTMLElement).click();
};

describe('pinboard', () => {
  it('moves a pin with the mouse and puts it on top', async () => {
    const { planner } = await openPage('vision', { state: { board: [sea, desk] } });
    await expect.element(pin('Picture: A month by the sea')).toBeVisible();
    const card = pin('Picture: A month by the sea').element();
    const width = card.parentElement!.clientWidth;
    pointer(card, 'pointerdown', 300, 300);
    pointer(window, 'pointermove', 300 + width / 10, 350);
    drop(card, 300 + width / 10, 350);
    const moved = planner.s.board.at(-1)!;
    expect(moved.id).toBe('sea');
    expect(moved.x).toBeCloseTo(20);
    expect(moved.y).toBe(90);
  });

  it('puts the pin back when Escape is pressed', async () => {
    const { planner } = await openPage('vision', { state: { board: [sea] } });
    await expect.element(pin('Picture: A month by the sea')).toBeVisible();
    pointer(pin('Picture: A month by the sea').element(), 'pointerdown', 300, 300);
    pointer(window, 'pointermove', 400, 400);
    await userEvent.keyboard('{Escape}');
    pointer(window, 'pointerup', 400, 400);
    expect(planner.s.board).toEqual([sea]);
  });

  it('turns and resizes by its handles', async () => {
    const { planner } = await openPage('vision', { state: { board: [sea] } });
    await expect.element(pin('Picture: A month by the sea')).toBeVisible();
    const card = pin('Picture: A month by the sea');
    const box = card.element().getBoundingClientRect();
    const width = card.element().parentElement!.clientWidth;
    const [resize, turn] = ['Resize', 'Turn'].map((name) => card.getByRole('button', { name }).element());
    pointer(resize!, 'pointerdown', 400, 400);
    pointer(window, 'pointermove', 400 + width / 20, 400);
    drop(resize!, 400, 400);
    expect(planner.s.board[0]?.w).toBeCloseTo(25);
    const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    expect(centre.x).toBeGreaterThan(0);
    pointer(turn!, 'pointerdown', box.left, box.top);
    pointer(window, 'pointermove', box.left + 60, box.top);
    drop(turn!, box.left + 60, box.top);
    expect(planner.s.board[0]?.r).toBeGreaterThan(2);
  });

  it('works from the keyboard: move, size, tilt, write, remove', async () => {
    const { planner } = await openPage('vision', { state: { board: [sea] } });
    await expect.element(pin('Picture: A month by the sea')).toBeVisible();
    pin('Picture: A month by the sea').element().focus();
    await userEvent.keyboard('{ArrowRight}{ArrowDown}+]');
    expect(planner.s.board[0]).toMatchObject({ x: 11, y: 50, w: 22, r: 2 });
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByRole('textbox', { name: 'Write a caption' })).toHaveFocus();
    await userEvent.keyboard('Salt air{Enter}');
    await expect.element(pin('Picture: Salt air')).toHaveFocus();
    await userEvent.keyboard('{Delete}');
    expect(planner.s.board).toEqual([]);
  });

  it('writes on a double click', async () => {
    await openPage('vision', { state: { board: [sea] } });
    await pin('Picture: A month by the sea').getByText('A month by the sea').dblClick();
    await expect.element(page.getByRole('textbox', { name: 'Write a caption' })).toHaveValue('A month by the sea');
  });

  it('pins words, and forgets them when nothing was written', async () => {
    const { planner } = await openPage('vision', { state: { board: [sea] } });
    await page.getByRole('button', { name: 'Words' }).click();
    await expect.element(page.getByRole('textbox', { name: 'Your words' })).toHaveFocus();
    await userEvent.keyboard('less scrolling{Enter}');
    await expect.element(pin('Words: less scrolling')).toBeVisible();
    await page.getByRole('button', { name: 'Words' }).click();
    await expect.element(page.getByRole('textbox', { name: 'Your words' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => planner.s.board.length).toBe(2);
  });
});

describe('photos', () => {
  const picture = new File(['x'], 'sea.png', { type: 'image/png' });
  const DOT = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
  const keeper = () => ({ add: vi.fn(async () => ({ id: 'photo-1', ar: 1.5 })), addFrom: vi.fn(async () => ({ id: 'photo-2', ar: 1 })), url: vi.fn(async () => DOT), remove: vi.fn(async () => {}) });
  const upload = () => userEvent.upload(page.getByLabelText('Choose a photo', { exact: true }).element(), picture);

  it('are kept outside of the planner’s state, which holds only the id', async () => {
    const photos = keeper();
    const { planner } = await openPage('vision', { as: 'blank', photos });
    await expect.element(page.getByRole('button', { name: 'Pin a photo' })).toBeVisible();
    await upload();
    await expect.element(pin('Picture: Write a caption')).toBeVisible();
    await expect.poll(() => document.querySelector('.vi img')?.getAttribute('src')).toBe(DOT);
    expect(planner.s.board).toMatchObject([{ photo: 'photo-1', ar: 1.5 }]);
  });

  it('say so when a file is not a picture', async () => {
    const { planner } = await openPage('vision', { as: 'blank', photos: { ...keeper(), add: () => Promise.reject(new Error('no')) } });
    await expect.element(page.getByRole('button', { name: 'Pin a photo' })).toBeVisible();
    await upload();
    await expect.element(page.getByText('That picture did not work')).toBeVisible();
    expect(planner.s.board).toEqual([]);
  });
});

describe('pinboard on a phone', () => {
  it('folds the board so that pins are big enough and none leaves the screen', async () => {
    await openPage('vision', { size: PHONE });
    await expect.element(pin('Picture: A month by the sea')).toBeVisible();
    for (const card of document.querySelectorAll<HTMLElement>('.vi')) {
      expect(card.offsetWidth).toBeGreaterThan(100);
      expect(card.offsetLeft + card.offsetWidth).toBeLessThanOrEqual(card.parentElement!.clientWidth + 1);
    }
  });

  it('scrolls under a swipe and moves a pin after a hold', async () => {
    const { planner } = await openPage('vision', { size: PHONE, state: { board: [desk, sea] } });
    await expect.element(pin('Picture: A room')).toBeVisible();
    const card = pin('Picture: A room').element();
    const next = card.nextElementSibling;
    pointer(card, 'pointerdown', 200, 500, 'touch');
    pointer(window, 'pointermove', 200, 440, 'touch');
    pointer(window, 'pointerup', 200, 440, 'touch');
    expect(planner.s.board).toEqual([desk, sea]);

    pointer(card, 'pointerdown', 200, 500, 'touch');
    await expect.poll(() => card.classList.contains('act')).toBe(true);
    // A browser ends the touch of an element that is moved in the document, so the order changes only after the drop.
    expect(card.nextElementSibling).toBe(next);
    pointer(window, 'pointermove', 200, 540, 'touch');
    drop(card, 200, 540, 'touch');
    const moved = planner.s.board.at(-1)!;
    expect(moved.x).toBeCloseTo(70);
    expect(moved.y).toBeGreaterThan(desk.y);
  });

  it('lets a tap show the handles and write', async () => {
    await openPage('vision', { size: PHONE, state: { board: [sea] } });
    await pin('Picture: A month by the sea').click();
    await pin('Picture: A month by the sea').getByRole('button', { name: 'Write' }).click();
    await expect.element(page.getByRole('textbox', { name: 'Write a caption' })).toHaveFocus();
  });
});

it('keeps one board for both sizes', async () => {
  const { planner } = await openPage('vision', { size: PHONE });
  const before = planner.s.board;
  await page.viewport(...DESKTOP);
  await expect.element(pin('Picture: A month by the sea')).toBeVisible();
  expect(planner.s.board).toBe(before);
});
