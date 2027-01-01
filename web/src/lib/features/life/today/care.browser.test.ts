import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { newHabit } from '../../../life/domain/habits';
import type { Night } from '../../../life/domain/types';
import { NOW, PHONE, show } from '../../../../../test/life-harness';
import Breathe from './Breathe.svelte';
import HabitForm from './HabitForm.svelte';
import Habits from './Habits.svelte';
import Moods from './Moods.svelte';
import Sleep from './Sleep.svelte';
import Today from './Today.svelte';
import Water from './Water.svelte';

const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

describe('Habits', () => {
  it('a tap finishes a habit and another one takes it back', async () => {
    const { planner } = await show(Habits);
    const card = button('Cook at home');
    const cook = () => planner.s.habits.find(({ id }) => id === 'cook')!;
    await expect.element(card).toHaveAttribute('aria-pressed', 'false');
    await expect.element(card).toHaveAccessibleDescription('Not today yet');
    await card.click();
    await expect.element(card).toHaveAttribute('aria-pressed', 'true');
    await expect.element(page.getByText('4 of 12 today')).toBeVisible();
    expect(cook().val).toBe(1);
    await card.click();
    expect(cook().val).toBe(0);
  });
  it('works with Enter and with Space', async () => {
    const { planner } = await show(Habits);
    button('Cook at home').element().focus();
    await userEvent.keyboard('{Enter}');
    button('Message a friend').element().focus();
    await userEvent.keyboard(' ');
    expect(planner.s.habits.filter(({ id }) => ['cook', 'friend'].includes(id)).map(({ val }) => val)).toEqual([1, 1]);
  });
  it('water goes up by one glass', async () => {
    const { planner } = await show(Habits);
    await button('Drink water').click();
    await expect.element(page.getByText('6 / 8 glasses')).toBeVisible();
    expect(planner.s.habits[0]?.val).toBe(6);
  });
  it('the menu counts up and down, and stays open meanwhile', async () => {
    const { planner } = await show(Habits);
    await button('Options for Read').click();
    await button('More').click();
    await button('More').click();
    await button('Less').click();
    expect(planner.s.habits.find(({ id }) => id === 'read')?.val).toBe(planner.s.habits.find(({ id }) => id === 'read')!.step! > 1 ? 15 : 11);
    await button('Reset today').click();
    await expect.element(button('Edit')).not.toBeInTheDocument();
    expect(planner.s.habits.find(({ id }) => id === 'read')?.val).toBe(0);
  });
  it('the menu works from the keyboard and closes with Escape', async () => {
    await show(Habits);
    button('Options for Read').element().focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(button('Less')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    await expect.element(button('Remove')).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(button('Remove')).not.toBeInTheDocument();
    await expect.element(button('Options for Read')).toHaveFocus();
  });
  it('the menu closes when something else is pressed or focused', async () => {
    await show(Habits);
    await button('Options for Read').click();
    await page.getByRole('heading', { name: 'Little things' }).click();
    await expect.element(button('Edit')).not.toBeInTheDocument();
    await button('Options for Read').click();
    button('Add a habit').element().focus();
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
    await button('Options for Read').click();
    await expect.element(button('Edit')).not.toBeInTheDocument();
  });
  it('a habit can be removed and brought back', async () => {
    const { planner } = await show(Habits);
    await button('Options for Read').click();
    await button('Remove').click();
    await expect.element(button('Read')).not.toBeInTheDocument();
    await button('Undo').click();
    await expect.element(button('Read')).toBeVisible();
    expect(planner.s.habits).toHaveLength(12);
  });
  it('a timer starts from the card without finishing the habit', async () => {
    const { planner } = await show(Habits);
    const started = vi.fn();
    planner.on('timer', started);
    await button('Start Workout').click();
    expect(started).toHaveBeenCalledWith({ habitId: 'move' });
    expect(planner.s.habits.find(({ id }) => id === 'move')?.val).toBe(0);
  });
  it('can show one part of the day, or one life area', async () => {
    await show(Habits, { props: { area: 'mind' } });
    await expect.element(page.getByText('1 of 3 today')).toBeVisible();
    await button('Morning').click();
    await expect.element(button('Morning pages')).toBeVisible();
    await expect.element(button('Read')).not.toBeInTheDocument();
  });
  it('an empty bed asks for one small thing, and a habit planted there belongs there', async () => {
    const { planner } = await show(Habits, { as: 'blank', props: { area: 'home' } });
    await button('Add a habit').click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Water the plants');
    await userEvent.keyboard('{Enter}');
    await expect.element(button('Water the plants')).toBeVisible();
    expect(planner.s.habits[0]).toMatchObject({ name: 'Water the plants', area: 'home', goal: 1, val: 0 });
  });
  it('a young garden offers habits to begin with; one tap plants one', async () => {
    const { planner, screen } = await show(Habits, { as: 'blank' });
    const offers = () => screen.container.querySelectorAll('.offer').length;
    await button('Drink water').click();
    await expect.element(button('Drink water')).toHaveAttribute('aria-pressed', 'false');
    expect(planner.s.habits).toMatchObject([{ id: 'water', since: '2026-12-27', val: 0 }]);
    expect(offers()).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) await page.elementLocator(screen.container.querySelector('.offer')!).click();
    expect(planner.s.habits).toHaveLength(4);
    await expect.poll(offers).toBe(0);
  });
  it.each([0, 1, 2, 3, 5, 12])('on a laptop %i habits lie in a tray as high as the cards beside it', async (count) => {
    const habits = Array.from({ length: count }, (_, i) => newHabit(i, { name: `Habit ${i}` }));
    const { screen } = await show(Today, { state: { habits } });
    const tiles = [...screen.container.querySelectorAll<HTMLElement>('.habit, .offer, .bed, .plantnew')].filter((tile) => tile.offsetParent);
    expect(tiles).toHaveLength(12);
    for (const tile of tiles) expect(tile.offsetHeight).toBeLessThan(175);
    expect(screen.container.querySelectorAll('.plantnew')).toHaveLength(count === 12 ? 0 : 1);
    const [tray, tasks] = ['.habits', '.col'].map((part) => screen.container.querySelector<HTMLElement>(part)!.offsetHeight);
    expect(Math.abs(tray! - tasks!)).toBeLessThan(2);
  });
  it('on a phone there are no empty places, only the first invitation', async () => {
    const some = await show(Habits, { state: { habits: [newHabit(0)] }, size: PHONE });
    expect([...some.screen.container.querySelectorAll<HTMLElement>('.bed, .plantnew')].filter((tile) => tile.offsetParent)).toEqual([]);
    await show(Habits, { as: 'blank', size: PHONE });
    await expect.element(page.getByText('Add a habit', { exact: true })).toBeVisible();
  });
  it('two hundred habits with long names stay inside a phone', async () => {
    const habits = Array.from({ length: 200 }, (_, i) => newHabit(i, { name: 'Supercalifragilisticexpialidocious '.repeat(3) + i }));
    await show(Habits, { state: { habits }, size: PHONE });
    await expect.element(page.getByText('0 of 200 today')).toBeVisible();
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(PHONE[0]);
  });
  it('says when all of them are done', async () => {
    await show(Habits, { state: { habits: [newHabit(0, { name: 'Read' })] } });
    await button('Read').click();
    await expect.element(page.getByText('1 of 1 today').nth(1)).toBeVisible();
  });
});

