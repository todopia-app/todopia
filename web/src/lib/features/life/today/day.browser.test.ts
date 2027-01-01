import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import type { PlanEvent } from '../../../life/domain/types';
import { openPage, PHONE, show } from '../../../../../test/life-harness';
import PlanForm from './PlanForm.svelte';
import Schedule from './Schedule.svelte';
import Top3 from './Top3.svelte';

const TODAY = '2026-12-27';
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const event = (id: string, title: string, s: number, e = s + 1, more: Partial<PlanEvent> = {}): PlanEvent => ({ id, title, s, e, date: TODAY, c: '#5b7fb4', ...more });
const sky = () => document.querySelector<HTMLElement>('.sched')!;

describe('Schedule', () => {
  it('says on its card from when to when something lasts, and when the day is clear', async () => {
    const { plan } = await show(Schedule, { plan: { events: [event('a', 'Workshop', 14, 16), event('b', 'Dinner', 19)] } });
    await expect.element(button('Workshop 2 pm – 4 pm')).toBeVisible();
    await expect.element(button('Dinner 7 pm – 8 pm')).toBeVisible();
    for (const id of ['a', 'b']) plan.remove(id);
    await expect.element(page.getByText('A clear day')).toBeVisible();
  });
  it('a tap on an hour starts a task there', async () => {
    const { plan } = await show(Schedule, { as: 'blank' });
    await userEvent.click(sky(), { position: { x: sky().clientWidth * (12.5 / 19), y: 200 } });
    await expect.element(page.getByLabelText('From')).toHaveValue('18:00');
    await page.getByRole('textbox', { name: 'What’s happening?' }).fill('Jazz night');
    await button('Save').click();
    expect(plan.on(TODAY)).toMatchObject([{ title: 'Jazz night', date: TODAY, s: 18, e: 19 }]);
    await expect.element(button('Jazz night 6 pm – 7 pm')).toBeVisible();
  });
  it('a card opens the task in todopia’s editor; its circle ticks it', async () => {
    const { plan } = await show(Schedule, { plan: { events: [event('a', 'Workshop', 16), event('t', 'Pick up a print', 10)] } });
    await button('Done: Pick up a print').click();
    await expect.element(button('Done: Pick up a print')).toHaveAttribute('aria-pressed', 'true');
    expect(plan.opened).toEqual([]);
    await button(/^Workshop/).click();
    expect(plan.opened).toEqual(['a']);
    expect(plan.on(TODAY).map(({ done }) => done)).toEqual([true, undefined]);
  });
  it('a drag moves a task and can be undone; it does not open it', async () => {
    const { plan } = await show(Schedule, { plan: { events: [event('a', 'Swim', 9, 10.5)] } });
    await userEvent.dragAndDrop(button(/^Swim/), sky(), { targetPosition: { x: sky().clientWidth * 0.6, y: 90 } });
    const [moved] = plan.on(TODAY);
    expect(moved!.s).toBeGreaterThan(13);
    expect(moved!.e! - moved!.s!).toBe(1.5);
    expect(plan.opened).toEqual([]);
    await expect.element(page.getByText('Was 9 am')).toBeVisible();
    await button('Undo').click();
    expect(plan.on(TODAY)[0]).toMatchObject({ s: 9, e: 10.5 });
  });
  it('arrow keys move a task by a quarter of an hour and keep the focus', async () => {
    const { plan } = await show(Schedule, { plan: { events: [event('a', 'Swim', 9), event('b', 'Run', 9.25)] } });
    button(/^Swim/).element().focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowLeft}{ArrowRight}');
    expect(plan.events.find(({ id }) => id === 'a')).toMatchObject({ s: 9.5, e: 10.5 });
    await expect.element(button(/^Swim/)).toHaveFocus();
  });
  it('an event of a connected calendar is only read, and one of a series stays where it is', async () => {
    const { plan } = await show(Schedule, { plan: { events: [event('x', 'Standup', 9, 10, { external: true }), event('r', 'Yoga', 12, 13, { repeats: true })] } });
    await expect.element(button(/^Standup/)).toBeDisabled();
    await expect.element(button('Done: Standup')).not.toBeInTheDocument();
    button(/^Yoga/).element().focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(plan.events.find(({ id }) => id === 'r')).toMatchObject({ s: 12 });
    await button('Done: Yoga').click();
    expect(plan.events.find(({ id }) => id === 'r')?.done).toBe(true);
  });
  it('counts what has no room, and leaves out other days and whole days', async () => {
    const crowd = Array.from({ length: 9 }, (_, i) => event(`e${i}`, `A long meeting ${i}`, 12 + i / 4));
    await show(Schedule, { plan: { events: [...crowd, event('w', 'Birthday', 0, 0, { allDay: true }), event('o', 'Tomorrow', 9, 10, { date: '2026-12-28' })] }, size: PHONE });
    await expect.element(page.getByRole('link', { name: /^\+\d more$/ })).toHaveAttribute('href', '/app/calendar');
    await expect.element(page.getByText('Birthday')).not.toBeInTheDocument();
    await expect.element(page.getByText('Tomorrow')).not.toBeInTheDocument();
  });
  it('cards never lie on each other', async () => {
    await show(Schedule, { plan: { events: [event('a', 'Coffee with Nora', 8.5), event('b', 'Write the proposal', 9, 11), event('c', 'Pick up a framed print', 10), event('d', 'Dinner', 19, 21)] } });
    await document.fonts.ready;
    const touching = () => {
      const boxes = [...document.querySelectorAll<HTMLElement>('.ev')].filter(({ style }) => style.visibility === 'visible').map((card) => ({ left: card.offsetLeft, right: card.offsetLeft + card.offsetWidth, top: card.offsetTop, bottom: card.offsetTop + card.offsetHeight }));
      const pairs = boxes.flatMap((a, i) => boxes.slice(i + 1).map((b) => [a, b] as const));
      return { cards: boxes.length, pairs: pairs.filter(([a, b]) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).length };
    };
    // They slide to their places first.
    await expect.poll(touching).toEqual({ cards: 4, pairs: 0 });
  });
  it('something without an end lasts an hour, something without a name says so', async () => {
    await show(Schedule, { plan: { events: [event('a', '', 14, undefined, { e: undefined })] } });
    await expect.element(button('Untitled 2 pm – 3 pm')).toBeVisible();
  });
});

