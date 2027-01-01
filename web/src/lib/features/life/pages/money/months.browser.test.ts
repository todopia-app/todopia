import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { DEFAULT_BUDGETS } from '../../../../life/domain/blank';
import type { Account, Move, Spend, State } from '../../../../life/domain/types';
import { loadPlannerSpeech } from '../../../../life/words/speech';
import { NOW, openPage } from '../../../../../../test/life-harness';

// Money by days and by months, with accounts: what the page shows of another day or another month, and what can be changed
// from its lines. It is 27 December 2026, a Sunday.

const AT = NOW.getTime();
const spend = (id: string, date: string, amt: number, more: Partial<Spend> = {}): Spend => ({ id, date, cat: 'food', name: id, amt, at: AT - 1, ...more });
const ACCOUNTS: Account[] = [
  { id: 'card', name: 'Main card', kind: 'card', currency: 'USD', aside: false },
  { id: 'lei', name: 'Cash lei', kind: 'cash', currency: 'MDL', aside: false }
];
const check = (account: string, date: string, sum: number): Move => ({ id: `check-${account}-${date}`, date, at: 1, kind: 'check', account, sum });
const TRANSFER: Move = { id: 'move', date: '2026-12-20', at: 5, kind: 'transfer', from: 'card', to: 'lei', out: 100, in: 1750 };
const MOVES: Move[] = [check('card', '2026-11-02', 1000), check('lei', '2026-11-02', 2000), TRANSFER];

async function open(state: Partial<State>, lei = 20) {
  const opened = await openPage('money', { as: 'blank', state });
  opened.planner.market = { base: 'USD', date: '2026-12-27', rates: { USD: 1, MDL: lei } };
  return opened;
}
const within = (selector: string) => page.elementLocator(document.querySelector(selector)!);
const list = () => within('.txs');
const mine = () => page.getByRole('region', { name: 'My money' });
const dialog = () => page.getByRole('dialog');
const headings = () => list().getByRole('heading', { level: 4 }).elements().map((heading) => heading.textContent);
const earlier = () => page.getByRole('button', { name: 'Previous month' }).click();
const later = () => page.getByRole('button', { name: 'Next month' }).click();

describe('the list', () => {
  const tx = [spend('Bread', '2026-12-27', 3), spend('Milk', '2026-12-27', 4), spend('Soup', '2026-12-25', 9), spend('Tea', '2026-11-30', 5)];

  it('stands by days; a day of several says what it cost', async () => {
    await open({ tx });
    await expect.poll(headings).toEqual(['Today$7', 'Fri 25 December', 'Mon 30 November']);
  });

  it('begins at a day picked in the calendar, and goes back', async () => {
    await open({ tx });
    const day = page.getByRole('button', { name: /^25 December/ });
    await day.click();
    await expect.element(day).toHaveAttribute('aria-pressed', 'true');
    await expect.element(list().getByRole('heading', { level: 3 })).toMatchTextContent(/25 December/);
    await expect.element(list().getByText('Bread')).not.toBeInTheDocument();
    await expect.element(list().getByText('Soup')).toBeVisible();
    await list().getByRole('button', { name: /Spending$/ }).click();
    await expect.element(list().getByText('Bread')).toBeVisible();
    await expect.element(day).toHaveAttribute('aria-pressed', 'false');
  });

  it('unfolds and folds', async () => {
    await open({ tx: Array.from({ length: 30 }, (_, i) => spend(`Thing ${i}`, '2026-12-27', 1)) });
    const lines = () => list().getByRole('button', { name: /^Delete/ }).elements().length;
    const folded = lines();
    expect(folded).toBeLessThan(30);
    await page.getByRole('button', { name: 'Show all 30' }).click();
    await expect.poll(lines).toBe(30);
    await page.getByRole('button', { name: 'Show fewer' }).click();
    await expect.poll(lines).toBe(folded);
  });

  it('is searched through every month: words in any order, ё as е, the count and the sum', async () => {
    await open({ tx: [...tx, spend('Ёлка', '2026-10-02', 30), spend('Soup', '2026-10-01', 11)] });
    await list().getByRole('button', { name: 'Search all spending' }).click();
    const field = page.getByRole('searchbox').or(page.getByRole('textbox', { name: 'Search all spending' }));
    await field.fill('food soup');
    await expect.element(list().getByText(/^Found 2/)).toHaveTextContent('Found 2$20');
    await field.fill('елка');
    await expect.element(list().getByText('Ёлка')).toBeVisible();
    await field.fill('nowhere');
    await expect.element(list().getByText('Nothing found.')).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect.element(list().getByText('Bread')).toBeVisible();
  });
});