describe('HabitForm', () => {
  it('plants what was chosen', async () => {
    const onclose = vi.fn();
    const { planner } = await show(HabitForm, { props: { habit: {}, onclose }, as: 'blank' });
    await expect.element(button('Add')).toBeDisabled();
    await page.getByRole('textbox', { name: 'Name' }).fill('  Walk  ');
    await page.getByRole('spinbutton', { name: 'How much a day' }).fill('30');
    await page.getByRole('combobox', { name: 'Unit' }).selectOptions('minutes');
    await page.getByRole('combobox', { name: 'Life area' }).selectOptions('Mind');
    await page.getByRole('combobox', { name: 'Part of the day' }).selectOptions('Evening');
    await button('Look 6').click();
    await button('Sky').click();
    await button('Footprints').click();
    await button('Add').click();
    expect(planner.s.habits[0]).toMatchObject({ name: 'Walk', goal: 30, unit: 'min', area: 'mind', when: 'Evening', flower: 'spire', c: '#5f9fcf', icon: 'footprints' });
    expect(onclose).toHaveBeenCalledOnce();
  });
  it('a goal below what is done finishes the habit', async () => {
    const read = newHabit(0, { id: 'read', name: 'Read', goal: 20, val: 12, unit: 'pages' });
    const { planner } = await show(HabitForm, { props: { habit: read, onclose: () => {} }, as: 'blank', state: { habits: [read] } });
    await page.getByRole('spinbutton', { name: 'How much a day' }).fill('10');
    await button('Save').click();
    expect(planner.s.habits[0]).toMatchObject({ goal: 10, val: 12, streak: 1 });
  });
  it('does not undo what happened while it was open', async () => {
    const read = newHabit(0, { id: 'read', name: 'Read', goal: 20, unit: 'pages' });
    const { planner } = await show(HabitForm, { props: { habit: read, onclose: () => {} }, as: 'blank', state: { habits: [read] } });
    planner.setHabit('read', { val: 5 });
    await page.getByRole('textbox', { name: 'Name' }).fill('Read more');
    await button('Save').click();
    expect(planner.s.habits[0]).toMatchObject({ name: 'Read more', val: 5 });
  });
  it('an empty number means once', async () => {
    const { planner } = await show(HabitForm, { props: { habit: { name: 'Read' }, onclose: () => {} }, as: 'blank' });
    await page.getByRole('spinbutton', { name: 'How much a day' }).clear();
    await button('Add').click();
    expect(planner.s.habits[0]?.goal).toBe(1);
  });
});