describe('PlanForm', () => {
  const from = page.getByLabelText('From');
  const until = page.getByLabelText('Until');

  it('a new start takes the end along', async () => {
    const { plan } = await show(PlanForm, { props: { event: { s: 9, e: 10.5 }, onclose: () => {} } });
    await page.getByRole('textbox', { name: 'What’s happening?' }).fill('  Swim ');
    await from.fill('12:15');
    await expect.element(until).toHaveValue('13:45');
    await until.fill('13:00');
    await page.getByLabelText('Day', { exact: true }).fill('2027-01-04');
    await button('Save').click();
    expect(plan.on('2027-01-04')).toMatchObject([{ title: 'Swim', s: 12.25, e: 13 }]);
  });
  it('a whole day has no hours', async () => {
    const { plan } = await show(PlanForm, { props: { event: {}, onclose: () => {} }, as: 'blank' });
    await expect.element(button('Save')).toBeDisabled();
    await page.getByRole('checkbox', { name: 'All day' }).click();
    await expect.element(from).not.toBeInTheDocument();
    await page.getByRole('textbox', { name: 'What’s happening?' }).fill('Birthday');
    await userEvent.keyboard('{Enter}');
    expect(plan.on(TODAY)[0]).toMatchObject({ title: 'Birthday', allDay: true });
    expect(plan.on(TODAY)[0]?.s).toBeUndefined();
  });
});

