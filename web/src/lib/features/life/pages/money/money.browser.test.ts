import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { DEFAULT_BUDGETS } from '../../../../life/domain/blank';
import type { Spend } from '../../../../life/domain/types';
import { openPage } from '../../../../../../test/life-harness';
import { monthAmount, withMonthAmount } from './budget';

const spend = (id: string, date: string, amt: number, cat = 'food'): Spend => ({ id, date, cat, name: `Thing ${id}`, amt });

/** The last six months, as bars. */
const months = () => page.elementLocator(document.querySelector('.m6')!);

describe('money', () => {
  it('adds up a month from what was really spent', async () => {
    const tx = [spend('a', '2026-12-02', 30), spend('b', '2026-12-24', 20.5), spend('c', '2026-11-10', 101), spend('d', '2026-09-10', 7)];
    await openPage('money', { state: { tx } });
    await expect.element(page.getByText(/^\$50\.50 of/)).toBeVisible();
    await expect.element(page.getByText('Down 50% vs last month by this day')).toBeVisible();
    await expect.element(page.getByText('25 quiet days this month')).toBeVisible();
    await expect.element(months().getByRole('button', { name: /Sep/ })).toMatchTextContent(/\$7/);
  });

  it('writes down an expense', async () => {
    const { planner } = await openPage('money', { as: 'blank' });
    await page.getByRole('button', { name: 'Expense', exact: true }).click();
    await page.getByRole('spinbutton', { name: 'Amount' }).fill('4.25');
    await page.getByRole('textbox', { name: 'What was it?' }).fill('Flat white');
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByText('Flat white')).toBeVisible();
    await expect.element(page.getByText(/quiet day/i)).not.toBeInTheDocument();
    await expect.element(page.getByRole('heading', { name: 'Last 6 months' })).not.toBeInTheDocument();
    expect(planner.s.tx).toMatchObject([{ amt: 4.25, cat: 'food', name: 'Flat white', date: '2026-12-27' }]);
    expect(planner.s.counters.expenses).toBe(1);
  });

  it('turns to earlier months, never to later ones than now', async () => {
    await openPage('money');
    await expect.element(page.getByRole('button', { name: 'Next month' })).toBeDisabled();
    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect.element(page.getByRole('heading', { level: 1, name: 'November 2026' })).toBeVisible();
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect.element(page.getByRole('heading', { level: 1, name: 'December 2026' })).toBeVisible();
  });

  it('shows every expense and takes one back', async () => {
    const tx = Array.from({ length: 30 }, (_, i) => spend(String(i), '2026-12-03', 1, i ? 'fun' : 'a kind that is gone'));
    const { planner } = await openPage('money', { as: 'blank', state: { tx } });
    await page.getByRole('button', { name: 'Show all 30' }).click();
    await page.getByRole('button', { name: 'Delete Thing 29' }).click();
    expect(planner.s.tx).toHaveLength(29);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(planner.s.tx).toHaveLength(30);
  });
});

const question = () => page.getByRole('spinbutton', { name: 'What can you spend this month?' });
const card = () => page.getByRole('region', { name: 'You can still spend in December' });

describe('what can still be spent this month', () => {
  it('asks a new person for one number, and nothing else', async () => {
    const { planner } = await openPage('money', { as: 'blank' });
    await expect.element(page.getByRole('heading', { name: 'What can you spend this month?' })).toBeVisible();
    expect(page.getByRole('spinbutton').elements()).toHaveLength(1);
    await expect.element(page.getByRole('button', { name: 'Save' })).toBeDisabled();
    await question().fill('1500');
    await userEvent.keyboard('{Enter}');
    await expect.element(card()).toHaveTextContent('You can still spend in December $1,500 $0 of $1,500 spent $300 a day Split into categories');
    await expect.element(page.getByRole('group', { name: 'Budgets' })).not.toBeInTheDocument();
    expect(monthAmount(planner.s.budgets)).toBe(1500);
  });

  it('goes down with every expense and says when it is over', async () => {
    const { planner } = await openPage('money', { as: 'blank', state: { budgets: withMonthAmount(DEFAULT_BUDGETS, 100, '2026-12') } });
    planner.addExpense({ cat: 'food', name: 'Market', amt: 30 });
    await expect.element(card().getByText('$70', { exact: true })).toBeVisible();
    planner.addExpense({ cat: 'fun', name: 'Concert', amt: 90 });
    const over = page.getByRole('region', { name: '5 days to go' });
    await expect.element(over.getByText('$20', { exact: true })).toBeVisible();
    await expect.element(over.getByText('over this month')).toBeVisible();
  });

  it('can be changed, left alone, and taken away', async () => {
    const { planner } = await openPage('money', { as: 'blank', state: { budgets: withMonthAmount(DEFAULT_BUDGETS, 100, '2026-12') } });
    const change = page.getByRole('button', { name: 'Change $100' });
    await change.click();
    await expect.element(question()).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await expect.element(change).toHaveFocus();
    await change.click();
    await question().fill('250');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.element(page.getByRole('button', { name: 'Change $250' })).toHaveFocus();
    await page.getByRole('button', { name: 'Change $250' }).click();
    await question().fill('');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect.element(page.getByRole('heading', { name: 'What can you spend this month?' })).toBeVisible();
    expect(monthAmount(planner.s.budgets)).toBe(0);
  });

  it('offers categories later, without changing the amount', async () => {
    const { planner } = await openPage('money', { as: 'blank', state: { tx: [spend('a', '2026-12-02', 30)], budgets: withMonthAmount(DEFAULT_BUDGETS, 1500, '2026-12') } });
    await page.getByRole('button', { name: 'Split into categories' }).click();
    await expect.element(page.getByRole('spinbutton', { name: 'Food budget a month' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Split into categories' })).not.toBeInTheDocument();
    await page.getByRole('spinbutton', { name: 'Food budget a month' }).fill('100');
    await userEvent.keyboard('{Enter}');
    await expect.element(card().getByText('$1,470', { exact: true })).toBeVisible();
    expect(planner.s.budgets.find((budget) => budget.id === 'food')?.max).toBe(100);
  });

  it('keeps adding up budgets that were set by category', async () => {
    await openPage('money');
    await expect.element(card().getByText('$438.70', { exact: true })).toBeVisible();
    await expect.element(card()).toMatchTextContent(/^You can still spend in December \$438\.70 \$1,321\.30 of \$1,760 spent \$87\.74 a day/);
    await expect.element(page.getByRole('group', { name: 'Budgets' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: /^Change/ })).not.toBeInTheDocument();
  });

  it('asks beside the first expenses, too', async () => {
    await openPage('money', { as: 'blank', state: { tx: [spend('a', '2026-12-02', 30)] } });
    await expect.element(page.getByText('Spent in December')).toBeVisible();
    await question().fill('100');
    await userEvent.keyboard('{Enter}');
    await expect.element(card().getByText('$70', { exact: true })).toBeVisible();
  });

  it('names the month when it is over', async () => {
    await openPage('money');
    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect.element(page.getByText('left in November')).toBeVisible();
    await expect.element(page.getByText('days to go')).not.toBeInTheDocument();
  });

  it('is not a kind of expense', async () => {
    await openPage('money', { as: 'blank', state: { budgets: withMonthAmount(DEFAULT_BUDGETS, 100, '2026-12') } });
    await page.getByRole('button', { name: 'Expense', exact: true }).click();
    // The plus behind them begins a new one.
    expect(page.getByRole('group', { name: 'Kind' }).getByRole('button').elements()).toHaveLength(DEFAULT_BUDGETS.length + 1);
  });
});
