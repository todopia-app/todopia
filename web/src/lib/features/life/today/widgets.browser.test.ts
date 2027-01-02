import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { newHabit } from '../../../life/domain/habits';
import type { Book, PlanEvent } from '../../../life/domain/types';
import { DESKTOP, PHONE, show } from '../../../../../test/life-harness';
import Balance from './Balance.svelte';
import BoardPeek from './BoardPeek.svelte';
import BookForm from './BookForm.svelte';
import BookModal from './BookModal.svelte';
import Bookshelf from './Bookshelf.svelte';
import Countdown from './Countdown.svelte';
import DaysCounted from './DaysCounted.svelte';
import HabitForm from './HabitForm.svelte';
import Hero from './Hero.svelte';
import NotesPeek from './NotesPeek.svelte';
import PlanForm from './PlanForm.svelte';
import Today from './Today.svelte';
import Water from './Water.svelte';

const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const heading = (name: string | RegExp) => page.getByRole('heading', { name });

describe('Hero', () => {
  const event = (title: string, s: number, more: Partial<PlanEvent> = {}): PlanEvent => ({ id: title, title, s, e: s + 1, date: '2026-12-27', c: '#5b7fb4', ...more });
  const line = () => document.querySelector('.next')?.textContent;

  it('greets by name, on this day, and tells what comes next', async () => {
    await show(Hero, { plan: { events: [event('Pick up framed print', 15)] } });
    await expect.element(heading('Good afternoon, Aria')).toBeVisible();
    await expect.element(page.getByText('Sunday 27 December', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Next: Pick up framed print, 3 pm')).toBeVisible();
  });
  it('says what is on, what is whole, what is tomorrow, and when the day is done', async () => {
    const { plan } = await show(Hero, { as: 'blank', plan: { events: [event('Workshop', 14, { e: 16 }), event('Dinner', 19), event('Swim', 9, { date: '2026-12-28' }), event('Birthday', 0, { allDay: true })] } });
    await expect.poll(line).toBe('Next: Dinner, 7 pm');
    plan.remove('Dinner');
    await expect.poll(line).toBe('Now: Workshop, until 4 pm');
    plan.reschedule('Workshop', 8, 9);
    await expect.poll(line).toBe('Today: Birthday');
    plan.remove('Birthday');
    await expect.poll(line).toBe('Tomorrow: Swim, 9 am');
    plan.events = plan.events.map((one) => (one.id === 'Swim' ? { ...one, allDay: true } : one));
    await expect.poll(line).toBe('Tomorrow: Swim');
    plan.remove('Swim');
    await expect.poll(line).toBe('That’s everything for today');
  });
  it('follows the clock by itself', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      let hour = 14;
      await show(Hero, { plan: { events: [event('Tea', 15), event('Dinner', 19)] }, now: () => new Date(2026, 11, 27, hour) });
      await expect.poll(line).toBe('Next: Tea, 3 pm');
      hour = 15;
      vi.advanceTimersByTime(60_000);
      await expect.poll(line).toBe('Next: Dinner, 7 pm');
    } finally {
      vi.useRealTimers();
    }
  });
  it.each([PHONE, DESKTOP])('at %o a very long title gives way to its hour', async (...size) => {
    await show(Hero, { plan: { events: [event('Supercalifragilisticexpialidocious evening with everybody '.repeat(4), 19.5)] }, size });
    const box = (part: string) => document.querySelector(part)!.getBoundingClientRect();
    await expect.element(page.getByText(', 7:30 pm', { exact: true })).toBeVisible();
    expect(box('.next span:last-child').right).toBeLessThanOrEqual(box('.hero').right - 15);
    expect(box('.next').height).toBeLessThan(30);
  });
  it('is quiet for somebody new, and on a day without plans', async () => {
    await show(Hero, { as: 'blank', now: () => new Date(2026, 11, 27, 9) });
    await expect.poll(() => heading('Hello').element().textContent).toBe('Hello');
    await expect.element(page.getByText('Sunday 27 December', { exact: true })).toBeVisible();
    expect(line()).toBeUndefined();
  });
  it('says good afternoon, which is true in any season', async () => {
    await show(Hero, { state: { live: true }, now: () => new Date(2026, 11, 27, 16, 40) });
    await expect.element(heading('Good afternoon, Aria')).toBeVisible();
  });
  it('follows the clock when asked to: after midnight it is night', async () => {
    await show(Hero, { state: { live: true }, now: () => new Date(2026, 11, 27, 1) });
    await expect.element(heading('Sleep well, Aria')).toBeVisible();
  });
  it('has a slider only for somebody who keeps an hour of their own', async () => {
    await show(Hero, { state: { live: true }, now: () => new Date(2026, 11, 27, 9) });
    await expect.element(heading('Hello, Aria')).toBeVisible();
    expect(page.getByRole('slider', { name: 'Time of day' }).elements()).toEqual([]);
  });
  it('the slider moves the sun, and the hour stays', async () => {
    const { planner } = await show(Hero, { state: { live: false } });
    page.getByRole('slider', { name: 'Time of day' }).element().focus();
    await userEvent.keyboard('{End}');
    await expect.element(heading('Sleep well, Aria')).toBeVisible();
    expect(planner.s).toMatchObject({ live: false, hour: 24 });
  });
  it('a habit can be tapped in the picture', async () => {
    const { planner } = await show(Hero, { state: { habits: [newHabit(0, { id: 'read', name: 'Read' })] }, plan: { events: [event('Swim', 9)] } });
    await expect.element(heading('Good afternoon, Aria')).toBeVisible();
    document.querySelector('[data-habit="read"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await expect.element(page.getByText('1 of 1 today', { exact: true }).first()).toBeVisible();
    expect(planner.s.habits[0]?.val).toBe(1);
  });
});

describe('Bookshelf', () => {
  it('shows what is read now, waits and is finished', async () => {
    await show(Bookshelf);
    await expect.element(page.getByText('8 read this year')).toBeVisible();
    await expect.element(page.getByTitle('Page 142 of 331')).toBeVisible();
    await button('Emma').click();
    await expect.element(page.getByRole('dialog', { name: 'Emma' })).toBeVisible();
  });
  it('covers stay on the shelf on a phone', async () => {
    await show(Bookshelf, { size: PHONE });
    await expect.element(button('The Secret Garden')).toBeVisible();
    await button('Walden').click();
    await expect.element(page.getByRole('dialog', { name: 'Walden' })).toBeVisible();
  });
  it('opens a book with a file to be read, and has a menu for it', async () => {
    const one: Book = { id: 'b', title: 'Dune', author: '', c: '#2b9482', art: 'hill', shelf: 'now', page: 1, pages: 9, stars: 0, file: { id: 'f', type: 'epub', size: 1, name: 'a.epub' } };
    const { read, planner } = await show(Bookshelf, { as: 'blank', state: { books: [one] } });
    await button('Dune').click();
    expect(read).toHaveBeenCalledExactlyOnceWith('b');
    button('Dune').element().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 90 }));
    await page.getByRole('menuitemradio', { name: 'Finished' }).click();
    expect(planner.s.books[0]!.shelf).toBe('done');
  });

  it('empty, it is a bare shelf with the lamp on', async () => {
    const { screen } = await show(Bookshelf, { as: 'blank' });
    expect(screen.container.querySelectorAll('.spine, .cover')).toHaveLength(0);
    expect(screen.container.querySelector('.lampy')).not.toBeNull();
    await expect.element(page.getByText(/read this year/)).not.toBeInTheDocument();
    await button('Add a book').click();
    await expect.element(page.getByRole('dialog', { name: 'Add a book' })).toBeVisible();
  });
  it('the first two that are being read show their covers, others stand beside', async () => {
    const reading = Array.from({ length: 4 }, (_, i): Book => ({ id: `b${i}`, title: `Book ${i}`, author: '', c: '#2b9482', art: 'hill', shelf: 'now', page: 1, pages: 9, stars: 0 }));
    const { screen } = await show(Bookshelf, { state: { books: reading } });
    expect([...screen.container.querySelectorAll('.cover .hit')].map((cover) => cover.getAttribute('aria-label'))).toEqual(['Book 0', 'Book 1']);
    expect(screen.container.querySelectorAll('.also .spine')).toHaveLength(2);
  });
});