describe('Top3', () => {
  const task = (id: string, t: string, done = false) => ({ id, t, done });
  const three = [task('a', 'Proposal'), task('b', 'Books'), task('c', 'Sketch')];
  const order = (plan: { three: readonly { id: string }[] }) => plan.three.map(({ id }) => id).join('');

  it('ticks a task and opens it again', async () => {
    const { plan } = await show(Top3, { plan: { three } });
    await expect.element(page.getByText('3 left, then you’re free')).toBeVisible();
    await button('Proposal').click();
    await expect.element(button('Proposal')).toHaveAttribute('aria-pressed', 'true');
    await expect.element(page.getByText('2 left, then you’re free')).toBeVisible();
    await button('Proposal').click();
    await expect.element(button('Proposal')).toHaveAttribute('aria-pressed', 'false');
    for (const name of ['Proposal', 'Books', 'Sketch']) await button(name).click();
    await expect.element(page.getByText('That’s the day. Well done.')).toBeVisible();
    expect([plan.three.length, plan.finished.length]).toEqual([0, 3]);
  });
  const rows = () => [...document.querySelectorAll('.top3 .task .tt')].map((row) => row.textContent);
  const below = () => [...document.querySelectorAll('.top3 [data-small] > span')].map((row) => row.textContent);

  it('says when a task starts, in the person’s clock; a whole day says nothing', async () => {
    await show(Top3, { plan: { three: [task('a', 'Proposal'), { ...task('b', 'Call Nora'), s: 15.5 }] } });
    await expect.element(page.getByText('3:30 pm')).toBeVisible();
    await expect.element(button('Call Nora')).toHaveAccessibleDescription('3:30 pm');
    await expect.element(button('Proposal')).not.toHaveAttribute('aria-describedby');
  });
  it('a finished task is seen where it was, then goes below, and the next one comes up', async () => {
    await show(Top3, { plan: { three: [...three, task('d', 'Bank')] } });
    await expect.element(page.getByText('4 left, then you’re free')).toBeVisible();
    await button('Proposal').click();
    expect(rows()).toEqual(['Proposal', 'Books', 'Sketch']);
    await expect.element(page.getByText('3 left, then you’re free')).toBeVisible();
    await expect.poll(rows).toEqual(['Books', 'Sketch', 'Bank']);
    expect(below()).toEqual(['Proposal']);
    await expect.element(button('Proposal')).toHaveAttribute('aria-pressed', 'true');
    // Unticked there, it has its place again.
    await button('Proposal').click();
    await expect.poll(rows).toEqual(['Proposal', 'Books', 'Sketch']);
    expect(below()).toEqual([]);
  });
  it('several are ticked one after another where they stand', async () => {
    const { plan } = await show(Top3, { plan: { three: [...three, task('d', 'Bank')] } });
    const where = ['Proposal', 'Books', 'Sketch'].map((name) => button(name).element().getBoundingClientRect());
    // By place and not by name: a row that moved under the pointer would be ticked instead.
    for (const { x, y, width, height } of where) (document.elementFromPoint(x + width / 2, y + height / 2) as HTMLElement).click();
    expect(plan.finished.map(({ t }) => t)).toEqual(['Sketch', 'Books', 'Proposal']);
    await expect.poll(rows).toEqual(['Bank']);
    expect(below()).toEqual(['Sketch', 'Books', 'Proposal']);
    await expect.element(page.getByText('1 left, then you’re free')).toBeVisible();
    await expect.element(page.getByRole('textbox', { name: 'Something that matters' })).toBeVisible();
  });
  it('the focus goes along with a task finished by key', async () => {
    await show(Top3, { plan: { three } });
    button('Books').element().focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(below).toEqual(['Books']);
    await expect.element(button('Books')).toHaveFocus();
  });
  it('shows the last finished ones and folds the rest', async () => {
    const many = Array.from({ length: 6 }, (_, i) => task(`f${i}`, `Done ${i}`, true));
    await show(Top3, { plan: { three: [task('a', 'Proposal'), ...many] } });
    expect(below()).toHaveLength(2);
    await button('+4 more').click();
    await expect.poll(below).toHaveLength(6);
    await expect.element(button('+4 more')).toHaveAttribute('aria-expanded', 'true');
    await button('+4 more').click();
    await expect.poll(below).toHaveLength(2);
  });
  it('a finished task can be opened and removed, not moved', async () => {
    const { plan } = await show(Top3, { plan: { three: [...three, task('d', 'Bank', true)] } });
    await button('Options for Bank').click();
    await expect.element(button('Move up')).not.toBeInTheDocument();
    await expect.element(button('Do it later')).not.toBeInTheDocument();
    await button('Edit').click();
    expect(plan.opened).toEqual(['d']);
  });
  it('starts with three empty lines and takes three tasks', async () => {
    const { plan } = await show(Top3, { as: 'blank' });
    const line = page.getByRole('textbox', { name: 'Something that matters' });
    await line.fill('   ');
    await userEvent.keyboard('{Enter}');
    expect(plan.three).toEqual([]);
    for (const title of ['One', 'Two', 'Three']) {
      await line.fill(title);
      await userEvent.keyboard('{Enter}');
    }
    await expect.element(line).not.toBeInTheDocument();
    expect(plan.three.map(({ t }) => t)).toEqual(['One', 'Two', 'Three']);
  });
  it('edits a task in todopia’s editor', async () => {
    const { plan } = await show(Top3, { plan: { three } });
    await button('Options for Books').click();
    await button('Edit').click();
    expect(plan.opened).toEqual(['b']);
  });
  it('moves with the menu', async () => {
    const { plan } = await show(Top3, { plan: { three } });
    await button('Options for Proposal').click();
    await expect.element(button('Move up')).not.toBeInTheDocument();
    await button('Move down').click();
    expect(order(plan)).toBe('bac');
    await button('Options for Sketch').click();
    await expect.element(button('Move down')).not.toBeInTheDocument();
    await button('Move up').click();
    expect(order(plan)).toBe('bca');
  });
  it('moves with the mouse', async () => {
    const { plan } = await show(Top3, { plan: { three } });
    await userEvent.dragAndDrop(button('Proposal'), button('Sketch'));
    expect(order(plan)).toBe('bca');
  });
  it('writes the new order once, where it is let go', async () => {
    const { plan } = await show(Top3, { plan: { three } });
    const place = vi.spyOn(plan, 'place');
    const row = (name: string) => button(name).element().closest('.task')!;
    const drag = (type: string, name: string, dropEffect: 'move' | 'none' = 'move') => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
      Object.defineProperty(event, 'dataTransfer', { value: { dropEffect } });
      row(name).dispatchEvent(event);
    };
    drag('dragstart', 'Proposal');
    drag('dragover', 'Books');
    await expect.poll(() => [...document.querySelectorAll('.task .tt')].map((line) => line.textContent)).toEqual(['Books', 'Proposal', 'Sketch']);
    drag('dragover', 'Sketch');
    expect(place).not.toHaveBeenCalled();
    drag('dragend', 'Proposal');
    expect(place.mock.calls).toEqual([['a', 2]]);
    // Let go outside: as it was.
    drag('dragstart', 'Books');
    drag('dragover', 'Sketch');
    drag('dragend', 'Books', 'none');
    expect(place).toHaveBeenCalledOnce();
    expect(order(plan)).toBe('bca');
  });
  it('what does not fit waits for later', async () => {
    const { plan } = await show(Top3, { plan: { three } });
    await button('Options for Books').click();
    await button('Do it later').click();
    expect(order(plan)).toBe('ac');
    await button(/^Later/).click();
    await expect.element(button('Done: Books')).toBeVisible();
    await page.getByRole('textbox', { name: 'Add for later' }).fill('Bank');
    await userEvent.keyboard('{Enter}');
    await button('Move to today: Bank').click();
    expect(plan.three.map(({ t }) => t)).toEqual(['Proposal', 'Sketch', 'Bank']);
    await expect.element(page.getByText('Finish or move one of the three to make room.')).toBeVisible();
    await expect.element(button('Move to today: Books')).not.toBeInTheDocument();
    await button('Done: Books').click();
    await expect.element(button('Done: Books')).not.toBeInTheDocument();
    expect(plan.later).toEqual([]);
  });
  it('removes from both lists', async () => {
    const { plan } = await show(Top3, { plan: { three, later: [task('d', 'Bank')] } });
    await button('Options for Books').click();
    await button('Remove').click();
    expect(order(plan)).toBe('ac');
    await button(/^Later/).click();
    await button('Remove: Bank').click();
    expect(plan.later).toEqual([]);
  });
  it('can only be read without access', async () => {
    const { planner, plan } = await show(Top3, { plan: { three: three.slice(0, 2), later: [task('d', 'Bank')] } });
    planner.locked = true;
    await expect.element(button('Proposal')).toBeDisabled();
    await expect.element(page.getByRole('textbox', { name: 'Something that matters' })).toBeDisabled();
    await button(/^Later/).click();
    for (const name of ['Done: Bank', 'Move to today: Bank', 'Remove: Bank']) await expect.element(button(name)).toBeDisabled();
    expect([order(plan), plan.later.length]).toEqual(['ab', 1]);
  });
});