describe('a month', () => {
  it('is opened by its bar', async () => {
    await open({ tx: [spend('Bread', '2026-12-27', 3), spend('Tea', '2026-10-30', 5)] });
    const october = within('.m6').getByRole('button', { name: /Oct/ });
    await october.click();
    await expect.element(page.getByRole('heading', { level: 1, name: 'October 2026' })).toBeVisible();
    await expect.element(october).toHaveAttribute('aria-pressed', 'true');
    await expect.element(list().getByText('Tea')).toBeVisible();
    await expect.element(list().getByText('Bread')).not.toBeInTheDocument();
  });

  it('begins its weeks with the person’s first day', async () => {
    const { planner } = await open({ tx: [spend('Bread', '2026-12-27', 3)] });
    const first = () => document.querySelector('.mdays .names small')!.textContent;
    for (const [firstDay, name] of [[1, 'Mon'], [6, 'Sat'], [0, 'Sun']] as const) {
      planner.speech = await loadPlannerSpeech('en', { hour12: true, firstDay });
      await expect.poll(first).toBe(name);
    }
  });

  it('of the past has the limit it had then, and nobody changes it there', async () => {
    const budgets = DEFAULT_BUDGETS.map((budget) => (budget.id === 'food' ? { ...budget, max: 300 } : budget));
    const { planner } = await open({ tx: [spend('Tea', '2026-11-30', 5), spend('Bread', '2026-12-27', 3)], budgets });
    const limit = page.getByRole('spinbutton', { name: 'Food budget a month' });
    await limit.fill('500');
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByText('$3 of $500 spent')).toBeVisible();
    await earlier();
    await expect.element(page.getByText('$5 of $300 spent')).toBeVisible();
    await expect.element(limit).toHaveValue(300);
    await expect.element(limit).toHaveAttribute('readonly');
    expect(planner.s.budgets.find(({ id }) => id === 'food')!.since).toEqual({ '2026-11': 300, '2026-12': 500 });
  });

  it('of the past shows the accounts of its last day, in its rates once they are here', async () => {
    const { planner } = await open({ tx: [spend('Tea', '2026-11-30', 5, { account: 'card', own: 5 })], accounts: ACCOUNTS, moves: MOVES });
    await expect.element(mine()).toMatchTextContent(/\$1,082\.50/); // 895 and 3,750 lei
    await earlier();
    await expect.element(mine()).toMatchTextContent(/\$1,095/); // 995 and 2,000 lei, by the rate of today
    planner.setOwnRate('USD', 'MDL', 10);
    await expect.element(mine()).toMatchTextContent(/\$1,195/);
  });

  it('a balance nobody counted then is filled in, and the month after says what is missing', async () => {
    await open({ tx: [spend('Tea', '2026-11-30', 5)], accounts: [ACCOUNTS[0]!], moves: [check('card', '2026-12-05', 400)] });
    await earlier();
    await mine().getByRole('button', { name: /Main card/ }).click();
    await dialog().getByRole('spinbutton').fill('500');
    await userEvent.keyboard('{Enter}');
    await expect.element(mine()).toMatchTextContent(/\$500/);
    await later();
    await expect.element(mine()).toMatchTextContent(/\$400/);
    await expect.element(list().getByText('Not written down')).toBeVisible();
  });
});

describe('what is written in the line of the form', () => {
  const state = { accounts: ACCOUNTS, moves: MOVES, tx: [spend('Tea', '2026-12-01', 5)] };
  const name = () => page.getByRole('textbox', { name: 'What was it?' });
  const amount = () => dialog().getByRole('spinbutton', { name: 'Amount' });
  const kind = (category: string) => page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: new RegExp(category) });
  const begin = () => page.getByRole('button', { name: 'Expense', exact: true }).first().click();
  const from = () => dialog().getByRole('combobox', { name: 'From' });
  const account = (said: RegExp) => dialog().getByRole('option', { name: said });

  it('fills in the sum, the account and the category, and is saved as the thing alone', async () => {
    const { planner } = await open(state);
    await begin();
    await name().fill('fish 200 cash lei');
    await expect.element(amount()).toHaveValue(200);
    await expect.element(kind('Food')).toHaveAttribute('aria-pressed', 'true');
    await expect.element(from()).toMatchTextContent(/Cash lei/);
    await userEvent.keyboard('{Enter}');
    expect(planner.s.tx.at(-1)).toMatchObject({ name: 'Fish', cat: 'food', account: 'lei', own: 200, amt: 10 });
  });

  it('never writes over what was picked by hand', async () => {
    await open(state);
    await begin();
    await amount().fill('7');
    await kind('Fun').click();
    await from().click();
    await account(/card/i).click();
    await expect.element(account(/card/i)).not.toBeInTheDocument();
    await name().fill('fish 200 cash lei');
    await expect.element(amount()).toHaveValue(7);
    await expect.element(kind('Fun')).toHaveAttribute('aria-pressed', 'true');
    await expect.element(from()).toMatchTextContent(/Main card/);
  });

  it('the account is picked by keys as well, and Escape closes only its list', async () => {
    await open(state);
    await begin();
    const before = from().element().textContent;
    (from().element() as HTMLElement).focus();
    await userEvent.keyboard('{ArrowDown}');
    await expect.element(from()).toHaveAttribute('aria-expanded', 'true');
    await userEvent.keyboard('{End}{Escape}');
    await expect.element(from()).toHaveAttribute('aria-expanded', 'false');
    expect(from().element().textContent).toBe(before);
    await userEvent.keyboard('{ArrowDown}{End}{Enter}');
    await expect.element(from()).toHaveAttribute('aria-expanded', 'false');
    expect(from().element().textContent).not.toBe(before);
    await expect.element(dialog()).toBeVisible();
  });
});