describe('BookModal', () => {
  const open = async (title: string) => {
    const onclose = vi.fn();
    const shown = await show(Bookshelf);
    await button(title).click();
    return { ...shown, onclose, book: () => shown.planner.s.books.find((book) => book.title === title)! };
  };

  it('the last page finishes the book once', async () => {
    const { book } = await open('Walden');
    page.getByRole('slider', { name: 'Page' }).element().focus();
    await userEvent.keyboard('{End}');
    await expect.element(page.getByText('Page 352 of 352')).toBeVisible();
    expect(book()).toMatchObject({ shelf: 'done', page: 352, done: '2026-12-27' });
    await userEvent.keyboard('{Home}');
    expect(book()).toMatchObject({ shelf: 'now', page: 0 });
  });
  it('stars, shelf, and out of the library', async () => {
    const { planner, book } = await open('Walden');
    await button('4 stars').click();
    await expect.element(button('4 stars')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('combobox', { name: 'Shelf' }).selectOptions('Want to read');
    expect(book()).toMatchObject({ stars: 4, shelf: 'want' });
    await button('Remove from library').click();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    expect(planner.s.books.some(({ title }) => title === 'Walden')).toBe(false);
    await button('Undo').click();
    expect(planner.s.books.some(({ title }) => title === 'Walden')).toBe(true);
  });
  it('shows the book it was given when it is gone from the library', async () => {
    const gone: Book = { id: 'gone', title: 'Lost', author: 'Nobody', c: '#2b9482', art: 'hill', shelf: 'now', page: 1, pages: 9, stars: 0 };
    await show(BookModal, { props: { book: gone, onclose: () => {} } });
    await expect.element(heading('Lost')).toBeVisible();
  });
});

describe('BookForm', () => {
  it('puts a finished book on its shelf with all its pages', async () => {
    const onclose = vi.fn();
    const { planner } = await show(BookForm, { props: { onclose }, as: 'blank' });
    await page.getByRole('textbox', { name: 'Title' }).fill('Emma');
    await page.getByRole('textbox', { name: 'Author' }).fill('Jane Austen');
    await page.getByRole('spinbutton', { name: 'Pages' }).fill('474');
    await page.getByRole('combobox', { name: 'Shelf' }).selectOptions('Finished');
    await button('Hills').click();
    await button('Raspberry').click();
    await button('Add book').click();
    expect(planner.s.books[0]).toMatchObject({ title: 'Emma', author: 'Jane Austen', pages: 474, page: 474, shelf: 'done', art: 'hill', c: '#a53058' });
    expect(onclose).toHaveBeenCalledOnce();
  });
  it('needs a title and at least one page', async () => {
    const { planner } = await show(BookForm, { props: { onclose: () => {} }, as: 'blank' });
    await expect.element(button('Add book')).toBeDisabled();
    await page.getByRole('spinbutton', { name: 'Pages' }).clear();
    await page.getByRole('textbox', { name: 'Title' }).fill('Emma');
    await button('Add book').click();
    expect(planner.s.books[0]).toMatchObject({ pages: 1, page: 0, shelf: 'want' });
  });
});

describe('Balance', () => {
  it('names every area with its share, and marks the one that got least', async () => {
    const { screen } = await show(Balance);
    await expect.element(page.getByRole('link', { name: /^Body: \d+% this week$/ })).toHaveAttribute('href', '/app/area/body');
    expect(screen.container.querySelectorAll('text.low').length).toBeLessThanOrEqual(1);
  });
  it('stays pale and marks nothing without data', async () => {
    const { screen } = await show(Balance, { as: 'blank' });
    await expect.element(page.getByRole('link', { name: 'Mind: nothing here yet' })).toBeInTheDocument();
    expect(screen.container.querySelectorAll('a.idle')).toHaveLength(7);
    expect(screen.container.querySelector('.low')).toBeNull();
  });
});

describe('DaysCounted', () => {
  it('tells the days in a row, today with them as soon as something is done', async () => {
    const { planner } = await show(DaysCounted, { as: 'blank', state: { habits: [newHabit(0, { id: 'read' })] } });
    await expect.element(page.getByRole('img', { name: '0 days in a row' })).toBeVisible();
    planner.setHabit('read', { val: 1 });
    await expect.element(page.getByRole('img', { name: '1 day in a row' })).toBeVisible();
    expect(planner.s.streak).toBe(0);
  });
  it('counts today as it is now', async () => {
    const { planner, screen } = await show(DaysCounted, { as: 'blank', state: { habits: [newHabit(0, { id: 'read' })] } });
    await expect.element(page.getByRole('img', { name: '0 days with something done' })).toBeVisible();
    planner.setHabit('read', { val: 1 });
    await expect.element(page.getByRole('img', { name: '1 day with something done' })).toBeVisible();
    expect(screen.container.querySelector<HTMLElement>('.td')!.style.getPropertyValue('--v')).toBe('100%');
  });
});

describe('NotesPeek and BoardPeek', () => {
  it('show the first three', async () => {
    const { screen, plan } = await show(NotesPeek);
    expect(screen.container.querySelectorAll('button.pn')).toHaveLength(3);
    await expect.element(page.getByText('Blackbird, Dust in the Wind, The one Theo hums')).toBeVisible();
    await page.getByRole('button', { name: /^Songs to learn/ }).click();
    expect(plan.opened).toEqual(['songs']);
    await show(BoardPeek);
    await expect.element(page.getByText('A month by the sea')).toBeVisible();
  });
  it('empty, they are a blank page and blank frames', async () => {
    const notes = await show(NotesPeek, { as: 'blank' });
    expect(notes.screen.container.querySelectorAll('.pn.blank')).toHaveLength(3);
    await page.getByRole('button', { name: 'Write one' }).click();
    expect(notes.plan.opened).toEqual(['new-note']);
    const board = await show(BoardPeek, { as: 'blank' });
    expect(board.screen.container.querySelectorAll('.pol.blank')).toHaveLength(3);
  });
  it('a photo comes from the photo store', async () => {
    const picture = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
    const url = vi.fn(() => Promise.resolve(picture));
    const { planner, screen } = await show(BoardPeek, { as: 'blank' });
    Object.assign(planner, { photos: { url } });
    planner.set({ board: [{ id: 'p', x: 0, y: 0, w: 20, r: 0, photo: 'photo-1', cap: 'Us' }] });
    await expect.poll(() => screen.container.querySelector('img')?.src).toBe(picture);
    expect(url).toHaveBeenCalledWith('photo-1');
  });
  it('a photo that cannot be fetched leaves its frame', async () => {
    const { screen } = await show(BoardPeek, { state: { board: [{ id: 'p', x: 0, y: 0, w: 20, r: 0, photo: 'gone', cap: 'Us' }] } });
    await expect.element(page.getByText('Us')).toBeVisible();
    expect(screen.container.querySelector('img')).toBeNull();
  });
});

describe('Countdown', () => {
  it('counts sleeps', async () => {
    const { planner } = await show(Countdown);
    await expect.element(page.getByText(/^94/)).toBeVisible();
    await expect.element(page.getByText('Wednesday 31 March 2027')).toBeVisible();
    planner.set({ trip: { t: 'Kyoto', date: '2026-12-28' } });
    await expect.element(page.getByText('sleep', { exact: true })).toBeVisible();
    planner.set({ trip: { t: 'Kyoto', date: '2026-12-27' } });
    await expect.element(page.getByText('Today!')).toBeVisible();
    planner.set({ trip: { t: 'Kyoto', date: '2026-12-26' } });
    await expect.element(heading('What’s next?')).toBeVisible();
  });
  it('starts one: the picture follows the words until one is picked', async () => {
    const { planner } = await show(Countdown, { as: 'blank' });
    await button('Add something to look forward to').click();
    await expect.element(button('Save')).toBeDisabled();
    await page.getByRole('textbox', { name: 'What are you looking forward to?' }).fill('Anna’s wedding');
    await expect.element(button('Wedding')).toHaveAttribute('aria-pressed', 'true');
    await button('Italy').click();
    await expect.element(button('Wedding')).toHaveAttribute('aria-pressed', 'false');
    await page.getByLabelText('Date').fill('2027-06-12');
    await button('Save').click();
    expect(planner.s.trip).toEqual({ t: 'Anna’s wedding', date: '2027-06-12', pic: 'italy' });
  });
  it('keeps its picture when the language no longer knows the words', async () => {
    const { planner } = await show(Countdown, { as: 'blank', state: { trip: { t: 'Kyoto', date: '2027-03-31' } } });
    await button('Change Kyoto').click();
    await button('Save').click();
    expect(planner.s.trip).toEqual({ t: 'Kyoto', date: '2027-03-31', pic: 'japan' });
    // Saved, but not picked by hand: other words bring another one.
    await button('Change Kyoto').click();
    await page.getByRole('textbox', { name: 'What are you looking forward to?' }).fill('Paris');
    await expect.element(button('Paris')).toHaveAttribute('aria-pressed', 'true');
  });
  it('ends one', async () => {
    const { planner } = await show(Countdown);
    await button('Change Kyoto').click();
    await button('Remove').click();
    expect(planner.s.trip).toBeNull();
    await expect.element(button('Add something to look forward to')).toHaveFocus();
  });
});

describe('Today', () => {
  const headings = ['Little things', 'How do you feel?', 'Just these three', 'Across the day', 'Drink water', 'Breathe', 'How life is spread', 'Days that counted', 'Notes', 'Someday, but soon'];

  it.each([
    ['sample', DESKTOP],
    ['sample', PHONE],
    ['sample', [768, 1024]],
    ['blank', DESKTOP],
    ['blank', PHONE]
  ] as const)('%s data at %o: every widget, nothing wider than the screen', async (as, size) => {
    await show(Today, { as, size });
    for (const name of headings) await expect.element(heading(name)).toBeInTheDocument();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(size[0]);
  });
  it('the mood and the three tasks stand beside the habits; on a phone the tasks come first, and what is half written stays when the screen is turned', async () => {
    const { screen } = await show(Today, { as: 'blank' });
    const place = (part: string) => screen.container.querySelector(part)!.getBoundingClientRect();
    /** What a keyboard and a screen reader meet, in their order. */
    const order = () => [...screen.container.querySelectorAll('h2')].slice(0, 4).map((title) => title.textContent);
    expect(order()).toEqual(['Little things', 'How do you feel?', 'Just these three', 'Across the day']);
    await standStill();
    expect(place('.habits').top).toBeCloseTo(place('.mood').top, 0);
    expect(place('.habits').right).toBeLessThan(place('.mood').left);
    expect(place('.mood').bottom).toBeLessThan(place('.top3').top);
    expect(place('.sched').top).toBeCloseTo(place('.water').top, 0);
    const row = ['.breath', '.sleep0', '.bal'].map(place);
    for (const { top } of row) expect(top).toBeCloseTo(row[0]!.top, 0);
    expect(row.map(({ left }) => left)).toEqual(row.map(({ left }) => left).toSorted((one, other) => one - other));

    const task = page.getByRole('textbox', { name: 'Something that matters' });
    await task.fill('Call Nora');
    await page.viewport(...PHONE);
    await expect.poll(order).toEqual(['Just these three', 'How do you feel?', 'Little things', 'Across the day']);
    await expect.element(task).toHaveValue('Call Nora');
  });
  it.each([PHONE, [390, 844], DESKTOP] as const)('the name of a habit ends before the three dots, whatever its length, and is read out whole (%i by %i)', async (width, height) => {
    const names = ['No phone in bed', 'Drink water', 'Walk outside', 'Napisać do bliskich', 'A very long name that nobody would write on a card', 'Donaudampfschifffahrt'];
    await show(Today, { state: { habits: names.map((name, i) => newHabit(i, { name })) }, size: [width, height] });
    await document.fonts.ready;
    for (const card of document.querySelectorAll('.habit')) {
      const name = card.querySelector('.hb b')!;
      const written = document.createRange();
      written.selectNodeContents(name);
      const box = name.getBoundingClientRect();
      const dots = card.querySelector('.ht button svg')!.getBoundingClientRect();
      const lines = [...written.getClientRects()].filter(({ top, bottom }) => top < Math.min(dots.bottom, box.bottom) && bottom > dots.top);
      // The dots have two pixels of air inside their picture.
      for (const { right } of lines) expect(right, name.textContent!).toBeLessThanOrEqual(dots.left + 1);
      expect(box.height).toBeLessThan(2.5 * parseFloat(getComputedStyle(name).lineHeight));
      expect(names).toContain(card.querySelector('.hit')!.getAttribute('aria-label'));
    }
  });
  it('opening what waits for later leaves the habits as they are', async () => {
    const { screen } = await show(Today, { plan: { later: Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, t: `Task ${i}` })) } });
    const habit = screen.container.querySelector<HTMLElement>('.habit')!;
    const before = habit.offsetHeight;
    await button(/^Later/).click();
    await expect.element(button('Done: Task 5')).toBeInTheDocument();
    expect(habit.offsetHeight).toBe(before);
  });
  it.each([1100, 1440, 1920].flatMap((width) => [700, 1000].flatMap((height) => [12, 40].map((count) => [width, height, count] as const))))('at %i by %i with %i habits every card moves with the page and none covers another', async (width, height, count) => {
    const habits = Array.from({ length: count }, (_, i) => newHabit(i, { name: `Habit ${i}` }));
    const { screen } = await show(Today, { state: { habits }, size: [width, height] });
    await standStill();
    const places = () =>
      [...screen.container.querySelectorAll<HTMLElement>('.hero, .card')].map((card) => {
        const { left, right, top, bottom } = card.getBoundingClientRect();
        return { name: card.className, left, right, top: Math.round(top + scrollY), bottom: Math.round(bottom + scrollY) };
      });
    scrollTo(0, 0);
    const before = places();
    expect(before.length).toBeGreaterThan(13);
    const covered = before.flatMap((a, i) => before.slice(i + 1).filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map((b) => `${a.name} / ${b.name}`));
    expect(covered).toEqual([]);
    for (let y = 100; y < document.documentElement.scrollHeight - height; y += 170) {
      scrollTo(0, y);
      expect(places(), `scrolled to ${y}`).toEqual(before);
    }
    scrollTo(0, 0);
  });
  it.each(['sample', 'blank'] as const)('%s data on a phone: everything a finger needs is 44 px', async (as) => {
    await show(Today, { as, size: PHONE });
    await expect.element(heading('Someday, but soon')).toBeInTheDocument();
    const tooSmall = [...document.querySelectorAll<HTMLElement>('button, select, input:not([type=range]), textarea')]
      .filter((control) => control.offsetParent && !control.closest('.spines, .nights, .ev'))
      .map((control) => ({ name: control.getAttribute('aria-label') ?? control.textContent, ...answersIn(control) }))
      .filter(({ width, height }) => width < 40 || height < 44);
    expect(tooSmall).toEqual([]);
  });
});