describe('Moods', () => {
  it('thanks for the first look of the day only, and never says which mood', async () => {
    const { planner } = await show(Moods, { as: 'blank' });
    const thanks = vi.fn();
    planner.on('toast', thanks);
    await button('Happy').click();
    await expect.element(button('Happy')).toHaveAttribute('aria-pressed', 'true');
    await button('Fine').click();
    await expect.element(button('Happy')).toHaveAttribute('aria-pressed', 'false');
    expect(planner.s.today.mood).toBe(2);
    expect(thanks).toHaveBeenCalledOnce();
  });
});

describe('Water', () => {
  it('fills and empties the glass', async () => {
    const { planner } = await show(Water);
    await expect.element(page.getByRole('img', { name: '5 of 8 glasses' })).toBeVisible();
    await button('Top it up').click();
    await button('Top it up').click();
    await button('One less').click();
    await expect.element(page.getByText('6 of 8 glasses today')).toBeVisible();
    expect(planner.s.habits[0]?.val).toBe(6);
  });
  it('water really rises', async () => {
    const { screen } = await show(Water);
    const surface = () => Number(screen.container.querySelector('.inside ellipse')!.getAttribute('cy'));
    await expect.poll(surface, { timeout: 8000 }).toBeLessThan(170);
  });
  it('the daily goal can be changed, within reason', async () => {
    const { planner } = await show(Water);
    await button('Change your daily goal').click();
    await expect.element(page.getByRole('textbox', { name: 'Glasses a day' })).toHaveFocus();
    await button('Raise the goal').click();
    await expect.element(page.getByRole('textbox', { name: 'Glasses a day' })).toHaveValue('9');
    await page.getByRole('textbox', { name: 'Glasses a day' }).fill('99');
    await button('Lower the goal').click();
    await button('Save').click();
    await expect.element(page.getByText('5 of 19 glasses today')).toBeVisible();
    await expect.element(button('Change your daily goal')).toHaveFocus();
    expect(planner.s.habits[0]?.goal).toBe(19);
  });
  it('Escape leaves the goal alone', async () => {
    const { planner } = await show(Water);
    await button('Change your daily goal').click();
    await userEvent.keyboard('3{Escape}');
    await expect.element(page.getByText('5 of 8 glasses today')).toBeVisible();
    expect(planner.s.habits[0]?.goal).toBe(8);
  });
  it('starts as an empty glass; the first pour plants the habit', async () => {
    const { planner } = await show(Water, { as: 'blank' });
    await expect.element(page.getByRole('img', { name: '0 of 8 glasses' })).toBeVisible();
    await expect.element(button('One less')).toBeDisabled();
    await button('Top it up').click();
    expect(planner.s.habits).toHaveLength(1);
    expect(planner.s.habits[0]).toMatchObject({ id: 'water', val: 1, goal: 8 });
  });
});