describe('a line that is opened', () => {
  it('an expense keeps its worth of that day while its sum stays', async () => {
    const soup = spend('Soup', '2026-12-10', 6, { account: 'lei', own: 100 });
    const { planner } = await open({ accounts: ACCOUNTS, moves: MOVES, tx: [soup] });
    await list().getByRole('button', { name: 'Soup', exact: true }).click();
    await page.getByRole('textbox', { name: 'What was it?' }).fill('Borscht');
    await dialog().getByRole('button', { name: 'Save' }).click();
    expect(planner.s.tx).toEqual([{ ...soup, name: 'Borscht' }]);
    await list().getByRole('button', { name: 'Borscht', exact: true }).click();
    await dialog().getByRole('spinbutton', { name: 'Amount' }).fill('200');
    await dialog().getByRole('button', { name: 'Save' }).click();
    expect(planner.s.tx).toMatchObject([{ own: 200, amt: 10 }]);
  });

  it('an expense of a removed category keeps it when something else is changed', async () => {
    const budgets = [...DEFAULT_BUDGETS, { id: 'kids', name: 'Kids', icon: 'x', c: '#000', max: 0, gone: true }];
    const { planner } = await open({ budgets, tx: [spend('Toys', '2026-12-10', 6, { cat: 'kids' })] });
    await list().getByRole('button', { name: 'Toys', exact: true }).click();
    await page.getByRole('textbox', { name: 'What was it?' }).fill('Blocks');
    await dialog().getByRole('button', { name: 'Save' }).click();
    expect(planner.s.tx).toMatchObject([{ name: 'Blocks', cat: 'kids', amt: 6 }]);
    await page.getByRole('button', { name: 'Expense', exact: true }).click();
    await expect.element(page.getByRole('group', { name: 'Kind' }).getByRole('button', { name: /Kids/ })).not.toBeInTheDocument();
  });

  it('a transfer is changed by its own rate, or taken away and brought back', async () => {
    const { planner } = await open({ accounts: ACCOUNTS, moves: MOVES, tx: [spend('Tea', '2026-12-01', 5)] });
    const line = () => list().getByRole('button', { name: 'Main card → Cash lei', exact: true });
    await line().click();
    const [leaves, arrives] = [dialog().getByRole('spinbutton', { name: 'How much', exact: true }), dialog().getByRole('spinbutton', { name: 'How much arrives' })];
    await expect.element(leaves).toHaveValue(100);
    await expect.element(arrives).toHaveValue(1750);
    await leaves.fill('200');
    await expect.element(arrives).toHaveValue(3500);
    await dialog().getByLabelText('Day').fill('2026-12-21');
    await dialog().getByRole('button', { name: 'Save' }).click();
    expect(planner.s.moves.at(-1)).toEqual({ ...TRANSFER, date: '2026-12-21', out: 200, in: 3500 });
    await line().click();
    await dialog().getByRole('button', { name: 'Delete' }).click();
    expect(planner.s.moves).toHaveLength(2);
    await page.getByRole('button', { name: 'Undo' }).click();
    expect(planner.s.moves.at(-1)).toMatchObject({ id: 'move', out: 200 });
  });
});

it('a closed account is gone from now on, stays in the months before, and is opened again from there', async () => {
  const { planner } = await open({ accounts: ACCOUNTS, moves: MOVES, tx: [spend('Tea', '2026-11-30', 5)] });
  const lei = mine().getByRole('button', { name: /Cash lei/ });
  await lei.click();
  await dialog().getByRole('button', { name: /^Options/ }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect.element(page.getByText('Account closed')).toBeVisible();
  await expect.element(lei).not.toBeInTheDocument();
  expect(planner.s.moves).toEqual(MOVES);
  await earlier();
  await lei.click();
  await dialog().getByRole('button', { name: 'Open again' }).click();
  await later();
  await expect.element(lei).toBeVisible();
  expect(planner.s.accounts).toEqual(ACCOUNTS);
});
