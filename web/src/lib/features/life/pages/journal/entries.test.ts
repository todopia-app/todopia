import { describe, expect, it } from 'vitest';
import type { JournalDay } from '../../../../life/domain/types';
import { daysWritten, glimpse, neighbour } from './entries';

const entry = (patch: Partial<JournalDay> = {}): JournalDay => ({ mood: null, good: ['', '', ''], text: '', q: 0, checked: false, ...patch });
const moods = { '2026-12-30': entry({ mood: 2 }), '2027-01-02': entry({ mood: 4 }), '2027-01-05': entry({ text: 'Rain' }) };

describe('the days written down', () => {
  it('are listed newest first', () => {
    expect(daysWritten(moods)).toEqual(['2027-01-05', '2027-01-02', '2026-12-30']);
  });

  it('can be walked in both directions', () => {
    expect(neighbour(moods, '2027-01-06', 'earlier')).toBe('2027-01-05');
    expect(neighbour(moods, '2027-01-02', 'earlier')).toBe('2026-12-30');
    expect(neighbour(moods, '2026-12-30', 'earlier')).toBeNull();
    expect(neighbour(moods, '2026-12-30', 'later')).toBe('2027-01-02');
    expect(neighbour(moods, '2027-01-05', 'later')).toBeNull();
  });
});

describe('glimpse', () => {
  it('shows the text, then the good things, then says it was only a mood', () => {
    expect(glimpse(entry({ text: ' Rain ', good: ['Bread', '', ''] }))).toBe('Rain');
    expect(glimpse(entry({ good: ['Bread', ' ', 'Theo'] }))).toBe('Bread, Theo');
    expect(glimpse(entry({ mood: 3 }))).toBe('Only a mood');
  });
});
