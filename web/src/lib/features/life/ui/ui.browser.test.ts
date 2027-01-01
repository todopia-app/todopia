import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import ClockProbe from './ClockProbe.svelte';
import Icon from './Icon.svelte';
import Modal from './Modal.svelte';
import PageHead from './PageHead.svelte';
import QuickAdd from './QuickAdd.svelte';
import Ring from './Ring.svelte';
import Segmented from './Segmented.svelte';
import Select from './Select.svelte';
import { NOW, PHONE, show } from '../../../../../test/life-harness';
import Timer from './Timer.svelte';

const words = (html: string) => createRawSnippet(() => ({ render: () => `<div>${html}</div>` }));

describe('Modal', () => {
  const open = async (size?: readonly [number, number]) => {
    const onclose = vi.fn();
    const before = document.createElement('button');
    before.textContent = 'Opener';
    document.body.append(before);
    before.focus();
    onTestFinished(() => before.remove());
    const { screen } = await show(Modal, { props: { onclose, label: 'A dialog', width: 460, children: words('<input aria-label="First"><button>Last</button>') }, size });
    return { onclose, before, screen };
  };

  it('has a name, and closes with its button', async () => {
    const { onclose } = await open();
    await expect.element(page.getByRole('dialog', { name: 'A dialog' })).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).click();
    expect(onclose).toHaveBeenCalledOnce();
  });
  it('asks to close on Escape', async () => {
    const { onclose } = await open();
    await userEvent.keyboard('{Escape}');
    expect(onclose).toHaveBeenCalledOnce();
  });
  it('closes on its backdrop, not on the card and not when a selection ends outside', async () => {
    const { onclose } = await open();
    await page.getByRole('textbox', { name: 'First' }).click();
    expect(onclose).not.toHaveBeenCalled();
    await userEvent.dragAndDrop(page.getByRole('textbox', { name: 'First' }), page.getByRole('dialog'), { targetPosition: { x: 5, y: 5 } });
    expect(onclose).not.toHaveBeenCalled();
    await page.getByRole('dialog').click({ position: { x: 5, y: 5 } });
    expect(onclose).toHaveBeenCalledOnce();
  });
  it('keeps the focus inside, and gives it back', async () => {
    const { before, screen } = await open();
    for (let i = 0; i < 5; i++) {
      await userEvent.keyboard('{Tab}');
      expect(document.activeElement).not.toBe(before);
    }
    await screen.unmount();
    expect(document.activeElement).toBe(before);
  });
  it('leaves nothing lit on what a press opened it from, and what keys opened it from keeps the focus', async () => {
    const root = document.documentElement;
    onTestFinished(() => root.removeAttribute('data-input'));
    for (const mode of ['pointer', 'keyboard']) {
      root.setAttribute('data-input', mode);
      const { before, screen } = await open();
      // What `Esc` says by the time it closes (`ui/input-modality.ts`).
      root.setAttribute('data-input', 'pointer');
      await screen.unmount();
      expect(document.activeElement, mode).toBe(mode === 'pointer' ? document.body : before);
    }
  });
  it('fits a phone', async () => {
    await open(PHONE);
    const card = document.querySelector('.modal')!.getBoundingClientRect();
    expect(card.left).toBeGreaterThanOrEqual(0);
    expect(card.right).toBeLessThanOrEqual(PHONE[0]);
  });
});

