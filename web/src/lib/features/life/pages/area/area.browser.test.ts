import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { openPage } from '../../../../../../test/life-harness';

describe('a life area', () => {
  it('gathers what belongs to it', async () => {
    await openPage('area', { area: 'work' });
    await expect.element(page.getByText('1 habit, 1 goal')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Focus block', exact: true })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Open my own studio' })).toBeVisible();
  });

  it('starts with a habit that belongs to it', async () => {
    const { planner } = await openPage('area', { area: 'growth', as: 'blank' });
    await expect.element(page.getByText('Nothing here yet')).toBeVisible();
    await page.getByRole('button', { name: 'Add a habit' }).first().click();
    await page.getByPlaceholder('Name').fill('Draw a line');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    expect(planner.s.habits).toMatchObject([{ name: 'Draw a line', area: 'growth' }]);
    await expect.element(page.getByText('1 habit, 0 goals')).toBeVisible();
  });
});
