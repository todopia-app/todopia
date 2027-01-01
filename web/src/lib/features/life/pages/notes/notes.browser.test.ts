import { describe, expect, it } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { openPage } from '../../../../../../test/life-harness';

const cards = () => page.getByRole('article');
const filter = (name: string) => page.getByRole('button', { name, exact: true });

describe('notes', () => {
  it('are found by words, pins and lists', async () => {
    await openPage('notes');
    await expect.poll(() => cards().elements().length).toBe(5);
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('ryokan');
    await expect.poll(() => cards().elements().length).toBe(1);
    await page.getByRole('searchbox', { name: 'Search notes' }).fill('');
    await filter('Pinned').click();
    await expect.poll(() => cards().elements().length).toBe(2);
    await filter('Travel').click();
    await expect.element(cards().getByText('Kyoto shortlist')).toBeVisible();
    await expect.poll(() => cards().elements().length).toBe(1);
  });

  it('say which list they are of', async () => {
    await openPage('notes');
    await expect.element(cards().filter({ hasText: 'Kyoto shortlist' }).getByText('Travel')).toBeVisible();
  });

  it('open in todopia’s editor, from the keyboard too', async () => {
    const { plan } = await openPage('notes');
    await expect.element(filter('Kyoto shortlist')).toBeVisible();
    filter('Kyoto shortlist').element().focus();
    await userEvent.keyboard('{Enter}');
    expect(plan.opened).toEqual(['kyoto']);
  });

  it('can be pinned without opening', async () => {
    const { plan } = await openPage('notes');
    await page.getByRole('button', { name: 'Pin Songs to learn' }).click();
    await expect.element(page.getByRole('button', { name: 'Pin Songs to learn' })).toHaveAttribute('aria-pressed', 'true');
    expect(plan.opened).toEqual([]);
  });

  it('show HTML as text', async () => {
    const text = '<img src=x onerror="window.broken=true"> **bold**';
    await openPage('notes', { plan: { notes: [{ id: 'n', title: '<b>Hi</b>', text, list: { id: 'l', name: 'Home', c: '' }, pinned: false, at: 0 }] } });
    await expect.element(page.getByText(/<img src=x onerror="window.broken=true">/)).toBeVisible();
    expect(document.querySelector('.note img')).toBeNull();
    await expect.element(page.getByText('bold', { exact: true })).toBeVisible();
  });

  it('a new one goes to the picked list, and to no list in particular under All and Pinned', async () => {
    const { plan } = await openPage('notes');
    await filter('Note').click();
    await filter('Pinned').click();
    await filter('Note').click();
    await filter('Travel').click();
    await filter('Note').click();
    expect(plan.opened).toEqual(['new-note', 'new-note', 'new-note:list-travel']);
  });

  it('the filter of a list goes with its last note', async () => {
    const { plan } = await openPage('notes');
    await filter('Travel').click();
    plan.notes = plan.notes.filter(({ id }) => id !== 'kyoto');
    await expect.poll(() => cards().elements().length).toBe(4);
    await expect.element(filter('All')).toHaveAttribute('aria-pressed', 'true');
  });

  it('start with one button', async () => {
    const { plan } = await openPage('notes', { as: 'blank' });
    await expect.element(page.getByText('No loose thoughts yet')).toBeVisible();
    await page.getByRole('button', { name: 'Write a note' }).click();
    expect(plan.opened).toEqual(['new-note']);
  });
});
