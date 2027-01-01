import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { newHabit } from '../../../../life/domain/habits';
import { openPage } from '../../../../../../test/life-harness';

const next = () => page.getByRole('button', { name: 'Next', exact: true }).click();
const step = (name: string) => page.getByRole('heading', { level: 2, name });

describe('weekly check-in', () => {
  it('walks through five steps and puts the week away once', async () => {
    const { planner, plan, go } = await openPage('reset');
    await page.getByRole('textbox', { name: 'Whatever is still rattling around' }).fill('Reply to Ana\nBook the dentist');
    await next();
    expect(plan.later.map((task) => task.t)).toEqual(['Reply to Ana', 'Book the dentist']);
    await expect.element(step('Look around')).toHaveFocus();
    await page.getByRole('textbox', { name: 'What do you want to remember?' }).fill('The soup');
    await next();
    await page.getByRole('button', { name: 'Focus next week: Swim 100 km' }).click();
    await expect.element(page.getByRole('button', { name: 'Focus next week: Swim 100 km' })).toHaveAttribute('aria-pressed', 'true');
    await next();
    await expect.element(page.getByRole('button', { name: 'Add an event on Monday 28 December' })).toBeVisible();
    await next();
    await page.getByRole('textbox', { name: 'Something to steer by' }).fill('Finish early');
    await page.getByRole('button', { name: 'Put the week away' }).click();
    expect(planner.s.reset).toMatchObject({ well: 'The soup', word: 'Finish early', closed: true, week: '2026-12-21' });
    expect(go).toHaveBeenCalledExactlyOnceWith('today');
  });

  it('keeps what was written when the page is left by the menu', async () => {
    const { plan, screen } = await openPage('reset');
    await page.getByRole('textbox', { name: 'Whatever is still rattling around' }).fill('Reply to Ana');
    await screen.unmount();
    expect(plan.later.map((task) => task.t)).toEqual(['Reply to Ana']);
  });

  it('counts the week that really was', async () => {
    const habits = [newHabit(0, { id: 'read', name: 'Read', week: [1, 1, 0, 0, 1, 0], val: 1 }), newHabit(1, { id: 'walk', name: 'Walk', week: [0, 0, 0, 0, 0, 0] })];
    await openPage('reset', {
      as: 'blank',
      state: { habits, doneTasks: { '2026-12-22': 2, '2026-12-27': 1, '2026-12-20': 9 } }
    });
    await next();
    await expect.element(page.getByText('29%')).toBeVisible();
    await expect.element(page.getByText('Read4 of 7')).toBeVisible();
    await expect.element(page.getByText('Walk0 of 7')).toBeVisible();
    await expect.element(page.getByText('3tasks')).toBeVisible();
  });

  it('is kind to a new account', async () => {
    await openPage('reset', { as: 'blank' });
    await next();
    await expect.element(page.getByText(/No habits yet/)).toBeVisible();
    await expect.element(page.getByText('0tasks')).toBeVisible();
    await next();
    await expect.element(page.getByText(/No goals yet/)).toBeVisible();
  });

  it('jumps to any step and back', async () => {
    await openPage('reset');
    await page.getByRole('button', { name: '4. Next week' }).click();
    await expect.element(step('Next week')).toBeVisible();
    await page.getByRole('button', { name: 'Back' }).click();
    await expect.element(step('What’s growing')).toBeVisible();
  });

  it('finishes a waiting task', async () => {
    const { plan } = await openPage('reset', { plan: { later: [{ id: 't', t: 'Fridge' }] } });
    await page.getByRole('button', { name: 'Done: Fridge' }).click();
    expect(plan.later).toEqual([]);
  });
});