describe('Breathe', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }));
  afterEach(() => vi.useRealTimers());

  it('leads through a minute and thanks for it', async () => {
    const { planner } = await show(Breathe, { as: 'blank' });
    await button('Start breathing').click();
    await expect.element(page.getByText('60 s')).toBeVisible();
    await expect.element(button('Stop')).toHaveTextContent('In4');
    vi.advanceTimersByTime(5000);
    await expect.element(button('Stop')).toHaveTextContent('Out5');
    vi.advanceTimersByTime(55_000);
    await expect.element(button('Start breathing')).toBeVisible();
    await expect.element(page.getByText('A quieter minute')).toBeVisible();
    expect(planner.s.counters.breaths).toBe(1);
    vi.advanceTimersByTime(5000);
    expect(planner.s.counters.breaths).toBe(1);
  });
  it('stops, and another pattern starts from rest', async () => {
    const { planner } = await show(Breathe, { as: 'blank' });
    await button('Start breathing').click();
    await button('Stop').click();
    await button('Start breathing').click();
    await button('Sleep').click();
    await expect.element(button('Start breathing')).toBeVisible();
    expect(planner.s.counters.breaths).toBe(0);
  });
});

describe('Sleep', () => {
  const nights = (...last: Night[]) => [...Array<null>(7 - last.length).fill(null), ...last];
  const slider = (name: string) => page.getByRole('slider', { name });

  it('shows the last night and what the week looks like', async () => {
    await show(Sleep);
    await expect.element(page.getByRole('heading', { name: '8 h 15 min' })).toBeVisible();
    await expect.element(page.getByText('Steady bedtime this week, give or take 34 min.')).toBeVisible();
    await expect.element(slider('Bedtime')).toHaveAttribute('aria-valuetext', '10:45 pm');
  });
  it('moves with the arrow keys', async () => {
    const { planner } = await show(Sleep);
    slider('Bedtime').element().focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    expect(planner.s.sleep[6]).toEqual([3.25, 11]);
    slider('Wake up').element().focus();
    await userEvent.keyboard('{PageUp}');
    expect(planner.s.sleep[6]).toEqual([3.25, 12]);
  });
  it('moves with a drag, and is written once', async () => {
    const { planner } = await show(Sleep, { size: PHONE });
    await userEvent.dragAndDrop(slider('Bedtime'), slider('Wake up'));
    const [bed, wake] = planner.s.sleep[6]!;
    expect(wake - bed).toBe(1);
  });
  it('a night nobody wrote down stays empty until it is', async () => {
    const { planner } = await show(Sleep, { as: 'blank', state: { sleep: nights() } });
    await expect.element(page.getByRole('heading', { name: 'Sleep' })).toBeVisible();
    await expect.element(page.getByText('Not added yet', { exact: true })).toBeVisible();
    await button('Add these hours, or drag to change them').click();
    await expect.element(page.getByRole('heading', { name: '8 h' })).toBeVisible();
    await expect.element(page.getByText('Add a few nights to see your week.')).toBeVisible();
    expect(planner.s.sleep).toEqual(nights([3, 11]));
  });
  it('any night of the week can be picked', async () => {
    const { planner } = await show(Sleep, { state: { sleep: nights([1, 9], [5, 12], [3, 11]) } });
    await button(/^Friday, 9 pm to 5 am/).click();
    await expect.element(page.getByText('Friday', { exact: true })).toBeVisible();
    await expect.element(page.getByText(/^Your bedtime wanders/)).toBeVisible();
    slider('Bedtime').element().focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(planner.s.sleep[4]).toEqual([0.75, 9]);
    await button('Monday, not added yet').click();
    await expect.element(page.getByRole('heading', { name: 'Sleep' })).toBeVisible();
    await expect.element(page.getByText('Monday, not added yet').last()).toBeVisible();
  });
  it('names nights by the planner’s day', async () => {
    await show(Sleep, { now: () => new Date(NOW.getFullYear() + 1, 0, 6, 9) });
    await expect.element(button(/^Wednesday, 10:45 pm/)).toHaveAttribute('aria-pressed', 'true');
  });
});
