import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-svelte';
import { sampleState } from '../../../life/domain/sample';
import { dayOf } from '../../../life/domain/dates';
import type { State } from '../../../life/domain/types';
import type { LifeArea, LifePage } from '../../../life/pages';
import { NOW, openPage } from '../../../../../test/life-harness';
import { atRest, brokenWords } from '../../../../../test/words-fit';

/** One word that is wider than any row on a phone. */
const WORD = 'Donaudampfschifffahrtsgesellschaftskapitänsmütze';

/** Aria's planner, if everything in it had been named by somebody who loves long words. */
function wordy(): Partial<State> {
  const { habits, books, tx, board } = sampleState(NOW);
  return {
    name: WORD,
    habits: habits.map((habit) => ({ ...habit, name: WORD })),
    books: books.map((book) => ({ ...book, title: WORD, author: WORD })),
    tx: tx.map((spend) => ({ ...spend, name: WORD })),
    board: board.map((pin) => ({ ...pin, ...(pin.cap && { cap: WORD }), ...(pin.words && { words: WORD }) })),
    trip: { t: WORD, date: '2027-03-31' }
  };
}

/** Tasks of todopia with such names: today's three, one with an hour, one for later. */
const plan = {
  three: [{ id: 'first', t: WORD }, { id: 'second', t: WORD, done: true }],
  events: [{ id: 'third', title: WORD, date: dayOf(NOW), s: 16, e: 17, c: '#5b7fb4' }],
  later: [{ id: 'later', t: WORD }],
  notes: [{ id: 'note', title: WORD, text: WORD, list: { id: 'list', name: WORD, c: '#5b7fb4' }, pinned: true, at: 0 }],
  goals: [
    { id: 'steps', title: WORD, why: WORD, area: 'work' as const, share: 0.5, by: '2027-09-01', steps: { open: [{ id: 's1', t: WORD, c: '', on: 'Tue, Jan 5, 11:00' }], done: [{ id: 's2', t: WORD, c: '', done: true }] } },
    { id: 'number', title: WORD, why: WORD, share: 0.4, number: { at: '40', of: `100 ${WORD}` } }
  ]
};

/** Words and buttons that reach over the edge of their card. */
function outOfTheCard(): string[] {
  const strays = [...document.querySelectorAll('main .card button, main .card b, main .card span, main .card small, dialog button, dialog b, dialog span')].filter((element) => {
    if (element.closest('svg, .shelf, .nf, .gb, .pw .plan, .hit, .visw, [aria-hidden="true"], .sr-only') || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const box = element.getBoundingClientRect();
    const card = element.closest('.card, dialog')!.getBoundingClientRect();
    return box.width > 0 && (box.right > card.right + 1 || box.left < card.left - 1);
  });
  return [...new Set(strays.map((element) => `${element.tagName.toLowerCase()}.${element.className} "${element.textContent!.trim().slice(0, 20)}"`))];
}
/** Names that end in dots on purpose, as in `longer.browser.test.ts`; the greeting, the next thing (never its hour), a habit and the countdown do too. */
const broken = () => [
  ...outOfTheCard(),
  ...brokenWords('main *, dialog *', '[inert], .steps, .nf, .spine, .cover, .vb, .lvs, .sr-only, .hidden, .gb, .ghost, .shelf, .mg, .pn, .ev, .toasts, [aria-hidden="true"], select, .skgain, .pol, .pw .plan, .note em, .txs b, .fin > span, .hi h1, .next span:first-child, .hb b, .trip h2')
];

describe.each([360, 1280])('one very long word at %d px', (width) => {
  it.each<[LifePage, LifeArea?]>([['today'], ['goals'], ['journal'], ['library'], ['money'], ['vision'], ['notes'], ['trophies'], ['area', 'body'], ['area', 'work']])('%s %s', async (id, area) => {
    await openPage(id, { area, plan, state: wordy(), size: [width, 860] });
    await expect.element(page.getByRole('heading', { level: 1 })).toBeVisible();
    await atRest();
    expect(broken()).toEqual([]);
  });

  it('goals by area', async () => {
    await openPage('goals', { state: wordy(), plan, size: [width, 860] });
    await page.getByRole('button', { name: 'By area', exact: true }).click();
    await atRest();
    expect(broken()).toEqual([]);
  });

  it('the window of a book', async () => {
    const [book] = sampleState(NOW).books;
    const openBook = async (title: string) => {
      await openPage('library', { state: { books: [{ ...book!, title, author: WORD, shelf: 'now' }] }, size: [width, 860] });
      const cover = page.getByRole('button', { name: title }).first();
      await expect.element(cover).toBeVisible();
      // Not with the pointer: a cover rises under it, and one that rests on its lower edge finds no peace.
      (cover.element() as HTMLElement).click();
      await expect.element(page.getByRole('dialog')).toBeVisible();
      await atRest();
    };
    /** On how many lines the title stands: on the shelf, on the cover in the window and as its heading. */
    const drawn = () =>
      ['.r-now .front b', 'dialog .front b', 'dialog h2 span'].map((where) => {
        const words = document.createRange();
        const element = document.querySelector(where)!;
        words.selectNodeContents(element);
        return new Set([...words.getClientRects()].map(({ top }) => Math.round(top))).size;
      });

    for (const title of ['Wintergarten', 'Emma']) {
      await openBook(title);
      expect(drawn(), title).toEqual([1, 1, 1]);
      await cleanup();
    }
    await openBook(WORD);
    expect(broken()).toEqual([]);
  });

  it('every step of the weekly check-in', async () => {
    await openPage('reset', { plan, state: wordy(), size: [width, 860] });
    for (const step of ['Empty your pockets', 'Look around', 'What’s growing', 'Next week', 'One line']) {
      await expect.element(page.getByRole('heading', { level: 2, name: step })).toBeVisible();
      await atRest();
      expect(broken(), step).toEqual([]);
      if (step !== 'One line') await page.getByRole('button', { name: 'Next', exact: true }).click();
    }
  });
});
