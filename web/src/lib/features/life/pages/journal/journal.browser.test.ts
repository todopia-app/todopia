import { describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { openPage } from '../../../../../../test/life-harness';
import type { JournalDay } from '../../../../life/domain/types';

const entry = (patch: Partial<JournalDay>): JournalDay => ({ mood: null, good: ['', '', ''], text: '', q: 0, checked: false, ...patch });
const moods = {
  '2026-12-20': entry({ mood: 4, good: ['Warm bread', '', ''], text: 'Snow.\nAt last.' }),
  '2026-12-24': entry({ text: 'No mood, only words' }),
  '2026-11-30': entry({ mood: 1 })
};

describe('journal', () => {
  it('keeps what is written about today', async () => {
    const { planner } = await openPage('journal', { as: 'blank' });
    await expect.element(page.getByRole('heading', { name: 'Recent entries' })).not.toBeInTheDocument();
    await page.getByRole('button', { name: 'Happy' }).click();
    await page.getByRole('textbox', { name: 'A thank-you to someone' }).fill('Theo');
    await page.getByRole('textbox', { name: 'Everything else' }).fill('A slow morning');
    await page.getByRole('button', { name: 'Save entry' }).click();
    expect(planner.s.today).toMatchObject({ mood: 3, good: ['', 'Theo', ''], text: 'A slow morning' });
    await expect.element(page.getByText('Kept safe')).toBeVisible();
    await expect.element(page.getByText('1 day written down.')).toBeVisible();
  });

  it('walks back through the days that were written, and home again', async () => {
    await openPage('journal', { as: 'blank', state: { moods } });
    const title = page.getByRole('heading', { level: 2 }).first();
    await page.getByRole('button', { name: 'Previous entry' }).click();
    await expect.element(title).toHaveTextContent('Thursday, 24 December');
    await expect.element(page.getByRole('paragraph').filter({ hasText: 'No mood, only words' })).toBeVisible();
    await page.getByRole('button', { name: 'Previous entry' }).click();
    await expect.element(page.getByRole('heading', { name: 'Lovely' })).toBeVisible();
    await page.getByRole('button', { name: 'Previous entry' }).click();
    await expect.element(page.getByRole('button', { name: 'Previous entry' })).toBeDisabled();
    await page.getByRole('button', { name: 'Back to today' }).click();
    await expect.element(title).toHaveTextContent('Sunday, 27 December');
    await expect.element(page.getByRole('button', { name: 'Next entry' })).toBeDisabled();
  });

  it('shows the month in moods, from real entries', async () => {
    await openPage('journal', { as: 'blank', state: { moods } });
    await expect.element(page.getByText('2Entries')).toBeVisible();
    await page.getByRole('button', { name: 'Sunday 20 December: Lovely' }).click();
    await expect.element(page.getByText('Warm bread').first()).toBeVisible();
    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect.element(page.getByRole('button', { name: 'Monday 30 November: Down' })).toBeVisible();
  });
});