describe('a planner that can only be read', () => {
  it('everything that would change it is disabled, and says so to a screen reader', async () => {
    const { planner, screen } = await show(Today, { plan: { three: [{ id: 'p', t: 'Send the workshop proposal' }, { id: 's', t: 'Sketch the new homepage' }], later: [{ id: 'later', t: 'Bank' }] } });
    planner.locked = true;
    await expect.element(button('Top it up')).toBeDisabled();
    for (const name of ['Add a habit', 'Cook at home', 'Start Workout', 'One less', 'Happy', 'Add an event', 'Send the workshop proposal', 'Start breathing', 'Change Kyoto'])
      await expect.element(button(name)).toBeDisabled();
    await expect.element(page.getByRole('slider', { name: 'Bedtime' })).toHaveAttribute('aria-disabled', 'true');
    for (const name of ['Options for Read', 'Options for Sketch the new homepage', 'Change your daily goal']) await expect.element(button(name)).not.toBeInTheDocument();
    await button(/^Later/).click();
    await expect.element(button('Done: Bank')).toBeDisabled();
    const before = planner.s;
    const happened = vi.fn();
    for (const moment of ['pour', 'toast', 'timer'] as const) planner.on(moment, happened);
    const open = [...screen.container.querySelectorAll('button:not(:disabled), [role=slider], [data-habit], .sched')];
    for (const control of open) control.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(planner.s).toBe(before);
    expect(happened).not.toHaveBeenCalled();
  });
  it('its books can be opened and read about', async () => {
    const { planner } = await show(Bookshelf);
    planner.locked = true;
    await button('Walden').click();
    await expect.element(page.getByRole('slider', { name: 'Page' })).toBeDisabled();
    await expect.element(button('4 stars')).toBeDisabled();
    await expect.element(page.getByRole('combobox', { name: 'Shelf' })).toBeDisabled();
    await expect.element(button('Remove from library')).toBeDisabled();
    await button('Close').click();
    await expect.element(button('Add a book')).toBeDisabled();
  });
  it('the jug stays away', async () => {
    const { planner, screen } = await show(Water);
    planner.locked = true;
    planner.pour();
    await expect.element(button('Top it up')).toBeDisabled();
    expect(screen.container.querySelector('.jug.on')).toBeNull();
  });
  it('forms opened from other pages cannot save', async () => {
    const noop = () => {};
    const habit = await show(HabitForm, { props: { habit: { name: 'Read' }, onclose: noop } });
    habit.planner.locked = true;
    await expect.element(button('Add')).toBeDisabled();
    await habit.screen.unmount();
    const plan = await show(PlanForm, { props: { event: { title: 'Swim' }, onclose: noop } });
    plan.planner.locked = true;
    await expect.element(button('Save')).toBeDisabled();
  });
});

/** The cards rise when the page opens. */
async function standStill(): Promise<void> {
  for (const animation of document.getAnimations()) if (animation.effect?.getComputedTiming().iterations !== Infinity) animation.finish();
  await document.fonts.ready;
}

/** The box that answers a finger: the control and the invisible edge around it. */
function answersIn(control: HTMLElement): { width: number; height: number } {
  const { offsetWidth: width, offsetHeight: height } = control;
  const edge = getComputedStyle(control, '::after');
  if (edge.content === 'none' || edge.position !== 'absolute') return { width, height };
  return { width: Math.max(width, parseFloat(edge.width)), height: Math.max(height, parseFloat(edge.height)) };
}
