import { describe, expect, it, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { openPage } from '../../../../../../test/life-harness';

describe('goals', () => {
  it('say how many there are, and a number moves by its − and +', async () => {
    const { plan } = await openPage('goals');
    await expect.element(page.getByText('5 goals, 0 reached')).toBeVisible();
    const press = vi.spyOn(plan, 'press');
    await page.getByRole('button', { name: 'More: Swim 100 km' }).click();
    await page.getByRole('button', { name: 'Less: Swim 100 km' }).click();
    expect(press.mock.calls).toEqual([['swim', 1], ['swim', -1]]);
  });

  it('a step is a task: it is ticked, opened and added', async () => {
    const { plan } = await openPage('goals');
    const [toggle, open] = [vi.spyOn(plan, 'toggle'), vi.spyOn(plan, 'open')];
    page.getByRole('checkbox', { name: 'View five spaces' }).element().focus();
    await userEvent.keyboard(' ');
    expect(toggle).toHaveBeenCalledExactlyOnceWith('spaces');
    await page.getByRole('button', { name: /^View five spaces/ }).click();
    expect(open).toHaveBeenCalledExactlyOnceWith('spaces');
    await page.getByRole('textbox', { name: 'Add a step to Open my own studio' }).fill('Paint the door');
    await userEvent.keyboard('{Enter}');
    await expect.element(page.getByRole('checkbox', { name: 'Paint the door' })).not.toBeChecked();
  });

  it('a card opens its goal, the form and the trash', async () => {
    const { plan } = await openPage('goals');
    await page.getByRole('button', { name: 'Swim 100 km', exact: true }).click();
    const menu = page.getByRole('button', { name: 'Options for Swim 100 km' });
    await menu.click();
    await page.getByRole('button', { name: 'Edit' }).click();
    expect(plan.opened).toEqual(['swim', 'edit:swim']);
    await menu.click();
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect.element(page.getByText('4 goals, 0 reached')).toBeVisible();
  });

  it('are shown by life area, those without one last', async () => {
    await openPage('goals');
    await page.getByRole('button', { name: 'By area' }).click();
    const names = page.getByRole('heading', { level: 3 });
    await expect.element(names.first()).toHaveTextContent('Body');
    await expect.element(names.last()).toHaveTextContent('No area');
  });

  it('start with one button on a new account', async () => {
    const { plan } = await openPage('goals', { as: 'blank' });
    await page.getByRole('button', { name: 'New goal' }).click();
    expect(plan.opened).toEqual(['new-goal']);
  });
});