describe('a task of Later on its way to the day', () => {
  const later = [{ id: 'x', t: 'Bank' }, { id: 'y', t: 'Dentist' }];
  const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-waiting="${id}"]`)!;
  const held = () => document.querySelector<HTMLElement>('.flying');
  const send = (target: EventTarget, type: string, x: number, y: number, pointerType = 'mouse') =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType, clientX: x, clientY: y, button: 0 }));
  const middle = (element: Element) => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  };
  const hour = (s: number) => {
    const { x, y, width } = sky().getBoundingClientRect();
    return { x: x + (width * (s - 5.5)) / 19, y: y + 150 };
  };
  async function open() {
    const shown = await openPage('today', { plan: { three: [{ id: 'a', t: 'Proposal' }], later } });
    await button(/^Later/).click();
    sky().scrollIntoView({ block: 'end' });
    return { ...shown, reschedule: vi.spyOn(shown.plan, 'reschedule') };
  }
  function take(id: string) {
    const from = middle(rowOf(id));
    send(rowOf(id), 'pointerdown', from.x, from.y);
    send(window, 'pointermove', from.x + 6, from.y);
    return from;
  }

  it('gets the time it is let go at, once, and the toast takes it back', async () => {
    const { plan, reschedule } = await open();
    take('x');
    expect(held()).not.toBeNull();
    const to = hour(13);
    send(window, 'pointermove', to.x, to.y);
    await expect.poll(() => document.querySelector('.hov.on')?.textContent).toBe('1 pm');
    expect(reschedule).not.toHaveBeenCalled();
    // The held one stays where it was taken hold of.
    const grip = () => { const box = held()!.getBoundingClientRect(); return { x: box.x, y: box.y }; };
    const before = grip();
    send(window, 'pointermove', to.x + 3, to.y + 20);
    expect([grip().x - before.x, grip().y - before.y].map(Math.round)).toEqual([3, 20]);
    send(window, 'pointerup', to.x + 3, to.y + 20);
    expect(reschedule.mock.calls).toEqual([['x', 13, 14]]);
    expect(plan.later.map(({ id }) => id)).toEqual(['y']);
    await expect.element(button('Bank 1 pm – 2 pm')).toBeVisible();
    await expect.poll(held).toBeNull();
    expect(plan.opened).toEqual([]);
    await button('Undo').click();
    expect(plan.later.map(({ id }) => id)).toContain('x');
  });
  it('let go anywhere else, or with Escape, stays for later', async () => {
    const { plan, reschedule } = await open();
    const from = take('x');
    send(window, 'pointermove', from.x - 40, from.y + 30);
    send(window, 'pointerup', from.x - 40, from.y + 30);
    await expect.poll(held).toBeNull();
    take('x');
    const to = hour(10);
    send(window, 'pointermove', to.x, to.y);
    await expect.poll(() => document.querySelector('.hov.on')?.textContent).toBe('10 am');
    await userEvent.keyboard('{Escape}');
    await expect.poll(held).toBeNull();
    send(window, 'pointerup', to.x, to.y);
    expect(document.querySelector('.hov.on')).toBeNull();
    expect(reschedule).not.toHaveBeenCalled();
    expect(plan.later).toHaveLength(2);
    await expect.element(button('Bank')).toBeVisible();
  });
  it('a finger holds first; one that moves at once scrolls', async () => {
    const { reschedule } = await open();
    const from = middle(rowOf('x'));
    send(rowOf('x'), 'pointerdown', from.x, from.y, 'touch');
    send(window, 'pointermove', from.x, from.y - 30, 'touch');
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(held()).toBeNull();
    send(window, 'pointerup', from.x, from.y - 30, 'touch');
    send(rowOf('x'), 'pointerdown', from.x, from.y, 'touch');
    await expect.poll(held).not.toBeNull();
    const to = hour(18);
    send(window, 'pointermove', to.x, to.y, 'touch');
    send(window, 'pointerup', to.x, to.y, 'touch');
    expect(reschedule.mock.calls).toEqual([['x', 18, 19]]);
  });
  it('lasts as long as the person’s tasks do', async () => {
    const { plan, reschedule } = await open();
    plan.taskHours = 0.5;
    take('y');
    const to = hour(24);
    send(window, 'pointermove', to.x, to.y);
    send(window, 'pointerup', to.x, to.y);
    expect(reschedule.mock.calls).toEqual([['y', 23.5, 24]]);
  });
  it('opens with a click or a key, where a date and a time can be set; a planner that is only read holds nothing', async () => {
    const { planner, plan } = await open();
    await button('Bank').click();
    button('Dentist').element().focus();
    await userEvent.keyboard('{Enter}');
    expect(plan.opened).toEqual(['x', 'y']);
    planner.locked = true;
    take('x');
    expect(held()).toBeNull();
  });
});