describe('small pieces', () => {
  it('Ring draws a share, and nothing for nothing', async () => {
    const { screen } = await show(Ring, { props: { value: 0.25, color: '#cc6f55', size: 40, width: 4, children: words('25%') } });
    await expect.element(page.getByText('25%')).toBeVisible();
    const line = screen.container.querySelector('.ringp')!;
    const whole = 2 * Math.PI * 18;
    expect(Number(line.getAttribute('stroke-dashoffset'))).toBeCloseTo(whole * 0.75);
    await show(Ring, { props: { value: Number.NaN, color: '#cc6f55', track: '#eee' } });
    expect([...document.querySelectorAll('.ringp')].at(-1)?.getAttribute('opacity')).toBe('0');
  });
  it('Icon shows something pleasant for a name it does not know', async () => {
    const { screen } = await show(Icon, { props: { name: 'nonsense' } });
    expect(screen.container.querySelector('svg.lucide-sparkles')).not.toBeNull();
  });
  it('PageHead is a heading with a line above and below', async () => {
    await show(PageHead, { props: { title: 'Slow and steady', eyebrow: 'Goals', sub: '3 growing', children: words('<button>Add</button>') } });
    await expect.element(page.getByRole('heading', { level: 1, name: 'Slow and steady' })).toBeVisible();
    await expect.element(page.getByText('3 growing')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Add' })).toBeVisible();
  });
  it('Select tells what was chosen', async () => {
    const onchange = vi.fn();
    await show(Select, { props: { label: 'Shelf', value: 'a', items: [['a', 'First'], ['b', 'Second']] as const, onchange } });
    await page.getByRole('combobox', { name: 'Shelf' }).selectOptions('Second');
    expect(onchange).toHaveBeenCalledWith('b');
  });
  it('Segmented shows what is chosen and works from the keyboard', async () => {
    const onchange = vi.fn();
    await show(Segmented, { props: { label: 'View', value: 'Week', items: ['Month', 'Week'], onchange } });
    await expect.element(page.getByRole('button', { name: 'Week' })).toHaveAttribute('aria-pressed', 'true');
    page.getByRole('button', { name: 'Month' }).element().focus();
    await userEvent.keyboard('{Enter}');
    expect(onchange).toHaveBeenCalledWith('Month');
  });
});

describe('Toasts', () => {
  it('say what happened, and take it back', async () => {
    const run = vi.fn();
    const { planner } = await show(ClockProbe);
    planner.toast({ icon: 'clock', title: 'Swim at 9 am', text: 'Was 8 am', action: { label: 'Undo', run } });
    await expect.element(page.getByText('Swim at 9 am')).toBeVisible();
    await expect.element(page.getByText('Was 8 am')).toBeVisible();
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(run).toHaveBeenCalledOnce();
    await expect.element(page.getByText('Swim at 9 am')).not.toBeInTheDocument();
  });
  it('come one at a time', async () => {
    const { planner } = await show(ClockProbe);
    planner.toast({ icon: 'clock', title: 'One' });
    planner.toast({ icon: 'clock', title: 'Two' });
    await expect.element(page.getByText('One')).toBeVisible();
    await expect.element(page.getByText('Two')).not.toBeInTheDocument();
    await expect.element(page.getByText('Two')).toBeVisible();
    await expect.element(page.getByText('One')).not.toBeInTheDocument();
  });
  it('an undo does not wait', async () => {
    const { planner } = await show(ClockProbe);
    planner.toast({ icon: 'clock', title: 'One' });
    planner.toast({ icon: 'trash', title: 'Gone', action: { label: 'Undo', run: () => {} } });
    await expect.element(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect.element(page.getByText('One')).not.toBeInTheDocument();
  });
  it('lie at the bottom of a phone, above the menu, and at the top of a laptop', async () => {
    const middle = () => {
      const box = document.querySelector('.toast')!.getBoundingClientRect();
      return (box.top + box.bottom) / 2 / innerHeight;
    };
    const phone = await show(ClockProbe, { size: PHONE });
    phone.planner.toast({ icon: 'clock', title: 'Low' });
    await expect.element(page.getByText('Low')).toBeVisible();
    expect(middle()).toBeGreaterThan(0.7);
    // It rises to its place, clear of the menu.
    await expect.poll(() => document.querySelector('.toast')!.getBoundingClientRect().bottom).toBeLessThan(PHONE[1] - 68);
    await phone.screen.unmount();
    const laptop = await show(ClockProbe);
    laptop.planner.toast({ icon: 'clock', title: 'High' });
    await expect.element(page.getByText('High')).toBeVisible();
    expect(middle()).toBeLessThan(0.2);
  });
  it('lie above an open dialog', async () => {
    const { planner } = await show(Modal, { props: { onclose: () => {}, label: 'A dialog', children: words('Hello') } });
    planner.toast({ icon: 'book', title: 'One more read' });
    await expect.element(page.getByText('One more read')).toBeVisible();
    expect(document.querySelector('.toasts')!.matches(':popover-open')).toBe(true);
  });
});

describe('Timer', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'], now: NOW }));
  afterEach(() => vi.useRealTimers());

  const begin = async (habitId: string) => {
    const shown = await show(Timer, { now: () => new Date(Date.now()) });
    shown.planner.emit('timer', { habitId });
    await expect.element(page.getByRole('timer')).toBeVisible();
    return { ...shown, habit: () => shown.planner.s.habits.find(({ id }) => id === habitId)! };
  };

  it('counts down what is left of today, and finishes the habit', async () => {
    const { habit } = await begin('focus');
    await expect.element(page.getByRole('timer')).toHaveTextContent('60:00');
    vi.advanceTimersByTime(61_000);
    await expect.element(page.getByRole('timer')).toHaveTextContent('58:59');
    vi.advanceTimersByTime(59 * 60_000);
    await expect.element(page.getByRole('timer')).not.toBeInTheDocument();
    expect(habit().val).toBe(90);
  });
  it('pauses, goes on, and can be cancelled', async () => {
    const { habit } = await begin('guitar');
    await page.getByRole('button', { name: 'Pause' }).click();
    await expect.element(page.getByRole('button', { name: 'Go on' })).toBeVisible();
    vi.advanceTimersByTime(600_000);
    await expect.poll(() => page.getByRole('timer').element().textContent).toMatch(/^(20:00|19:5\d)$/);
    await page.getByRole('button', { name: 'Go on' }).click();
    vi.advanceTimersByTime(60_000);
    await expect.poll(() => page.getByRole('timer').element().textContent).toMatch(/^(19:00|18:5\d)$/);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect.element(page.getByRole('timer')).not.toBeInTheDocument();
    expect(habit().val).toBe(0);
  });
  it('gives ten minutes to a habit that is not counted, and can be finished early', async () => {
    const { habit } = await begin('cook');
    await expect.element(page.getByRole('timer')).toHaveTextContent('10:00');
    await page.getByRole('button', { name: 'Finish' }).click();
    expect(habit().val).toBe(1);
  });
  it('that ran out in the night gives nothing to the morning, and still counts at midnight', async () => {
    const { planner, habit } = await begin('cook');
    vi.setSystemTime(new Date(NOW.getTime() + 24 * 3_600_000));
    vi.advanceTimersByTime(1_000);
    await expect.element(page.getByRole('timer')).not.toBeInTheDocument();
    expect(habit().val).toBe(0);
    const evening = new Date(planner.now());
    evening.setHours(23, 55, 0, 0);
    vi.setSystemTime(evening);
    planner.emit('timer', { habitId: 'cook' });
    vi.advanceTimersByTime(10 * 60_000 + 1_000);
    await expect.element(page.getByRole('timer')).not.toBeInTheDocument();
    expect(habit().val).toBe(1);
  });
  it('ignores a habit that is gone', async () => {
    const { planner } = await show(Timer);
    planner.emit('timer', { habitId: 'nobody' });
    await expect.element(page.getByRole('timer')).not.toBeInTheDocument();
  });
});

describe('the clock', () => {
  afterEach(() => vi.useRealTimers());

  it('moves every half minute', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let time = NOW;
    await show(ClockProbe, { now: () => time });
    await expect.element(page.getByText('14.25')).toBeVisible();
    time = new Date(2026, 11, 27, 15, 30);
    vi.advanceTimersByTime(30_000);
    await expect.element(page.getByText('15.5')).toBeVisible();
  });
});

