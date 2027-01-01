import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { newHabit } from '../../../../life/domain/habits';
import { KEEPSAKES } from '../../../../life/domain/keepsakes';
import { openPage } from '../../../../../../test/life-harness';
import { MEDAL_ICONS } from './medals';

describe('trophies', () => {
  it('shows the real day of each keepsake, and how to win the others', async () => {
    await openPage('trophies', { as: 'blank', state: { keepsakes: { 'first-pot': '2026-12-03' } } });
    await expect.element(page.getByText(`1 of ${KEEPSAKES.length} collected`)).toBeVisible();
    await expect.element(page.getByText('3 Dec 2026')).toBeVisible();
    await expect.element(page.getByText('Finish ten tasks')).toBeVisible();
  });

  it('has won nothing for a new account', async () => {
    await openPage('trophies', { as: 'blank', state: { freezes: 0 } });
    await expect.element(page.getByText(`0 of ${KEEPSAKES.length} collected`)).toBeVisible();
    await expect.element(page.getByText(/No days off in hand/)).toBeVisible();
    expect(document.querySelectorAll('.tg .no')).toHaveLength(KEEPSAKES.length);
  });

  it('counts today in the row as soon as something is done, as Home does', async () => {
    const { planner } = await openPage('trophies', { as: 'blank', state: { habits: [newHabit(0, { id: 'read' })] } });
    await expect.element(page.getByText('0days')).toBeVisible();
    planner.setHabit('read', { val: 1 });
    await expect.element(page.getByText('1day')).toBeVisible();
  });

  it('has a picture for every keepsake', () => {
    for (const { icon } of KEEPSAKES) expect(MEDAL_ICONS, icon).toHaveProperty([icon]);
  });
});