describe('QuickAdd', () => {
  it('begins with what was typed while it was loading', async () => {
    await show(QuickAdd, { props: { onclose: vi.fn(), initial: 'call' }, as: 'blank' });
    await userEvent.keyboard(' mum');
    await expect.element(page.getByRole('textbox')).toHaveValue('call mum');
  });
  it('keeps a price in another currency as a note: the planner knows no rates', async () => {
    const { planner, plan } = await show(QuickAdd, { props: { onclose: vi.fn() }, as: 'blank' });
    await page.getByRole('textbox').fill('lunch €12, coffee $4');
    await page.getByRole('button', { name: 'Add 2 things' }).click();
    expect(planner.s.tx.map(({ amt }) => amt)).toEqual([4]);
    expect(plan.notes.map(({ title }) => title)).toEqual(['Lunch, €12']);
  });
  it('shows where everything goes, and puts it there', async () => {
    const onclose = vi.fn();
    const { planner, plan } = await show(QuickAdd, { props: { onclose }, as: 'blank' });
    const box = page.getByRole('textbox', { name: 'What’s on your mind?' });
    await expect.element(box).toHaveFocus();
    await expect.element(page.getByRole('button', { name: 'Add' })).toBeDisabled();
    await box.fill('swim tomorrow 7am, $12.5 coffee, call the bank, habit: read, note: that soup, dentist tomorrow');
    await expect.element(page.getByText('Mon 28 Dec, 7 am')).toBeVisible();
    await expect.element(page.getByText('$12.50')).toBeVisible();
    await page.getByRole('button', { name: 'Add 6 things' }).click();
    expect(onclose).toHaveBeenCalledOnce();
    const { tx, habits } = planner.s;
    expect([tx.length, habits.length, plan.notes.length]).toEqual([1, 1, 1]);
    expect(plan.three.map(({ t }) => t)).toEqual(['Call the bank']);
    expect(plan.on('2026-12-28')).toMatchObject([{ title: 'Dentist', allDay: true }, { title: 'Swim', s: 7 }]);
  });
  it('adds with Enter; Shift and Enter start a new line', async () => {
    const onclose = vi.fn();
    const { plan } = await show(QuickAdd, { props: { onclose }, as: 'blank' });
    await userEvent.keyboard('{Enter}');
    expect(onclose).not.toHaveBeenCalled();
    await userEvent.keyboard('one{Shift>}{Enter}{/Shift}two{Enter}');
    expect(plan.three.map(({ t }) => t)).toEqual(['One', 'Two']);
  });
});
